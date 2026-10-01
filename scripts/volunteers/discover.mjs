#!/usr/bin/env node
/**
 * Weekly source discovery: ask Claude Haiku (with server-side web search) for
 * public pages that list dated, sign-up-able volunteer shifts at NC food,
 * water, and health organizations, verify each page ourselves, and append the
 * survivors to sources.json as untrusted sources.
 *
 *   node scripts/volunteers/discover.mjs             append to sources.json, write reports/discovered.json
 *   node scripts/volunteers/discover.mjs --dry-run   print what would be added, write nothing
 *
 * New sources are always trusted:false, so their shifts only reach
 * data/volunteer-pending.json. This script never changes an existing entry.
 */
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { z } from 'zod';

import { pageToText } from './adapters/html-llm.mjs';
import { TYPES, cleanText, createHttp, hostOf, nyDateString, slugify } from './lib.mjs';
import { inferType } from './normalize.mjs';
import { PATHS as RUN_PATHS, readJson, writeJson } from './run.mjs';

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
// $10 per 1,000 searches, so 5 searches is $0.05 before tokens.
export const MAX_SEARCHES = 5;
const MAX_OUTPUT_TOKENS = 2000;
export const MAX_NEW_SOURCES = 5;
const MIN_QUOTE_CHARS = 20;
export const BUDGET_USD = 0.1;
const PRICE = { inputPerMTok: 1, outputPerMTok: 5, cacheWritePerMTok: 1.25, cacheReadPerMTok: 0.1, perSearch: 0.01 };

export const PLATFORMS = ['cervis', 'galaxydigital', 'signupgenius', 'volunteerhub', 'other'];
export const PRIORITY_CITIES = ['Charlotte', 'Raleigh', 'Durham', 'Greensboro', 'Winston-Salem', 'Asheville', 'Wilmington'];
const CERVIS_PATH = /\/acts\/webreg\/eventdetail\.php/i;

export const Candidate = z.object({
  orgName: z.string().min(2).max(200),
  url: z.string().url().max(1000).regex(/^https?:\/\//i, 'url must be http(s)'),
  platform: z.enum(PLATFORMS),
  city: z.string().max(80).nullable().default(null),
  evidenceQuote: z.string().min(1).max(500),
});

export function buildPrompt(sources, now) {
  const knownHosts = [...new Set(sources.map((s) => hostOf(s.url)).filter(Boolean))].sort();
  return [
    'You find volunteer signup pages for Provide, a North Carolina food, water, and health access site.',
    `Today is ${nyDateString(now)} (America/New_York).`,
    '',
    'Task: use web search to find public web pages that list DATED, sign-up-able volunteer shifts (specific dates and times a volunteer can register for) at food, water, or health organizations in North Carolina: food banks, food pantries, soup kitchens, free clinics, and water distribution.',
    `Prioritize these cities: ${PRIORITY_CITIES.join(', ')}.`,
    'Good pages are shift or event signup pages on platforms such as CERVIS (URLs containing acts/webreg/eventdetail.php), Galaxy Digital, SignUpGenius, or VolunteerHub, or an organization page with a dated shift calendar.',
    'Skip general "volunteer with us" pages with no dated shifts, fundraisers, galas, races, donation drives for money, job postings, and organizations outside North Carolina.',
    `Skip anything on these domains, which are already known: ${knownHosts.join(', ') || '(none)'}.`,
    '',
    'Rules:',
    '- Only return pages you actually saw in search results. Never invent or guess a URL or organization.',
    '- evidenceQuote must be a short passage (one sentence, or a date and time line) copied verbatim from that page that shows dated shifts. Do not paraphrase.',
    '- city is the North Carolina city of the shifts, or null if the page does not say.',
    '- platform is one of: ' + PLATFORMS.join(', ') + '.',
    `- Return at most ${MAX_NEW_SOURCES * 2} results. If you find nothing that fits, return [].`,
    '',
    'Respond with JSON only, no prose, exactly this shape:',
    '[{"orgName":"","url":"","platform":"cervis|galaxydigital|signupgenius|volunteerhub|other","city":""|null,"evidenceQuote":""}]',
  ].join('\n');
}

export function requestBody(prompt) {
  return {
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0,
    messages: [{ role: 'user', content: prompt }],
    tools: [
      {
        type: WEB_SEARCH_TOOL,
        name: 'web_search',
        max_uses: MAX_SEARCHES,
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
export async function callModel(prompt, { apiKey = process.env.ANTHROPIC_API_KEY, fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(requestBody(prompt)),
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
    candidates.push({
      orgName: cleanText(c.orgName),
      url: c.url.trim(),
      platform: c.platform,
      city: c.city ? cleanText(c.city) : null,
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

/** True when the quote appears in the page's visible text (whitespace and typographic quotes ignored). */
export function quoteOnPage(html, quote) {
  const needle = squash(quote);
  if (needle.length < MIN_QUOTE_CHARS) return false;
  const $ = cheerio.load(html);
  $('script, style, noscript, template').remove();
  return squash($.root().text()).includes(needle);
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
  return {
    id: uniqueId(`${candidate.orgName} ${candidate.city || hostOf(candidate.url)}`, takenIds),
    orgName: candidate.orgName,
    url: candidate.url,
    adapter: isCervis ? 'cervis' : 'html-llm',
    trusted: false,
    defaultType: typeFromPage(html, pageText),
    defaultAddress: addressFromPage(pageText),
    defaultContactEmail: emailFromPage(html),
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
export async function verifyCandidates(candidates, { sources, http, now, cap = MAX_NEW_SOURCES, log = () => {} }) {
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

  for (const c of candidates) {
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
    if (!quoteOnPage(html, c.evidenceQuote)) {
      drop(c, 'evidenceQuote not found on page');
      continue;
    }
    runHosts.add(host);
    const entry = toSourceEntry(c, html, takenIds, now);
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

  log(`Asking ${MODEL} with ${WEB_SEARCH_TOOL} (max ${MAX_SEARCHES} searches)...`);
  const reply = await callModel(buildPrompt(sources, now), { apiKey: deps.apiKey ?? process.env.ANTHROPIC_API_KEY, fetchImpl: deps.fetchImpl });
  const usage = estimateCost(reply.usage);
  log(`  stop_reason=${reply.stopReason} searches=${usage.webSearches} tokens in/out=${usage.inputTokens}/${usage.outputTokens} est. $${usage.estimatedCostUsd.toFixed(4)}`);
  if (usage.estimatedCostUsd > BUDGET_USD) log(`  WARNING: estimated cost is over the $${BUDGET_USD} per-run budget`);

  const { candidates, dropped: malformed, parsed } = parseReply(reply.text);
  if (!parsed) log('  model reply had no JSON array; treating as no results');
  log(`  ${candidates.length} candidate(s), ${malformed.length} malformed`);

  const http = deps.http || createHttp({ log });
  const { added, dropped } = await verifyCandidates(candidates, { sources, http, now, log });
  const allDropped = [...malformed, ...dropped];

  const report = {
    ranAt: now.toISOString(),
    dryRun: args.dryRun,
    model: MODEL,
    tool: WEB_SEARCH_TOOL,
    stopReason: reply.stopReason,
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

  if (args.dryRun) {
    if (added.length) log(`\nWould append:\n${JSON.stringify(added, null, 2)}`);
    log('\nDry run: no files written.');
    return 0;
  }

  if (added.length) writeJson(paths.sources, [...sources, ...added]);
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
