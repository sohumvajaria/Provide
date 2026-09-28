/**
 * Fallback for pages with no feed or structured data: reduce the page to
 * readable text and ask Claude Haiku to extract only the shifts the page
 * explicitly states. Every returned item is schema-checked; anything
 * malformed is dropped. Requires ANTHROPIC_API_KEY.
 */
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { TYPES, cleanText, createHttp, nyDateString, parseDateTime, toNyIso, truncate } from '../lib.mjs';

export const MODEL = 'claude-haiku-4-5';
const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_PAGE_CHARS = 40000;
const MAX_ITEMS = 30;

/** Strip scripts, styles, navigation, and footers; keep link targets inline so signup URLs survive. */
export function pageToText(html, pageUrl) {
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg, iframe, nav, footer, header, select, option, [role="navigation"], [aria-hidden="true"]').remove();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    const text = cleanText($(a).text());
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    let abs = href;
    try {
      abs = new URL(href, pageUrl).href;
    } catch {
      /* keep as written */
    }
    $(a).replaceWith(` ${text} <${abs}> `);
  });
  $('br, p, div, li, tr, h1, h2, h3, h4, h5, h6, td, th').each((_, el) => {
    $(el).append('\n');
  });
  const text = $('body').text() || $.root().text();
  return text
    .split('\n')
    .map((l) => cleanText(l))
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_PAGE_CHARS);
}

const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'expected YYYY-MM-DDTHH:MM');

export const LlmItem = z
  .object({
    title: z.string().min(3).max(200),
    description: z.string().max(2000).default(''),
    start: localDateTime.nullable(),
    end: localDateTime.nullable(),
    ongoing: z.boolean().default(false),
    address: z.string().max(300).default(''),
    locationName: z.string().max(200).default(''),
    contactName: z.string().max(120).default(''),
    contactEmail: z.string().max(200).default(''),
    contactPhone: z.string().max(40).default(''),
    signupUrl: z.string().max(1000).default(''),
    availability: z.enum(['open', 'full', 'unknown']).default('unknown'),
    type: z.enum(TYPES),
    relevance: z.number().min(0).max(1),
    evidence: z.string().min(1).max(500),
  })
  .strict();

export function buildPrompt(source, pageText, now) {
  return [
    `You extract volunteer shifts from one web page for Provide, a North Carolina food, water, and health access site.`,
    `Today is ${nyDateString(now)} (America/New_York). The page belongs to "${source.orgName}" and was fetched from ${source.url}.`,
    '',
    'Rules:',
    '- Only extract volunteer shifts or roles that are explicitly stated on the page. Never invent or infer dates, times, addresses, contacts, or URLs.',
    '- If a field is not written on the page, use an empty string (or null for start/end). Do not fill gaps with plausible values.',
    '- start/end are local wall-clock times in America/New_York, formatted YYYY-MM-DDTHH:MM, copied from the page. If the page gives no time for a shift, set start and end to null.',
    '- Set ongoing=true only for roles the page describes as ongoing or flexible with no fixed shift time.',
    '- Skip shifts in the past or more than 60 days from today. Return at most ' + MAX_ITEMS + ' items, soonest first.',
    '- availability: "full" if the page says full, waitlist, closed, or no spots; "open" if it shows open spots; otherwise "unknown".',
    `- type must be one of: ${TYPES.join(', ')}.`,
    '- relevance is 0 to 1: how clearly this is a hands-on volunteer role involving food, water, or health access. Fundraisers, galas, walks, donation drives for money, paid events, and member-only events score below 0.3.',
    '- evidence: a short verbatim quote from the page that shows the date and time (or the ongoing wording).',
    '- If you are unsure, return an empty list.',
    '',
    'Respond with JSON only, no prose, exactly this shape:',
    '{"opportunities":[{"title":"","description":"","start":"YYYY-MM-DDTHH:MM"|null,"end":"YYYY-MM-DDTHH:MM"|null,"ongoing":false,"address":"","locationName":"","contactName":"","contactEmail":"","contactPhone":"","signupUrl":"","availability":"open|full|unknown","type":"","relevance":0.0,"evidence":""}]}',
    '',
    '<page>',
    pageText,
    '</page>',
  ].join('\n');
}

export async function callAnthropic(prompt, { apiKey = process.env.ANTHROPIC_API_KEY, fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      temperature: 0,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

function firstJsonObject(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Validate the model reply; returns { items, dropped }. */
export function parseModelReply(replyText, source, pageText) {
  const json = firstJsonObject(replyText);
  const list = Array.isArray(json?.opportunities) ? json.opportunities : [];
  const items = [];
  const dropped = [];
  const haystack = cleanText(pageText).toLowerCase();
  for (const candidate of list) {
    const parsed = LlmItem.safeParse(candidate);
    if (!parsed.success) {
      dropped.push({ title: String(candidate?.title || ''), reason: `malformed model output: ${parsed.error.issues[0]?.message}` });
      continue;
    }
    const it = parsed.data;
    // The quoted evidence must really appear on the page.
    const quote = cleanText(it.evidence).toLowerCase().slice(0, 60);
    if (!haystack.includes(quote)) {
      dropped.push({ title: it.title, reason: 'model evidence quote not found on page' });
      continue;
    }
    const start = it.start ? parseDateTime(it.start) : null;
    const end = it.end ? parseDateTime(it.end) : null;
    items.push({
      adapter: 'html-llm',
      title: cleanText(it.title),
      description: truncate(it.description, 480),
      start: start ? toNyIso(start) : null,
      end: end ? toNyIso(end) : null,
      allDay: !it.ongoing && !start,
      ongoing: it.ongoing && !start,
      address: cleanText(it.address),
      locationName: cleanText(it.locationName),
      contactName: cleanText(it.contactName),
      contactEmail: cleanText(it.contactEmail),
      contactPhone: cleanText(it.contactPhone),
      signupUrl: cleanText(it.signupUrl),
      sourceUrl: source.url,
      availability: it.availability,
      typeHint: it.type,
      relevance: it.relevance,
      price: null,
      notes: '',
    });
  }
  return { items, dropped };
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp();
  const now = ctx.now || new Date();
  const callModel = ctx.callModel || callAnthropic;
  const html = await http.crawl(source.url);
  const pageText = pageToText(html, source.url);
  const reply = await callModel(buildPrompt(source, pageText, now));
  const { items, dropped } = parseModelReply(reply, source, pageText);
  if (ctx.onDropped) for (const d of dropped) ctx.onDropped(d);
  return items;
}
