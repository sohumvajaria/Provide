#!/usr/bin/env node
/**
 * Discover, validate, and publish volunteer opportunities.
 *
 *   node scripts/volunteers/run.mjs             update data files
 *   node scripts/volunteers/run.mjs --dry-run   print what would change, write nothing
 *   node scripts/volunteers/run.mjs --only <sourceId>
 *
 * Trusted sources publish to data/volunteer-opportunities.json. Untrusted
 * sources go to data/volunteer-pending.json (never deployed) for review via
 * approve.mjs. Rejections are written to reports/last-run.json.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import * as cervis from './adapters/cervis.mjs';
import * as galaxy from './adapters/galaxy.mjs';
import * as htmlLlm from './adapters/html-llm.mjs';
import * as icalAdapter from './adapters/ical.mjs';
import * as idealist from './adapters/idealist.mjs';
import * as jsonld from './adapters/jsonld.mjs';
import { TYPES, createGeocoder, createHttp, hostOf, nyDateString } from './lib.mjs';
import { AUTO_TRUST_RAMP, MAX_PER_SOURCE, applyPublishLimits, verifiedViaLine } from './limits.mjs';
import { diff, mergeRun, sortItems, withProvenance } from './merge.mjs';
import { toItem } from './normalize.mjs';
import { createRenderer } from './render.mjs';
import { loadDirectories, scoreListingOrg } from './verify-org.mjs';
import {
  PublishedFile,
  checkAddress,
  checkDuplicate,
  checkNorthCarolina,
  checkRedFlags,
  checkRelevance,
  checkSchedule,
  checkSignup,
  checkSourceDomain,
} from './validate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
export const PATHS = {
  sources: join(HERE, 'sources.json'),
  live: join(ROOT, 'data', 'volunteer-opportunities.json'),
  pending: join(ROOT, 'data', 'volunteer-pending.json'),
  report: join(HERE, 'reports', 'last-run.json'),
};
/** Abort the live-file write when trusted raw listings fall below this fraction of the last successful run. */
export const RAW_KEEP_FRACTION = 0.3;

export const ADAPTERS = { cervis, galaxy, idealist, ical: icalAdapter, jsonld, 'html-llm': htmlLlm };

const SourceEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  orgName: z.string().min(1),
  url: z.string().url(),
  adapter: z.enum(Object.keys(ADAPTERS)),
  trusted: z.boolean(),
  defaultType: z.enum(TYPES),
  defaultAddress: z.string(),
  defaultContactEmail: z.string(),
});

export const PENDING_NOTE =
  'Auto-discovered listings awaiting human review. This file is never deployed. Approve with: node scripts/volunteers/approve.mjs <id|--all>';

export function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

export function loadSources(path = PATHS.sources) {
  const list = readJson(path, null);
  if (!Array.isArray(list)) throw new Error(`${path} must be a JSON array`);
  return list.map((entry, i) => {
    const parsed = SourceEntry.safeParse(entry);
    if (!parsed.success) throw new Error(`sources.json entry ${i}: ${parsed.error.issues[0].message}`);
    return { ...entry, ...parsed.data };
  });
}

function parseArgs(argv) {
  const args = { dryRun: false, only: null, now: new Date() };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--only') args.only = argv[++i];
    else if (argv[i] === '--now') args.now = new Date(argv[++i]);
  }
  return args;
}

export async function processSource(source, ctx) {
  const { http, geocode, linkWorks, now, sources, existingElsewhere, log, render } = ctx;
  const rejected = [];
  const reject = (title, reason) => rejected.push({ sourceId: source.id, title, reason });

  const raws = await ADAPTERS[source.adapter].extract(source, {
    http,
    now,
    render,
    log,
    cacheDir: join(HERE, 'cache'),
    onDropped: (d) => reject(d.title, d.reason),
  });
  log(`  ${raws.length} raw listing(s) extracted`);
  const adapterDropped = rejected.length;

  const accepted = [];
  for (const raw of raws) {
    let item = toItem(raw, source, null, now);
    const cheap =
      checkSourceDomain(item.sourceUrl, sources) ||
      checkAddress(item) ||
      checkRedFlags(item, raw) ||
      checkSchedule(item, raw, now) ||
      checkRelevance(item, raw);
    if (cheap) {
      reject(item.name, cheap);
      continue;
    }

    const geo = await geocode(item.address);
    const notNc = checkNorthCarolina(geo);
    if (notNc) {
      reject(item.name, `${notNc}: "${item.address}"`);
      continue;
    }
    item = toItem(raw, source, geo, now);

    let linkOk = await linkWorks(item.website);
    if (!linkOk && item.sourceUrl !== item.website) linkOk = await linkWorks(item.sourceUrl);
    const late =
      checkSignup(item, linkOk) || checkDuplicate(item, [...existingElsewhere, ...accepted]);
    if (late) {
      reject(item.name, late);
      continue;
    }
    if (accepted.some((a) => a.id === item.id)) {
      reject(item.name, `listed twice on the source page (${item.id})`);
      continue;
    }
    accepted.push(item);
  }

  const kept = sortItems(accepted).slice(0, MAX_PER_SOURCE);
  for (const extra of sortItems(accepted).slice(MAX_PER_SOURCE)) {
    reject(extra.name, `valid, but over the per-source limit of ${MAX_PER_SOURCE} (soonest kept): ${extra.scheduleSummary}`);
  }
  if (rejected.length) {
    log(`  first rejections: ${rejected.slice(0, 3).map((r) => r.reason).join(' | ')}`);
  }
  return { valid: kept, rejected, rawCount: raws.length + adapterDropped };
}

function summaryMarkdown({ now, results, liveDiff, pendingDiff, live, pending, rejected, dryRun, abortNote, orgCount, cityCount }) {
  const lines = [
    abortNote || '',
    `### Volunteer opportunities ${dryRun ? '(dry run) ' : ''}${nyDateString(now)}`,
    '',
    `| | Count |`,
    `|---|---|`,
    `| Published (live, auto) | ${live.filter((i) => i.source === 'auto').length} |`,
    `| Live total (manual + auto) | ${live.length} |`,
    `| Pending review | ${pending.length} |`,
    `| Rejected this run | ${rejected.length} |`,
    '',
    `Live: +${liveDiff.added.length} added, ${liveDiff.updated.length} updated, -${liveDiff.removed.length} removed. ` +
      `Pending: +${pendingDiff.added.length} added, ${pendingDiff.updated.length} updated, -${pendingDiff.removed.length} removed.`,
    '',
    `| Distinct orgs | ${orgCount} |`,
    `| Distinct cities | ${cityCount} |`,
    '',
    '| Source | Trusted | Status | Raw | Valid | Published | Top rejection reasons |',
    '|---|---|---|---|---|---|---|',
    ...results.map((r) => {
      const top = topReasons(r.rejected || [], 3).map(([name, n]) => `${name} ${n}`).join('; ');
      return `| ${r.source.id} | ${r.source.trusted ? 'yes' : 'no'} | ${sourceStatus(r)} | ${r.rawCount || 0} | ${r.validated ?? r.valid.length} | ${r.published ?? r.valid.length} | ${top} |`;
    }),
  ];
  return `${lines.filter((line, i) => line !== '' || i > 0).join('\n')}\n`;
}

function sourceStatus(r) {
  if (r.stale) return 'stale';
  return r.ok ? 'ok' : `failed: ${r.error}`;
}

/** True when this run's trusted raw count is more than 70% below the last successful run. */
export function rawTrustedCollapsed(previous, current) {
  if (typeof previous !== 'number' || !(previous > 0)) return false;
  return current < previous * RAW_KEEP_FRACTION;
}

function trustedRawCount(results) {
  return results.filter((r) => r.source.trusted && !r.source.aggregator).reduce((n, r) => n + (r.rawCount || 0), 0);
}

export function rejectionBucket(reason) {
  const r = String(reason);
  if (/no open spots|full, waitlist/i.test(r)) return 'full / no open spots';
  if (/in the past/i.test(r)) return 'past';
  if (/60 days/i.test(r)) return '>60 days';
  if (/per-source limit/i.test(r)) return 'over per-source cap';
  if (/per location/i.test(r)) return 'over per-location-per-day cap';
  if (/per-org limit/i.test(r)) return 'over per-org cap';
  if (/ongoing role/i.test(r)) return 'over ongoing cap';
  if (/^no address/i.test(r)) return 'no address';
  if (/did not geocode/i.test(r)) return 'geocode failed';
  if (/outside North Carolina|not an NC listing/i.test(r)) return 'not NC';
  if (/duplicate/i.test(r)) return 'duplicate';
  if (/no start time|no shift time|no dates/i.test(r)) return 'no date';
  if (/relevance/i.test(r)) return 'LLM low relevance';
  if (/remote or virtual/i.test(r)) return 'remote';
  if (/court-ordered/i.test(r)) return 'court-ordered only';
  if (/out of scope|not food, water/i.test(r)) return 'out of scope';
  if (/org verification score/i.test(r)) return 'org score below 40';
  if (/evidence quote/i.test(r)) return 'evidence quote missing';
  return 'other';
}

export function topReasons(rejected, n = 3) {
  const counts = new Map();
  for (const row of rejected || []) {
    const bucket = rejectionBucket(row.reason);
    counts.set(bucket, (counts.get(bucket) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
}

function histogram(rejected) {
  const counts = new Map();
  for (const row of rejected || []) {
    const bucket = rejectionBucket(row.reason);
    counts.set(bucket, (counts.get(bucket) || 0) + 1);
  }
  return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function countBy(list, keyFn) {
  const m = new Map();
  for (const x of list) m.set(keyFn(x), (m.get(keyFn(x)) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const args = parseArgs(argv);
  const now = args.now;
  const log = deps.log || ((...m) => console.log(...m));
  const paths = deps.paths || PATHS;

  let sources = loadSources(paths.sources);
  const allSources = sources;
  if (args.only) sources = sources.filter((s) => s.id === args.only);
  if (!sources.length) throw new Error('no sources to run');

  const liveDoc = readJson(paths.live, { updated: '', note: '', opportunities: [] });
  const pendingDoc = readJson(paths.pending, { updated: '', note: PENDING_NOTE, opportunities: [] });
  const liveBefore = liveDoc.opportunities.map(withProvenance);
  const pendingBefore = pendingDoc.opportunities.map(withProvenance);

  const http = deps.http || createHttp({ log });
  const geocode = deps.geocode || createGeocoder(http, log);
  const linkCache = new Map();
  const linkWorks = async (url) => {
    if (!linkCache.has(url)) linkCache.set(url, await http.linkWorks(url));
    return linkCache.get(url);
  };

  const results = [];
  const rejected = [];
  const renderer = createRenderer();
  try {
    for (const source of sources) {
      log(`\n[${source.id}] ${source.adapter} ${source.url}`);
      const existingElsewhere = [...liveBefore, ...pendingBefore, ...results.flatMap((r) => r.valid)].filter(
        (i) => i.source === 'manual' || i.sourceUrl !== source.url
      );
      try {
        const out = await processSource(source, {
          http,
          geocode,
          linkWorks,
          now,
          sources: allSources,
          existingElsewhere,
          log,
          render: renderer.render,
        });
        results.push({ source, ok: true, valid: out.valid, rawCount: out.rawCount, rejected: out.rejected });
        rejected.push(...out.rejected);
        log(`  ${out.rawCount} raw, ${out.valid.length} valid -> ${source.trusted ? 'live' : 'pending'}; ${out.rejected.length} rejected`);
      } catch (err) {
        results.push({ source, ok: false, valid: [], rawCount: 0, error: err.message });
        log(`  FAILED: ${err.message}`);
      }
    }
  } finally {
    await renderer.close();
  }

  const liveSourceUrls = new Set(liveBefore.filter((i) => i.source === 'auto' && i.sourceUrl).map((i) => i.sourceUrl));
  for (const r of results) {
    r.stale = liveSourceUrls.has(r.source.url) && !(r.ok && r.rawCount > 0);
    if (r.stale) log(`  ${r.source.id} marked stale; previous live items kept (expired ones still drop)`);
    r.validated = r.valid.length;
  }

  const orgUsage = { inputTokens: 0, outputTokens: 0, webSearches: 0, estimatedCostUsd: 0 };
  let directories;
  for (const r of results) {
    if (!r.ok || !r.source.aggregator) continue;
    if (!directories) directories = loadDirectories();
    const next = [];
    for (const item of r.valid) {
      const scored = await scoreListingOrg(
        {
          orgName: item.orgName || r.source.orgName,
          city: item.city,
          listingUrl: item.sourceUrl,
          address: item.address,
          aggregatorHost: hostOf(r.source.url),
          quote: item.name,
          pageText: `${item.name} ${item.description}`,
        },
        { now, cacheDir: join(HERE, 'cache'), geocode, usage: orgUsage, log, directories },
      );
      if (scored.deferred || scored.outcome === 'pending') next.push({ ...item, _pending: true });
      else if (scored.outcome === 'trust') next.push({ ...item, _newOrgTrust: !scored.cached });
      else {
        const reason = `org verification score ${scored.score ?? 0} below 40`;
        const row = { sourceId: r.source.id, title: item.name, reason };
        r.rejected.push(row);
        rejected.push(row);
      }
    }
    r.valid = next;
  }
  if (orgUsage.webSearches || orgUsage.estimatedCostUsd) {
    log(`Aggregator org verification est. $${orgUsage.estimatedCostUsd.toFixed(4)} (${orgUsage.webSearches} searches)`);
  }

  const limited = applyPublishLimits(results, nyDateString(now));
  for (const r of results) {
    const via = verifiedViaLine(r.source.verification?.checks);
    const next = (limited.validBySource.get(r.source.id) || []).map((item) => (via ? { ...item, verifiedVia: via } : item));
    r.valid = next;
    r.published = next.length;
  }
  rejected.push(...limited.dropped);
  for (const drop of limited.dropped) {
    const hit = results.find((r) => r.source.id === drop.sourceId);
    if (hit) hit.rejected.push(drop);
  }
  if (limited.publishedFromNewTrust) log(`Published ${limited.publishedFromNewTrust} item(s) from sources auto-trusted today (cap ${AUTO_TRUST_RAMP})`);

  const failedAll = results.every((r) => !r.ok);
  const merged = mergeRun({ live: liveBefore, pending: pendingBefore, results, sources: allSources, now });
  const liveDiff = diff(liveBefore, merged.live);
  const pendingDiff = diff(pendingBefore, merged.pending);
  const liveNeedsWrite = liveDiff.changed || liveDoc.opportunities.some((i) => !i.source);

  const rawTrusted = trustedRawCount(results);
  const prior = readJson(paths.report, {});
  const baseline = prior.lastSuccessfulRawTrusted ?? prior.rawTrusted;
  const collapsed = !args.only && rawTrustedCollapsed(baseline, rawTrusted);
  const abortNote = collapsed
    ? `### Volunteer update aborted\n\nTrusted sources returned ${rawTrusted} raw listings, down from ${baseline} on the last successful run (a drop of more than 70%). data/volunteer-opportunities.json was not updated.\n`
    : '';

  log('\n=== Summary ===');
  log(`Sources: ${results.filter((r) => r.ok).length} ok, ${results.filter((r) => !r.ok).length} failed, ${results.filter((r) => r.stale).length} stale (of ${results.length})`);
  log(`Trusted raw listings: ${rawTrusted}${typeof baseline === 'number' ? ` (last successful run ${baseline})` : ''}`);
  if (collapsed) log(`\n${abortNote}`);
  log(`Live file:    ${liveBefore.length} -> ${merged.live.length} (+${liveDiff.added.length} added, ${liveDiff.updated.length} updated, -${liveDiff.removed.length} removed)`);
  log(`Pending file: ${pendingBefore.length} -> ${merged.pending.length} (+${pendingDiff.added.length} added, ${pendingDiff.updated.length} updated, -${pendingDiff.removed.length} removed)`);
  const orgCount = new Set([
    ...results.flatMap((r) => (r.valid || []).map((item) => item.orgName || r.source.orgName)),
    ...merged.live.filter((item) => item.source === 'manual').map(() => 'Provide team'),
  ]).size;
  const cityCount = new Set(merged.live.map((item) => item.city).filter(Boolean)).size;
  for (const r of results) {
    const top = topReasons(r.rejected, 3).map(([name, n]) => `${name} (${n})`).join(', ');
    log(`${r.source.id}: raw ${r.rawCount || 0}, valid ${r.validated ?? r.valid.length}, published ${r.published ?? r.valid.length}${top ? `, top: ${top}` : ''}`);
    const reasons = r.rejected || [];
    if (!r.source.defaultAddress && reasons.length && reasons.every((row) => rejectionBucket(row.reason) === 'no address')) {
      log(`  ${r.source.id}: the page lists shifts and no street address, so each raw item was rejected for no address.`);
    }
    if (/volunteermatters\.org/.test(r.source.url || '')) {
      log(`  ${r.source.id}: VolunteerMatters shifts.json has times and branch names and no street address.`);
    }
  }
  log(`Distinct orgs ${orgCount}, distinct cities ${cityCount}, live ${merged.live.length}`);
  for (const [reason, n] of countBy(rejected, (r) => r.reason.replace(/: .*$/, '').replace(/ \(.*$/, ''))) {
    log(`  ${String(n).padStart(4)}  ${reason}`);
  }
  if (liveDiff.removed.length) log(`\nLive removals:\n${liveDiff.removed.map((id) => `  - ${id}`).join('\n')}`);
  if (liveDiff.added.length) log(`\nLive additions:\n${liveDiff.added.map((id) => `  + ${id}`).join('\n')}`);
  if (pendingDiff.added.length) log(`\nPending additions:\n${pendingDiff.added.map((id) => `  + ${id}`).join('\n')}`);
  if (pendingDiff.removed.length) log(`\nPending removals:\n${pendingDiff.removed.map((id) => `  - ${id}`).join('\n')}`);

  const summary = summaryMarkdown({ now, results, liveDiff, pendingDiff, live: merged.live, pending: merged.pending, rejected, dryRun: args.dryRun, abortNote, orgCount, cityCount });
  if (process.env.GITHUB_STEP_SUMMARY && !deps.paths) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);

  const report = {
    ranAt: now.toISOString(),
    rawTrusted,
    lastSuccessfulRawTrusted: collapsed ? baseline : rawTrusted,
    aborted: collapsed ? abortNote.replace(/\n/g, ' ').trim() : null,
    sources: results.map((r) => ({
      sourceId: r.source.id,
      ok: r.ok,
      stale: !!r.stale,
      error: r.error || null,
      raw: r.rawCount || 0,
      valid: r.validated ?? r.valid.length,
      published: r.published ?? r.valid.length,
      rejections: histogram(r.rejected),
    })),
    rejected,
  };

  if (args.dryRun) {
    const sampleId = liveDiff.added[0] || pendingDiff.added[0];
    const sample = [...merged.live, ...merged.pending].find((i) => i.id === sampleId);
    if (sample) log(`\nSample new item:\n${JSON.stringify(sample, null, 2)}`);
    log('\nDry run: no files written.');
    return collapsed || failedAll ? 1 : 0;
  }

  writeJson(paths.report, report);

  if (collapsed) {
    console.error('\nTrusted raw listings dropped more than 70%. data/volunteer-opportunities.json was not updated.');
    return 1;
  }

  if (failedAll) {
    console.error('\nEvery source failed; data files left untouched.');
    return 1;
  }

  const today = nyDateString(now);
  const liveOut = { updated: today, note: liveDoc.note || '', opportunities: merged.live };
  const pendingOut = { updated: today, note: pendingDoc.note || PENDING_NOTE, opportunities: merged.pending };
  PublishedFile.parse(liveOut);
  PublishedFile.parse(pendingOut);

  const pendingNeedsWrite = pendingDiff.changed || !existsSync(paths.pending);
  if (liveNeedsWrite) writeJson(paths.live, liveOut);
  if (pendingNeedsWrite) writeJson(paths.pending, pendingOut);
  log(`\nWrote: ${[liveNeedsWrite && 'live', pendingNeedsWrite && 'pending', 'report'].filter(Boolean).join(', ')}`);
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
