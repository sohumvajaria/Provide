#!/usr/bin/env node
/**
 * Corroborate volunteer sources before they are trusted.
 *
 *   node scripts/volunteers/verify-org.mjs --new       score provisional sources discover just added
 *   node scripts/volunteers/verify-org.mjs --reverify  Mondays: trusted:false. The 1st: auto-verified.
 *   node scripts/volunteers/verify-org.mjs --dry-run   score, write nothing
 *
 * A source is auto-trusted only at score >= 70, with at least 3 passing checks,
 * including the nonprofit or government check. One web search is never enough.
 * Hand-trusted sources (trustSource missing or "manual") are never scored.
 * Score under 40 drops only a provisional candidate that is not in the file yet.
 * Existing sources are never deleted. Auto-verified sources can be set back to
 * trusted:false below 60 on the monthly re-check, and that is the only way the
 * trusted count may fall.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkRedFlags } from './validate.mjs';
import { milesBetween, tokenSetRatio } from './limits.mjs';
import { cleanText, createGeocoder, createHttp, hostOf, nyDateString, nyParts, slugify } from './lib.mjs';
import { openaiKey, openaiMessages } from './openai.mjs';
import { STATE, STATE_NAME, TIMEZONE } from './region.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
export const PATHS = {
  sources: join(HERE, 'sources.json'),
  report: join(HERE, 'reports', 'verify.json'),
  cache: join(HERE, 'cache'),
};
export const CACHE_TTL_MS = 30 * 86400000;
export const PROPUBLICA_URL = 'https://projects.propublica.org/nonprofits/api/v2/search.json';
export const NAME_MATCH = 0.85;
export const DIRECTORY_MILES = 1;
export const ADDRESS_MILES = 25;

export const DIRECTORY_FILES = [
  'nc211-food-pantries.json',
  'nc211-soup-kitchens.json',
  'foodbankcenc-locations.json',
  'free-clinics-nc.json',
  'health-centers-nc.json',
  'health-departments-nc.json',
];

const PLATFORM_HOSTS = [
  'galaxydigital.com',
  'cervistech.com',
  'volunteerhub.com',
  'signupgenius.com',
  'volunteermatters.org',
  'justserve.org',
  'idealist.org',
  'volunteermatch.org',
  'handsonnwnc.org',
];

export function passesByDomain(url, name = '') {
  const host = hostOf(url || '');
  if (host.endsWith('.gov') || host.endsWith('.edu')) return true;
  return /health department|health dept|cooperative extension/i.test(`${host} ${name}`);
}

export function findNonprofit(name, city, orgs) {
  let best = null;
  for (const org of orgs || []) {
    const ratio = tokenSetRatio(name, org?.name || '');
    if (ratio < NAME_MATCH) continue;
    if (city && org?.city && slugify(city) !== slugify(org.city)) continue;
    if (!city && org?.city) continue;
    if (!best || ratio > best.ratio) best = { ein: org.ein ? String(org.ein) : '', name: org.name, city: org.city || '', ratio };
  }
  return best;
}

export function findDirectoryHit(name, geo, records) {
  let best = null;
  for (const rec of records || []) {
    if (!Number.isFinite(rec?.lat) || !Number.isFinite(rec?.lng)) continue;
    const ratio = tokenSetRatio(name, rec.name || '');
    if (ratio < NAME_MATCH) continue;
    const miles = geo ? milesBetween(geo, rec) : Infinity;
    if (miles > DIRECTORY_MILES) continue;
    if (!best || ratio > best.ratio) best = { name: rec.name, lat: rec.lat, lng: rec.lng, city: rec.city || '', miles, ratio, file: rec.file || '' };
  }
  return best;
}

function sameHost(host, banned) {
  return banned.some((b) => b && (host === b || host.endsWith(`.${b}`)));
}

/** Independent domains mentioning the org. 2 or more is 20 points, one is 10. */
export function mentionScore(domains, { orgHost = '', listingHost = '', allow = [] } = {}) {
  const allowed = allow.filter(Boolean);
  const banned = [...PLATFORM_HOSTS, orgHost, listingHost].filter((host) => host && !allowed.some((ok) => host === ok || host.endsWith(`.${ok}`)));
  const unique = [];
  for (const domain of domains || []) {
    const host = hostOf(domain.includes('://') ? domain : `https://${domain}`);
    if (!host || sameHost(host, banned) || unique.includes(host)) continue;
    unique.push(host);
  }
  if (unique.length >= 2) return { id: 'mention', label: 'Independent mention', passed: true, points: 20, detail: unique.slice(0, 4).join(', ') };
  if (unique.length === 1) return { id: 'mention', label: 'Independent mention', passed: true, points: 10, detail: unique[0] };
  return { id: 'mention', label: 'Independent mention', passed: false, points: 0, detail: 'no independent domain' };
}

export function websiteScore({ listingUrl, orgWebsite, homepageHtml = '', volunteerHtml = '' }) {
  const listingHost = hostOf(listingUrl);
  const orgHost = hostOf(orgWebsite || '');
  if (orgHost && listingHost === orgHost) {
    return { id: 'website', label: 'Official website', passed: true, points: 20, detail: 'listing is on the org domain' };
  }
  const blob = `${homepageHtml}\n${volunteerHtml}`;
  if (orgHost && listingHost && (blob.includes(listingUrl) || blob.includes(listingHost))) {
    return { id: 'website', label: 'Official website', passed: true, points: 20, detail: 'org site links to the listing' };
  }
  return { id: 'website', label: 'Official website', passed: false, points: 0, detail: 'org site does not link to the listing' };
}

export function addressScore(geo, { propublicaCity = '', directory = null } = {}) {
  if (!geo || geo.state !== STATE) return { id: 'address', label: 'Address sanity', passed: false, points: 0, detail: `address is not in ${STATE_NAME}` };
  if (propublicaCity && slugify(geo.city) === slugify(propublicaCity)) {
    return { id: 'address', label: 'Address sanity', passed: true, points: 10, detail: geo.city };
  }
  if (directory && milesBetween(geo, directory) <= ADDRESS_MILES) {
    return { id: 'address', label: 'Address sanity', passed: true, points: 10, detail: `${Math.round(milesBetween(geo, directory))} mi from directory match` };
  }
  return { id: 'address', label: 'Address sanity', passed: false, points: 0, detail: 'city does not match a corroborating source' };
}

export function contentScore(pageText, reply) {
  const text = cleanText(pageText);
  const flag = checkRedFlags({ name: text.slice(0, 400), description: text.slice(0, 2000), notes: '' }, {});
  if (flag) return { id: 'content', label: 'Content sanity', passed: false, points: 0, detail: flag };
  const quote = cleanText(reply?.quote || '');
  if (!reply || typeof reply.pass !== 'boolean' || !quote) {
    return { id: 'content', label: 'Content sanity', passed: false, points: 0, detail: 'no content classification' };
  }
  if (!text.toLowerCase().includes(quote.toLowerCase().slice(0, 80))) {
    return { id: 'content', label: 'Content sanity', passed: false, points: 0, detail: 'content quote not on page' };
  }
  if (!reply.pass) return { id: 'content', label: 'Content sanity', passed: false, points: 0, detail: quote };
  if (!/\b(food|meal|pantry|kitchen|water|health|clinic|hunger)\b/i.test(text)) {
    return { id: 'content', label: 'Content sanity', passed: false, points: 0, detail: 'no food, water, or health mission' };
  }
  return { id: 'content', label: 'Content sanity', passed: true, points: 5, detail: quote };
}

/**
 * @param {{ orgName: string, city?: string, listingUrl: string, orgWebsite?: string, orgs?: object[], directories?: object[], geo?: object, homepageHtml?: string, volunteerHtml?: string, mentionDomains?: string[], contentReply?: object, pageText?: string }} input
 */
export function buildChecks(input) {
  const gov = passesByDomain(input.orgWebsite || input.listingUrl, input.orgName);
  const hit = gov ? null : findNonprofit(input.orgName, input.city || '', input.orgs);
  const nonprofit = gov
    ? { id: 'nonprofit', label: 'Registered nonprofit', passed: true, points: 30, detail: 'government or school domain' }
    : hit
      ? { id: 'nonprofit', label: 'Registered nonprofit', passed: true, points: 30, detail: `EIN ${hit.ein}`.trim(), ein: hit.ein }
      : { id: 'nonprofit', label: 'Registered nonprofit', passed: false, points: 0, detail: `no ProPublica match in ${STATE_NAME}` };
  const directory = findDirectoryHit(input.orgName, input.geo, input.directories);
  const checks = [
    nonprofit,
    websiteScore(input),
    mentionScore(input.mentionDomains, { orgHost: hostOf(input.orgWebsite || ''), listingHost: hostOf(input.listingUrl) }),
    directory
      ? { id: 'directory', label: 'Partner directory', passed: true, points: 15, detail: directory.name }
      : { id: 'directory', label: 'Partner directory', passed: false, points: 0, detail: 'not in a local directory within 1 mile' },
    addressScore(input.geo, { propublicaCity: hit?.city || '', directory }),
    contentScore(input.pageText || '', input.contentReply),
  ];
  return checks;
}

export function decideTrust(checks) {
  const score = checks.reduce((n, c) => n + (c.points || 0), 0);
  const passed = checks.filter((c) => c.passed).length;
  const nonprofit = checks.some((c) => c.id === 'nonprofit' && c.passed);
  let outcome = 'drop';
  if (score >= 70 && passed >= 3 && nonprofit) outcome = 'trust';
  else if (score >= 40) outcome = 'pending';
  return { score, passed, outcome };
}

/** A person marked this source trusted. Discovery and verification leave it alone. */
export function isHandTrusted(source) {
  return source.trusted === true && (!source.trustSource || source.trustSource === 'manual');
}

/** True when discover.mjs appended this source and verification has not accepted it yet. */
export function isNewCandidate(source) {
  return source.provisional === true && !isHandTrusted(source);
}

/**
 * Trusted ids present in `before` and missing from `after`, ignoring ids in
 * `allowedIds` (auto-verified sources set back to trusted:false below 60).
 */
export function lostTrustedSources(before, after, allowedIds = new Set()) {
  const still = new Set((after || []).filter((s) => s.trusted).map((s) => s.id));
  const allowed = allowedIds instanceof Set ? allowedIds : new Set(allowedIds || []);
  return (before || []).filter((s) => s.trusted && !still.has(s.id) && !allowed.has(s.id)).map((s) => s.id);
}

/** Monday re-check for untrusted sources. The 1st re-checks auto-verified sources. Manual trust is never selected. */
export function reverifyKind(source, now) {
  if (isHandTrusted(source)) return null;
  const parts = nyParts(now);
  if (!source.trusted && parts.weekday === 1) return 'weekly';
  if (source.trusted && source.trustSource === 'auto-verified' && parts.day === 1) return 'monthly';
  return null;
}

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

function cachePath(dir, key) {
  const name = createHash('sha256').update(key).digest('hex').slice(0, 24);
  return join(dir, `${name}.json`);
}

export function cacheRead(dir, key, now, ttlMs = CACHE_TTL_MS) {
  const path = cachePath(dir, key);
  if (!existsSync(path)) return null;
  try {
    const body = JSON.parse(readFileSync(path, 'utf8'));
    if (!body?.storedAt || now.getTime() - new Date(body.storedAt).getTime() > ttlMs) return null;
    return body.value;
  } catch {
    return null;
  }
}

export function cacheWrite(dir, key, value, now) {
  writeJson(cachePath(dir, key), { storedAt: now.toISOString(), value });
}

export function loadDirectories(root = join(ROOT, 'data')) {
  const out = [];
  for (const file of DIRECTORY_FILES) {
    const list = readJson(join(root, file), []);
    if (!Array.isArray(list)) continue;
    for (const rec of list) {
      if (!rec?.name) continue;
      out.push({ name: rec.name, lat: Number(rec.lat), lng: Number(rec.lng), city: rec.city || '', file });
    }
  }
  return out;
}

export const ORG_VERIFY_BUDGET_USD = 0.3;

/**
 * Score one organization behind an aggregator listing. Cached 30 days by
 * normalized name and city. The aggregator host counts as a single mention.
 * Returns { deferred: true } when this run's verification budget is spent.
 */
export async function scoreListingOrg(org, deps = {}) {
  const now = deps.now || new Date();
  const cacheDir = deps.cacheDir;
  const key = `orgver:${slugify(`${org.orgName || ''} ${org.city || ''}`)}`;
  if (cacheDir) {
    const hit = cacheRead(cacheDir, key, now);
    if (hit) return { ...hit, cached: true };
  }
  const usage = deps.usage || { estimatedCostUsd: 0, inputTokens: 0, outputTokens: 0, webSearches: 0 };
  if (usage.estimatedCostUsd >= ORG_VERIFY_BUDGET_USD) return { deferred: true, score: null, outcome: 'pending' };

  const listingUrl = org.listingUrl || '';
  const orgWebsite = org.orgWebsite || '';
  let orgs = [];
  try {
    orgs = deps.lookupPropublica
      ? await deps.lookupPropublica(org.orgName)
      : await defaultPropublica(org.orgName, { fetchImpl: deps.fetchImpl || globalThis.fetch, cacheDir, now });
  } catch (err) {
    deps.log?.(`  ${org.orgName} ProPublica: ${err.message}`);
  }
  const geo = org.address && deps.geocode ? await deps.geocode(org.address) : org.geo || null;
  const mentionDomains = [];
  if (org.aggregatorHost) mentionDomains.push(org.aggregatorHost);
  const usageBox = { current: usage };
  if (!deps.searchMentions && (deps.apiKey || process.env.ANTHROPIC_API_KEY || openaiKey()) && usage.estimatedCostUsd < ORG_VERIFY_BUDGET_USD) {
    try {
      const more = await liveMentions(
        { orgName: org.orgName, discovered: { city: org.city || '' } },
        { fetchImpl: deps.fetchImpl || globalThis.fetch, apiKey: deps.apiKey ?? (process.env.ANTHROPIC_API_KEY || openaiKey()), cacheDir, now, usage: usageBox },
      );
      mentionDomains.push(...more);
    } catch (err) {
      deps.log?.(`  ${org.orgName} mentions: ${err.message}`);
    }
  } else if (deps.searchMentions) {
    mentionDomains.push(...(await deps.searchMentions(org)));
  }
  const pageText = `${org.orgName} ${org.quote || ''} ${org.pageText || ''}`;
  const checks = buildChecks({
    orgName: org.orgName,
    city: org.city || '',
    listingUrl,
    orgWebsite,
    orgs,
    directories: deps.directories || [],
    geo,
    homepageHtml: org.homepageHtml || '',
    mentionDomains,
    contentReply: org.contentReply || null,
    pageText,
  });
  const rawHost = String(org.aggregatorHost || '');
  const aggregatorHost = hostOf(rawHost.includes('://') ? rawHost : `https://${rawHost}`);
  checks[2] = mentionScore(mentionDomains, {
    orgHost: hostOf(orgWebsite || ''),
    listingHost: hostOf(listingUrl),
    allow: aggregatorHost ? [aggregatorHost] : [],
  });
  const decision = decideTrust(checks);
  const result = {
    score: decision.score,
    outcome: decision.outcome,
    checks: checks.map(({ id, passed, points, detail }) => ({ id, passed, points, detail })),
    deferred: false,
  };
  if (cacheDir) cacheWrite(cacheDir, key, result, now);
  Object.assign(usage, usageBox.current);
  return result;
}

function checkedToday(source, now) {
  const at = source.verification?.checkedAt;
  return !!at && nyDateString(new Date(at)) === nyDateString(now);
}

function volunteerUrl(orgWebsite) {
  try {
    return new URL('/volunteer', orgWebsite).href;
  } catch {
    return '';
  }
}

function costOf(usage) {
  const searches = usage?.server_tool_use?.web_search_requests || 0;
  const usd = ((usage?.input_tokens || 0) * 1 + (usage?.output_tokens || 0) * 5) / 1e6 + searches * 0.01;
  return {
    inputTokens: usage?.input_tokens || 0,
    outputTokens: usage?.output_tokens || 0,
    webSearches: searches,
    estimatedCostUsd: Math.round(usd * 10000) / 10000,
  };
}

async function anthropic(body, fetchImpl, apiKey) {
  const openai = openaiKey();
  if (openai) return openaiMessages(body, { apiKey: openai, fetchImpl, timeoutMs: 120000 });
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
  return res.json();
}

function domainsFromSearch(body) {
  const hosts = [];
  for (const block of body?.content || []) {
    const results = Array.isArray(block.content) ? block.content : [];
    for (const hit of results) if (hit?.url) hosts.push(hit.url);
    for (const cite of block.citations || []) if (cite?.url) hosts.push(cite.url);
  }
  return hosts;
}

async function liveMentions(source, { fetchImpl, apiKey, cacheDir, now, usage }) {
  const key = `mentions:${slugify(`${source.orgName} ${source.discovered?.city || ''}`)}`;
  const cached = cacheRead(cacheDir, key, now);
  if (cached) return cached;
  if (!apiKey) return [];
  const body = await anthropic(
    {
      model: 'claude-haiku-4-5',
      max_tokens: 400,
      temperature: 0,
      messages: [{ role: 'user', content: `Search for independent pages, not the organization's own site, that mention "${source.orgName}" ${source.discovered?.city || ''} ${STATE} volunteer. Reply with the urls you found, one per line.` }],
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1, user_location: { type: 'approximate', region: STATE_NAME, country: 'US', timezone: TIMEZONE } }],
    },
    fetchImpl,
    apiKey,
  );
  usage.current = addCost(usage.current, costOf(body.usage));
  const domains = domainsFromSearch(body);
  cacheWrite(cacheDir, key, domains, now);
  return domains;
}

async function liveContent(pageText, { fetchImpl, apiKey, usage }) {
  if (!apiKey) return null;
  const body = await anthropic(
    {
      model: 'claude-haiku-4-5',
      max_tokens: 300,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: `Classify this volunteer page. pass is true only when it is a real food, water, or health volunteer opportunity and not a fundraiser, paid event, members-only role, or court-ordered-only role. quote must be verbatim text from the page. JSON only: {"pass":true,"quote":""}\n\n${pageText.slice(0, 6000)}`,
        },
      ],
    },
    fetchImpl,
    apiKey,
  );
  usage.current = addCost(usage.current, costOf(body.usage));
  const text = (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function addCost(total, part) {
  return {
    inputTokens: (total.inputTokens || 0) + part.inputTokens,
    outputTokens: (total.outputTokens || 0) + part.outputTokens,
    webSearches: (total.webSearches || 0) + part.webSearches,
    estimatedCostUsd: Math.round(((total.estimatedCostUsd || 0) + part.estimatedCostUsd) * 10000) / 10000,
  };
}

async function defaultPropublica(name, { fetchImpl, cacheDir, now }) {
  const key = `propublica:${slugify(name)}`;
  const hit = cacheRead(cacheDir, key, now);
  if (hit) return hit;
  const url = `${PROPUBLICA_URL}?q=${encodeURIComponent(name)}&state%5Bid%5D=${STATE}`;
  const res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`ProPublica HTTP ${res.status}`);
  const body = await res.json();
  const orgs = Array.isArray(body?.organizations) ? body.organizations : [];
  cacheWrite(cacheDir, key, orgs, now);
  return orgs;
}

function parseArgs(argv) {
  const args = { dryRun: false, mode: 'reverify', now: new Date() };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--new') args.mode = 'new';
    else if (argv[i] === '--reverify') args.mode = 'reverify';
    else if (argv[i] === '--now') args.now = new Date(argv[++i]);
  }
  return args;
}

/**
 * deps overrides (tests): fetchImpl, http, geocode, directories, lookupPropublica,
 * searchMentions, classifyContent, loadPage. All optional.
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const args = parseArgs(argv);
  const now = args.now;
  const log = deps.log || ((...m) => console.log(...m));
  const paths = deps.paths || PATHS;
  const sources = readJson(paths.sources, null);
  if (!Array.isArray(sources)) throw new Error(`${paths.sources} must be a JSON array`);

  const targets = sources.filter((source) => {
    if (isHandTrusted(source)) return false;
    if (checkedToday(source, now)) return false;
    if (args.mode === 'new') return isNewCandidate(source);
    return reverifyKind(source, now) != null;
  });
  log(`verify-org ${args.mode}: ${targets.length} source(s)`);
  if (!targets.length) {
    log('Nothing to verify.');
    return 0;
  }

  const http = deps.http || createHttp({ log });
  const geocode = deps.geocode || createGeocoder(http, log);
  const directories = deps.directories || loadDirectories();
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const cacheDir = paths.cache || PATHS.cache;
  const usageBox = { current: { inputTokens: 0, outputTokens: 0, webSearches: 0, estimatedCostUsd: 0 } };
  const apiKey = deps.apiKey ?? (process.env.ANTHROPIC_API_KEY || openaiKey());
  const decisions = [];

  for (const source of targets) {
    const listingUrl = source.url;
    const orgWebsite = source.orgWebsite || '';
    const city = source.discovered?.city || '';
    let orgs = [];
    try {
      orgs = deps.lookupPropublica
        ? await deps.lookupPropublica(source.orgName)
        : await defaultPropublica(source.orgName, { fetchImpl, cacheDir, now });
    } catch (err) {
      log(`  ${source.id} ProPublica: ${err.message}`);
    }
    const address = source.defaultAddress || source.discovered?.address || '';
    const geo = address ? await geocode(address) : null;
    let homepageHtml = '';
    let volunteerHtml = '';
    if (deps.loadPage) {
      homepageHtml = (await deps.loadPage(orgWebsite)) || '';
      volunteerHtml = (await deps.loadPage(volunteerUrl(orgWebsite))) || '';
    } else if (orgWebsite) {
      try {
        homepageHtml = await http.crawl(orgWebsite);
      } catch (err) {
        log(`  ${source.id} homepage: ${err.message}`);
      }
      const volUrl = volunteerUrl(orgWebsite);
      if (volUrl) {
        try {
          volunteerHtml = await http.crawl(volUrl);
        } catch {
          /* a missing /volunteer page is normal */
        }
      }
    }
    let mentionDomains = [];
    if (deps.searchMentions) mentionDomains = await deps.searchMentions(source);
    else {
      try {
        mentionDomains = await liveMentions(source, { fetchImpl, apiKey, cacheDir, now, usage: usageBox });
      } catch (err) {
        log(`  ${source.id} mentions: ${err.message}`);
      }
    }
    let pageText = source.discovered?.evidenceQuote || source.orgName;
    if (deps.loadPage) pageText = `${pageText}\n${(await deps.loadPage(listingUrl)) || ''}`;
    else {
      try {
        pageText = `${pageText}\n${await http.crawl(listingUrl)}`;
      } catch (err) {
        log(`  ${source.id} listing: ${err.message}`);
      }
    }
    const contentReply = deps.classifyContent
      ? await deps.classifyContent(pageText)
      : await liveContent(pageText, { fetchImpl, apiKey, usage: usageBox }).catch((err) => {
          log(`  ${source.id} content: ${err.message}`);
          return null;
        });
    const checks = buildChecks({
      orgName: source.orgName,
      city,
      listingUrl,
      orgWebsite,
      orgs,
      directories,
      geo,
      homepageHtml,
      volunteerHtml,
      mentionDomains,
      contentReply,
      pageText,
    });
    const decision = decideTrust(checks);
    const verification = {
      score: decision.score,
      checks: checks.map(({ id, label, passed, points, detail }) => ({ id, label, passed, points, detail })),
      checkedAt: now.toISOString(),
      ein: checks.find((c) => c.ein)?.ein || source.verification?.ein || null,
    };
    const before = source.trusted;
    let action = decision.outcome;
    if (args.mode === 'reverify' && source.trustSource === 'auto-verified') {
      if (decision.score < 60) {
        source.trusted = false;
        action = 'untrusted';
      } else action = 'kept';
    } else if (decision.outcome === 'trust') {
      source.trusted = true;
      source.trustSource = 'auto-verified';
      source.autoTrustedOn = nyDateString(now);
      delete source.provisional;
      action = 'auto-trusted';
    } else if (decision.outcome === 'drop' && source.provisional) {
      action = 'rejected';
    } else if (decision.outcome === 'drop') {
      delete source.provisional;
      action = 'removal-candidate';
    } else {
      delete source.provisional;
      action = 'pending';
    }
    source.verification = verification;
    decisions.push({ id: source.id, orgName: source.orgName, action, score: decision.score, wasTrusted: before });
    log(`  ${source.id} score ${decision.score} -> ${action}`);
  }

  const rejectedIds = new Set(decisions.filter((d) => d.action === 'rejected').map((d) => d.id));
  const allowedUntrust = new Set(decisions.filter((d) => d.action === 'untrusted').map((d) => d.id));
  const next = sources.filter((s) => !rejectedIds.has(s.id));
  const lost = lostTrustedSources(sources, next, allowedUntrust);
  const counts = {
    autoTrusted: decisions.filter((d) => d.action === 'auto-trusted').length,
    pending: decisions.filter((d) => d.action === 'pending').length,
    rejected: decisions.filter((d) => d.action === 'rejected').length,
    untrusted: decisions.filter((d) => d.action === 'untrusted').length,
    kept: decisions.filter((d) => d.action === 'kept').length,
    removalCandidates: decisions.filter((d) => d.action === 'removal-candidate').length,
  };
  const usage = usageBox.current;
  const report = { ranAt: now.toISOString(), mode: args.mode, dryRun: args.dryRun, usage, counts, decisions, lostTrusted: lost };
  log(`auto-trusted ${counts.autoTrusted}, pending ${counts.pending}, rejected ${counts.rejected}, untrusted ${counts.untrusted}, removal candidates ${counts.removalCandidates}`);
  if (lost.length) {
    const note = `Refusing to write sources.json: trusted sources would be lost (${lost.join(', ')}). An auto-verified source falling below 60 is the only trusted source that may be unset.`;
    log(note);
    if (process.env.GITHUB_STEP_SUMMARY && !deps.paths) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Org verification aborted\n\n${note}\n`);
    }
    return 1;
  }
  if (process.env.GITHUB_STEP_SUMMARY && !deps.paths) {
    const lines = [
      ...decisions.filter((d) => d.action === 'untrusted').map((d) => `- ${d.orgName} (${d.id}) score ${d.score}, no longer auto-trusted`),
      ...decisions.filter((d) => d.action === 'removal-candidate').map((d) => `- ${d.orgName} (${d.id}) score ${d.score}, candidate for removal`),
    ];
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Org verification ${args.dryRun ? '(dry run) ' : ''}${nyDateString(now)}\n\n` +
        `New auto-trusted: ${counts.autoTrusted}. Pending: ${counts.pending}. Rejected (not added): ${counts.rejected}. ` +
        `Auto-untrusted: ${counts.untrusted}. Candidates for removal: ${counts.removalCandidates}. Est. cost: $${usage.estimatedCostUsd.toFixed(4)}.\n` +
        (lines.length ? `\n${lines.join('\n')}\n` : ''),
    );
  }
  if (args.dryRun) {
    log('Dry run: no files written.');
    return 0;
  }
  writeJson(paths.sources, next);
  writeJson(paths.report, report);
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
