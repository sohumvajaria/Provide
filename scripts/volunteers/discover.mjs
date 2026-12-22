#!/usr/bin/env node
/**
 * every 3 days (UTC day-of-year divisible by 3) or when asked. Ask Claude Haiku
 * (with server-side web search) for public pages that list dated, sign-up-able
 * volunteer shifts at NC food, water, and health organizations, verify each
 * page ourselves, and append the survivors to sources.json as untrusted sources.
 *
 *   node scripts/volunteers/discover.mjs             append to sources.json, write reports/discovered.json
 *   node scripts/volunteers/discover.mjs --dry-run   print what would be added, write nothing
 *
 * A candidate is only added when its page (static, platform shortcut, or
 * Playwright render, same as the html-llm adapter) shows at least 2 dates in
 * the next 60 days, or a repeating weekday-and-time schedule, and the word
 * "volunteer" or "shift".
 *
 * New sources are always trusted:false, so their shifts only reach
 * data/volunteer-pending.json. This script never changes an existing entry.
 */
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { z } from 'zod';

import { loadPageText, pageToText } from './adapters/html-llm.mjs';
import { TYPES, cleanText, createHttp, hostOf, nyDateString, nyParts, slugify } from './lib.mjs';
import { inferType } from './normalize.mjs';
import { createRenderer } from './render.mjs';
import { lostTrustedSources } from './verify-org.mjs';
import { PATHS as RUN_PATHS, readJson, writeJson } from './run.mjs';
import { openaiKey, openaiMessages, openaiModel } from './openai.mjs';
import { STATE, STATE_NAME } from './region.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PATHS = {
  sources: RUN_PATHS.sources,
  report: join(HERE, 'reports', 'discovered.json'),
};

export const MODEL = 'claude-haiku-4-5';
const API_URL = 'https://api.anthropic.com/v1/messages';
// web_search_20260209 and later add dynamic filtering, which needs Claude 4.6+;
// on Haiku 4.5 they only work with allowed_callers ["direct"], which is this tool.
export const WEB_SEARCH_TOOL = 'web_search_20250305';
export const MAX_SEARCHES = 25;
export const SEARCHES_PER_CALL = 5;
const MAX_OUTPUT_TOKENS = 2000;
export const MAX_NEW_SOURCES = 15;
const MIN_QUOTE_CHARS = 20;
export const MIN_FUTURE_DATES = 2;
export const DATE_WINDOW_DAYS = 60;
export const BUDGET_USD = 0.3;
const PRICE = { inputPerMTok: 1, outputPerMTok: 5, cacheWritePerMTok: 1.25, cacheReadPerMTok: 0.1, perSearch: 0.01 };

export const PLATFORMS = ['cervis', 'galaxydigital', 'signupgenius', 'volunteerhub', 'volunteermatters', 'justserve', 'idealist', 'volunteermatch', 'handson', 'other'];
export const CITIES = [
  'Charlotte', 'Raleigh', 'Durham', 'Greensboro', 'Winston-Salem', 'Fayetteville', 'Wilmington', 'Asheville', 'Cary',
  'High Point', 'Concord', 'Gastonia', 'Chapel Hill', 'Rocky Mount', 'Greenville', 'Hickory', 'Boone', 'Jacksonville',
];
export const CATEGORIES = [
  'food bank shifts',
  'food pantry volunteer',
  'soup kitchen meal service volunteer',
  'community garden volunteer',
  'meal delivery Meals on Wheels volunteer',
  'free charitable clinic volunteer',
  'health fair screening volunteer',
  'water distribution disaster relief volunteer',
  'community fridge volunteer',
];
export const PLATFORM_QUERIES = [
  `site:galaxydigital.com ${STATE_NAME} volunteer shifts`,
  `site:cervistech.com/acts/webreg ${STATE_NAME} food bank volunteer`,
  `site:volunteerhub.com ${STATE_NAME} food pantry volunteer`,
  `site:signupgenius.com ${STATE_NAME} soup kitchen volunteer`,
  `site:volunteermatters.org ${STATE_NAME} food volunteer`,
  `site:justserve.org ${STATE_NAME} food pantry`,
  `site:idealist.org ${STATE_NAME} volunteer food bank`,
  `site:volunteermatch.org ${STATE_NAME} food volunteer`,
  `HandsOn ${STATE_NAME} food pantry volunteer shifts`,
];

/** Rotate cities, categories, and platform queries by New York weekday. */
export function querySetFor(now) {
  const day = nyParts(now).weekday;
  return {
    day,
    cities: CITIES.filter((_, i) => i % 7 === day),
    categories: CATEGORIES.filter((_, i) => i % 7 === day || i % 7 === (day + 3) % 7),
    platforms: PLATFORM_QUERIES.filter((_, i) => i % 7 === day),
  };
}

const CITY_COUNTY = {
  Charlotte: 'Mecklenburg',
  Raleigh: 'Wake',
  Durham: 'Durham',
  Greensboro: 'Guilford',
  'Winston-Salem': 'Forsyth',
  Fayetteville: 'Cumberland',
  Wilmington: 'New Hanover',
  Asheville: 'Buncombe',
  Cary: 'Wake',
  'High Point': 'Guilford',
  Concord: 'Cabarrus',
  Gastonia: 'Gaston',
  'Chapel Hill': 'Orange',
  'Rocky Mount': 'Nash',
  Greenville: 'Pitt',
  Hickory: 'Catawba',
  Boone: 'Watauga',
  Jacksonville: 'Onslow',
};

/** Plain queries that sit beside the site: queries for today's cities. */
export function openWebQueries(now) {
  const { cities } = querySetFor(now);
  const lines = [];
  for (const city of cities) {
    lines.push(`volunteer opportunities ${city} ${STATE}`);
    lines.push(`food pantry volunteer ${city} NC`);
    lines.push(`free clinic volunteer ${city} NC`);
    lines.push(`community garden volunteer ${city} NC`);
  }
  for (const county of [...new Set(cities.map((city) => CITY_COUNTY[city] || city))]) {
    lines.push(`meals on wheels volunteer ${county} County NC`);
  }
  return lines;
}
const CERVIS_PATH = /\/acts\/webreg\/eventdetail\.php/i;

export const Candidate = z.object({
  orgName: z.string().min(2).max(200),
  url: z.string().url().max(1000).regex(/^https?:\/\//i, 'url must be http(s)').optional(),
  listingUrl: z.string().url().max(1000).regex(/^https?:\/\//i, 'url must be http(s)').optional(),
  orgWebsite: z.string().max(1000).nullable().optional(),
  platform: z.enum(PLATFORMS),
  city: z.string().max(80).nullable().default(null),
  address: z.string().max(300).nullable().optional(),
  contactEmail: z.string().max(200).nullable().optional(),
  evidenceQuote: z.string().min(1).max(500),
}).refine((row) => row.url || row.listingUrl, { message: 'listing url is required', path: ['url'] });

export function buildPrompt(sources, now) {
  const knownHosts = [...new Set(sources.map((s) => hostOf(s.url)).filter(Boolean))].sort();
  const queries = querySetFor(now);
  return [
    'You find volunteer signup pages for Provide, a North Carolina food, water, and health access site.',
    `Today is ${nyDateString(now)} (America/New_York).`,
    '',
    'Task: use web search for public pages that list DATED, sign-up-able volunteer shifts, or a repeating weekday schedule with times, at food, water, or health organizations in North Carolina.',
    `Search these cities today: ${queries.cities.join(', ') || CITIES.slice(0, 3).join(', ')}.`,
    `Search these categories today: ${queries.categories.join('; ')}.`,
    `Also run these platform queries: ${queries.platforms.join(' | ') || PLATFORM_QUERIES[0]}.`,
    `Also search the open web: ${openWebQueries(now).join(' | ')}.`,
    'Prefer pages that list dated shifts on Galaxy Digital, CERVIS (acts/webreg), VolunteerHub, SignUpGenius, VolunteerMatters, HandsOn, JustServe, Idealist, or VolunteerMatch.',
    'When several results fit, prefer an aggregator directory over a single organization page.',
    'Skip general "volunteer with us" pages with no dates and no repeating schedule, fundraisers, galas, races, donation drives for money, job postings, and organizations outside North Carolina.',
    `Skip anything on these domains, which are already known: ${knownHosts.join(', ') || '(none)'}.`,
    '',
    'Rules:',
    '- Only return pages you actually saw in search results. Never invent or guess a URL, organization, address, or email.',
    '- orgWebsite is the organization\'s own site when a result shows it, otherwise null.',
    '- listingUrl is the shift or signup page.',
    '- address and contactEmail only when that exact text is on the page, otherwise null.',
    '- evidenceQuote must be a short passage copied verbatim from that page that shows dated shifts or the repeating schedule. Do not paraphrase.',
    '- city is the North Carolina city of the shifts, or null if the page does not say.',
    '- platform is one of: ' + PLATFORMS.join(', ') + '.',
    `- Return at most ${MAX_NEW_SOURCES * 2} results. If you find nothing that fits, return [].`,
    '',
    'Respond with JSON only, no prose, exactly this shape:',
    '[{"orgName":"","orgWebsite":""|null,"listingUrl":"","platform":"cervis|galaxydigital|signupgenius|volunteerhub|volunteermatters|justserve|idealist|volunteermatch|handson|other","city":""|null,"address":""|null,"contactEmail":""|null,"evidenceQuote":""}]',
  ].join('\n');
}

export function requestBody(prompt, maxUses = SEARCHES_PER_CALL) {
  return {
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0,
    messages: [{ role: 'user', content: prompt }],
    tools: [
      {
        type: WEB_SEARCH_TOOL,
        name: 'web_search',
        max_uses: maxUses,
        user_location: { type: 'approximate', region: 'North Carolina', country: 'US', timezone: 'America/New_York' },
      },
    ],
  };
}

export function estimateCost(usage = {}) {
  const searches = usage.server_tool_use?.web_search_requests || 0;
  const usd =
    ((usage.input_tokens || 0) * PRICE.inputPerMTok +
      (usage.output_tokens || 0) * PRICE.outputPerMTok +
      (usage.cache_creation_input_tokens || 0) * PRICE.cacheWritePerMTok +
      (usage.cache_read_input_tokens || 0) * PRICE.cacheReadPerMTok) /
      1e6 +
    searches * PRICE.perSearch;
  return {
    inputTokens: usage.input_tokens || 0,
    outputTokens: usage.output_tokens || 0,
    webSearches: searches,
    estimatedCostUsd: Math.round(usd * 10000) / 10000,
  };
}

/** One Messages API call with web search. Returns the reply text, usage, and stop reason. */
export async function callModel(prompt, { apiKey = process.env.ANTHROPIC_API_KEY, openai = openaiKey(), fetchImpl = globalThis.fetch, maxUses = SEARCHES_PER_CALL } = {}) {
  if (openai) {
    const reply = await openaiMessages(requestBody(prompt, maxUses), { apiKey: openai, fetchImpl });
    const text = reply.content.map((c) => c.text).join('');
    return { text, usage: reply.usage, stopReason: reply.stop_reason };
  }
  if (!apiKey) throw new Error('Set OPENAI_API_KEY or ANTHROPIC_API_KEY');
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(requestBody(prompt, maxUses)),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const text = (body.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('');
  return { text, usage: body.usage || {}, stopReason: body.stop_reason || null };
}

function lastJsonArray(text) {
  const end = text.lastIndexOf(']');
  if (end < 0) return null;
  for (let start = text.lastIndexOf('[', end); start >= 0; start = text.lastIndexOf('[', start - 1)) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      /* try an earlier bracket */
    }
    if (start === 0) break;
  }
  return null;
}

/** Validate the model reply into candidates; malformed entries are dropped with a reason. */
export function parseReply(text) {
  const list = lastJsonArray(String(text || ''));
  const candidates = [];
  const dropped = [];
  if (!list) return { candidates, dropped, parsed: false };
  for (const raw of list) {
    const parsed = Candidate.safeParse(raw);
    if (!parsed.success) {
      dropped.push({ orgName: String(raw?.orgName || ''), url: String(raw?.url || ''), reason: `malformed model output: ${parsed.error.issues[0]?.message}` });
      continue;
    }
    const c = parsed.data;
    const url = (c.listingUrl || c.url || '').trim();
    const website = c.orgWebsite && /^https?:\/\//i.test(c.orgWebsite) ? c.orgWebsite.trim() : '';
    candidates.push({
      orgName: cleanText(c.orgName),
      url,
      orgWebsite: website,
      platform: c.platform,
      city: c.city ? cleanText(c.city) : null,
      address: c.address ? cleanText(c.address) : '',
      contactEmail: c.contactEmail ? cleanText(c.contactEmail) : '',
      evidenceQuote: cleanText(c.evidenceQuote),
    });
  }
  return { candidates, dropped, parsed: true };
}

const squash = (s) =>
  cleanText(s)
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, '');

/** True when the quote appears in the text (whitespace and typographic quotes ignored). */
export function quoteInText(text, quote) {
  const needle = squash(quote);
  return needle.length >= MIN_QUOTE_CHARS && squash(text).includes(needle);
}

/** True when the quote appears in the page's visible text. */
export function quoteOnPage(html, quote) {
  const $ = cheerio.load(html);
  $('script, style, noscript, template').remove();
  return quoteInText($.root().text(), quote);
}

const MONTH_INDEX = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_NAME_DATE_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s+(\d{4}))?/gi;
const NUMERIC_DATE_RE = /(?<![\d/])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?:\/(\d{4}|\d{2}))?(?![\d/])/g;
const ISO_DATE_RE = /\b(20\d{2})-([01]\d)-([0-3]\d)\b/g;

const dayNumber = (y, m, d) => {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t / 86400000 : null;
};

/**
 * Distinct calendar dates written in the text that fall from today through
 * today + `days` (New York). Dates without a year take the next occurrence.
 */
export function futureDates(text, now, days = DATE_WINDOW_DAYS) {
  const p = nyParts(now);
  const today = dayNumber(p.year, p.month, p.day);
  const found = new Set();
  const consider = (y, m, d) => {
    const years = y ? [y < 100 ? 2000 + y : y] : [p.year, p.year + 1];
    for (const year of years) {
      const n = dayNumber(year, m, d);
      if (n !== null && n >= today && n <= today + days) {
        found.add(`${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
        return;
      }
    }
  };
  for (const m of text.matchAll(MONTH_NAME_DATE_RE)) consider(m[3] ? Number(m[3]) : null, MONTH_INDEX[m[1].slice(0, 3).toLowerCase()], Number(m[2]));
  for (const m of text.matchAll(NUMERIC_DATE_RE)) consider(m[3] ? Number(m[3]) : null, Number(m[1]), Number(m[2]));
  for (const m of text.matchAll(ISO_DATE_RE)) consider(Number(m[1]), Number(m[2]), Number(m[3]));
  return [...found].sort();
}

/** At least MIN_FUTURE_DATES upcoming dates and the word "volunteer" or "shift". */
export function hasDatedShifts(text, now) {
  return /\b(volunteer|shift)/i.test(text) && futureDates(text, now).length >= MIN_FUTURE_DATES;
}

/** "every Monday, 9 AM" style pages, which recurrence expansion can turn into dates. */
export function hasRecurringSchedule(text) {
  return (
    /\b(every|each|weekly)\b/i.test(text) &&
    /\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/i.test(text) &&
    /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)|noon)\b/i.test(text)
  );
}

export function hasListableShifts(text, now) {
  return /\b(volunteer|shift)/i.test(text) && (futureDates(text, now).length >= MIN_FUTURE_DATES || hasRecurringSchedule(text));
}

const ADDRESS_RE =
  /\b\d{1,6}[A-Za-z]?(?:-[A-Za-z0-9]+)?\s+[A-Za-z0-9.'# -]{2,60}?,\s*(?:[A-Za-z0-9.'# -]{1,40},\s*)?[A-Za-z .'-]{2,40},?\s+(?:NC|North Carolina)\b,?\s*\d{5}(?:-\d{4})?/;

/** First NC street address written on the page, or '' when there is none. */
export function addressFromPage(pageText) {
  for (const line of pageText.split('\n')) {
    const m = line.match(ADDRESS_RE);
    if (m) return cleanText(m[0]);
  }
  return '';
}

/** First mailto: address on the page, or ''. */
export function emailFromPage(html) {
  const $ = cheerio.load(html);
  for (const a of $('a[href^="mailto:"]').toArray()) {
    const email = decodeURIComponent(($(a).attr('href') || '').slice(7).split('?')[0]).trim();
    if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) && !/noreply|no-reply|example\./i.test(email)) return email;
  }
  return '';
}

export function typeFromPage(html, pageText) {
  const $ = cheerio.load(html);
  const title = cleanText(`${$('h1').first().text()} ${$('title').first().text()}`);
  const type = inferType({ title, typeHint: '', description: pageText }, {});
  return TYPES.includes(type) ? type : 'other';
}

function uniqueId(base, taken) {
  const stem = (slugify(base) || 'discovered-source').slice(0, 60).replace(/-+$/, '');
  let id = stem;
  for (let n = 2; taken.has(id); n += 1) id = `${stem}-${n}`;
  taken.add(id);
  return id;
}

/** Build a sources.json entry from a verified candidate and its page. */
export function toSourceEntry(candidate, html, takenIds, now) {
  const pageText = pageToText(html, candidate.url);
  const isCervis = CERVIS_PATH.test(new URL(candidate.url).pathname);
  const pageAddress = addressFromPage(pageText);
  const quotedAddress = candidate.address && quoteInText(pageText, candidate.address) ? candidate.address : '';
  const pageEmail = emailFromPage(html);
  const quotedEmail = candidate.contactEmail && quoteInText(pageText, candidate.contactEmail) ? candidate.contactEmail : '';
  const orgWebsite = candidate.orgWebsite && (hostOf(candidate.orgWebsite) === hostOf(candidate.url) || quoteInText(pageText, candidate.orgWebsite) || pageText.includes(hostOf(candidate.orgWebsite)))
    ? candidate.orgWebsite
    : '';
  return {
    id: uniqueId(`${candidate.orgName} ${candidate.city || hostOf(candidate.url)}`, takenIds),
    orgName: candidate.orgName,
    url: candidate.url,
    ...(orgWebsite ? { orgWebsite } : {}),
    adapter: isCervis ? 'cervis' : 'html-llm',
    trusted: false,
    provisional: true,
    defaultType: typeFromPage(html, pageText),
    defaultAddress: pageAddress || quotedAddress,
    defaultContactEmail: pageEmail || quotedEmail,
    discovered: {
      at: now.toISOString(),
      by: 'discover.mjs',
      platform: candidate.platform,
      city: candidate.city,
      evidenceQuote: candidate.evidenceQuote,
    },
  };
}

/**
 * Filter, verify, and cap the model's candidates. Never mutates `sources`.
 * Returns { added: sourceEntry[], dropped: {orgName,url,reason}[] }.
 */
export async function verifyCandidates(candidates, { sources, http, render, now, cap = MAX_NEW_SOURCES, log = () => {} }) {
  const knownUrls = new Set(sources.map((s) => s.url));
  const knownHosts = new Set(sources.map((s) => hostOf(s.url)).filter(Boolean));
  const takenIds = new Set(sources.map((s) => s.id));
  const runHosts = new Set();
  const added = [];
  const dropped = [];
  const drop = (c, reason) => {
    dropped.push({ orgName: c.orgName, url: c.url, reason });
    log(`  drop ${c.url}: ${reason}`);
  };
  const aggregator = /idealist\.org|galaxydigital\.com|justserve\.org|volunteermatch\.org|volunteerhub\.com|handson/i;
  const ordered = [...candidates].sort((a, b) => Number(aggregator.test(b.url || '')) - Number(aggregator.test(a.url || '')));

  for (const c of ordered) {
    const host = hostOf(c.url);
    if (knownUrls.has(c.url)) {
      drop(c, 'url already in sources.json');
      continue;
    }
    if (knownHosts.has(host)) {
      drop(c, `domain ${host} already in sources.json`);
      continue;
    }
    if (runHosts.has(host)) {
      drop(c, `domain ${host} already returned earlier in this run`);
      continue;
    }
    if (added.length >= cap) {
      drop(c, `over the cap of ${cap} new sources per run`);
      continue;
    }
    let html;
    try {
      html = await http.crawl(c.url);
    } catch (err) {
      drop(c, `GET failed: ${err.message}`);
      continue;
    }
    const page = await loadPageText(c.url, { http, render, now, log, html });
    if (!quoteOnPage(html, c.evidenceQuote) && !quoteInText(page.text, c.evidenceQuote)) {
      drop(c, 'evidenceQuote not found on page');
      continue;
    }
    if (!hasListableShifts(page.text, now)) {
      drop(c, 'no dated shifts');
      continue;
    }
    runHosts.add(host);
    const entry = toSourceEntry(c, page.html, takenIds, now);
    added.push(entry);
    log(`  add  ${entry.id} (${entry.adapter}) ${entry.url}`);
  }
  return { added, dropped };
}

function parseArgs(argv) {
  const args = { dryRun: false, now: new Date() };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--now') args.now = new Date(argv[++i]);
  }
  return args;
}

/**
 * deps (all optional, for tests): paths, fetchImpl (Anthropic API), http
 * (page fetcher with crawl()), apiKey, log.
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const args = parseArgs(argv);
  const now = args.now;
  const log = deps.log || ((...m) => console.log(...m));
  const paths = deps.paths || PATHS;

  const sources = readJson(paths.sources, null);
  if (!Array.isArray(sources)) throw new Error(`${paths.sources} must be a JSON array`);

  log(`Asking ${openaiKey() ? `${openaiModel()} (OpenAI) with web_search` : `${MODEL} with ${WEB_SEARCH_TOOL}`} (max ${MAX_SEARCHES} searches, $${BUDGET_USD} cap)...`);
  const queries = querySetFor(now);
  log(`  weekday ${queries.day}: ${queries.cities.join(', ')}`);
  let usage = { inputTokens: 0, outputTokens: 0, webSearches: 0, estimatedCostUsd: 0 };
  let stopReason = null;
  const texts = [];
  while (usage.webSearches < MAX_SEARCHES) {
    const room = MAX_SEARCHES - usage.webSearches;
    const maxUses = Math.min(SEARCHES_PER_CALL, room);
    if (usage.estimatedCostUsd + maxUses * PRICE.perSearch > BUDGET_USD) {
      log(`  stopping before the next search: est. $${usage.estimatedCostUsd.toFixed(4)} plus ${maxUses} searches would pass $${BUDGET_USD}`);
      break;
    }
    const reply = await callModel(buildPrompt(sources, now), {
      apiKey: deps.apiKey ?? process.env.ANTHROPIC_API_KEY,
      fetchImpl: deps.fetchImpl,
      maxUses,
    });
    const part = estimateCost(reply.usage);
    usage = {
      inputTokens: usage.inputTokens + part.inputTokens,
      outputTokens: usage.outputTokens + part.outputTokens,
      webSearches: usage.webSearches + part.webSearches,
      estimatedCostUsd: Math.round((usage.estimatedCostUsd + part.estimatedCostUsd) * 10000) / 10000,
    };
    stopReason = reply.stopReason;
    texts.push(reply.text);
    log(`  stop_reason=${reply.stopReason} searches=${part.webSearches} est. $${usage.estimatedCostUsd.toFixed(4)}`);
    if (part.webSearches < 1 || usage.estimatedCostUsd >= BUDGET_USD) break;
  }

  const parsedReplies = texts.map((text) => parseReply(text));
  const seen = new Set();
  const candidates = [];
  const malformed = [];
  let parsed = false;
  for (const part of parsedReplies) {
    if (part.parsed) parsed = true;
    malformed.push(...part.dropped);
    for (const candidate of part.candidates) {
      if (seen.has(candidate.url)) continue;
      seen.add(candidate.url);
      candidates.push(candidate);
    }
  }
  if (!parsed) log('  model reply had no JSON array; treating as no results');
  log(`  ${candidates.length} candidate(s), ${malformed.length} malformed`);

  const http = deps.http || createHttp({ log });
  const renderer = deps.render ? null : createRenderer();
  let added;
  let dropped;
  try {
    ({ added, dropped } = await verifyCandidates(candidates, { sources, http, render: deps.render || renderer.render, now, log }));
  } finally {
    await renderer?.close();
  }
  const allDropped = [...malformed, ...dropped];

  const report = {
    ranAt: now.toISOString(),
    dryRun: args.dryRun,
    model: MODEL,
    tool: WEB_SEARCH_TOOL,
    stopReason,
    usage,
    candidates: candidates.length,
    added: added.map((s) => ({
      id: s.id,
      orgName: s.orgName,
      url: s.url,
      adapter: s.adapter,
      platform: s.discovered.platform,
      city: s.discovered.city,
      evidenceQuote: s.discovered.evidenceQuote,
    })),
    dropped: allDropped,
  };

  log(`\nAdded ${added.length}, dropped ${allDropped.length}.`);
  if (process.env.GITHUB_STEP_SUMMARY && !deps.paths) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Volunteer source discovery ${args.dryRun ? '(dry run) ' : ''}${nyDateString(now)}\n\n` +
        `Candidates: ${candidates.length}. Added (untrusted): ${added.length}. Dropped: ${allDropped.length}. ` +
        `Searches: ${usage.webSearches}. Est. cost: $${usage.estimatedCostUsd.toFixed(4)}.\n\n` +
        added.map((s) => `- ${s.id} (${s.adapter}) ${s.url}\n`).join(''),
    );
  }

  const nextSources = [...sources, ...added];
  const lost = lostTrustedSources(sources, nextSources);
  if (lost.length) {
    const note = `Refusing to write sources.json: trusted sources would be lost (${lost.join(', ')}).`;
    log(note);
    if (process.env.GITHUB_STEP_SUMMARY && !deps.paths) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Source discovery aborted\n\n${note}\n`);
    }
    return 1;
  }

  if (args.dryRun) {
    if (added.length) log(`\nWould append:\n${JSON.stringify(added, null, 2)}`);
    log('\nDry run: no files written.');
    return 0;
  }

  if (added.length) writeJson(paths.sources, nextSources);
  writeJson(paths.report, report);
  log(`Wrote: ${[added.length && 'sources.json', 'reports/discovered.json'].filter(Boolean).join(', ')}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
