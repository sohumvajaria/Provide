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
import * as htmlLlm from './adapters/html-llm.mjs';
import * as icalAdapter from './adapters/ical.mjs';
import * as jsonld from './adapters/jsonld.mjs';
import { TYPES, createGeocoder, createHttp, nyDateString } from './lib.mjs';
import { diff, mergeRun, sortItems, withProvenance } from './merge.mjs';
import { toItem } from './normalize.mjs';
import { createRenderer } from './render.mjs';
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
const MAX_PER_SOURCE = 10;

export const ADAPTERS = { cervis, ical: icalAdapter, jsonld, 'html-llm': htmlLlm };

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
    return parsed.data;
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

async function processSource(source, ctx) {
  const { http, geocode, linkWorks, now, sources, existingElsewhere, log, render } = ctx;
  const rejected = [];
  const reject = (title, reason) => rejected.push({ sourceId: source.id, title, reason });

  const raws = await ADAPTERS[source.adapter].extract(source, {
    http,
    now,
    render,
    log,
    onDropped: (d) => reject(d.title, d.reason),
  });
  log(`  ${raws.length} raw listing(s) extracted`);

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
  return { valid: kept, rejected };
}

function summaryMarkdown({ now, results, liveDiff, pendingDiff, live, pending, rejected, dryRun }) {
  const lines = [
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
    '| Source | Trusted | Status | Valid |',
    '|---|---|---|---|',
    ...results.map(
      (r) => `| ${r.source.id} | ${r.source.trusted ? 'yes' : 'no'} | ${r.ok ? 'ok' : `failed: ${r.error}`} | ${r.valid.length} |`
    ),
  ];
  return `${lines.join('\n')}\n`;
}

function countBy(list, keyFn) {
  const m = new Map();
  for (const x of list) m.set(keyFn(x), (m.get(keyFn(x)) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const now = args.now;
  const log = (...m) => console.log(...m);

  let sources = loadSources();
  const allSources = sources;
  if (args.only) sources = sources.filter((s) => s.id === args.only);
  if (!sources.length) throw new Error('no sources to run');

  const liveDoc = readJson(PATHS.live, { updated: '', note: '', opportunities: [] });
  const pendingDoc = readJson(PATHS.pending, { updated: '', note: PENDING_NOTE, opportunities: [] });
  const liveBefore = liveDoc.opportunities.map(withProvenance);
  const pendingBefore = pendingDoc.opportunities.map(withProvenance);

  const http = createHttp({ log });
  const geocode = createGeocoder(http, log);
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
        results.push({ source, ok: true, valid: out.valid });
        rejected.push(...out.rejected);
        log(`  ${out.valid.length} valid -> ${source.trusted ? 'live' : 'pending'}; ${out.rejected.length} rejected`);
      } catch (err) {
        results.push({ source, ok: false, valid: [], error: err.message });
        log(`  FAILED: ${err.message}`);
      }
    }
  } finally {
    await renderer.close();
  }

  const failedAll = results.every((r) => !r.ok);
  const merged = mergeRun({ live: liveBefore, pending: pendingBefore, results, sources: allSources, now });
  const liveDiff = diff(liveBefore, merged.live);
  const pendingDiff = diff(pendingBefore, merged.pending);
  const liveNeedsWrite = liveDiff.changed || liveDoc.opportunities.some((i) => !i.source);

  log('\n=== Summary ===');
  log(`Sources: ${results.filter((r) => r.ok).length} ok, ${results.filter((r) => !r.ok).length} failed (of ${results.length})`);
  log(`Live file:    ${liveBefore.length} -> ${merged.live.length} (+${liveDiff.added.length} added, ${liveDiff.updated.length} updated, -${liveDiff.removed.length} removed)`);
  log(`Pending file: ${pendingBefore.length} -> ${merged.pending.length} (+${pendingDiff.added.length} added, ${pendingDiff.updated.length} updated, -${pendingDiff.removed.length} removed)`);
  log(`Rejected: ${rejected.length}`);
  for (const [reason, n] of countBy(rejected, (r) => r.reason.replace(/: .*$/, '').replace(/ \(.*$/, ''))) {
    log(`  ${String(n).padStart(4)}  ${reason}`);
  }
  if (liveDiff.removed.length) log(`\nLive removals:\n${liveDiff.removed.map((id) => `  - ${id}`).join('\n')}`);
  if (liveDiff.added.length) log(`\nLive additions:\n${liveDiff.added.map((id) => `  + ${id}`).join('\n')}`);
  if (pendingDiff.added.length) log(`\nPending additions:\n${pendingDiff.added.map((id) => `  + ${id}`).join('\n')}`);
  if (pendingDiff.removed.length) log(`\nPending removals:\n${pendingDiff.removed.map((id) => `  - ${id}`).join('\n')}`);

  const summary = summaryMarkdown({ now, results, liveDiff, pendingDiff, live: merged.live, pending: merged.pending, rejected, dryRun: args.dryRun });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);

  if (args.dryRun) {
    const sampleId = liveDiff.added[0] || pendingDiff.added[0];
    const sample = [...merged.live, ...merged.pending].find((i) => i.id === sampleId);
    if (sample) log(`\nSample new item:\n${JSON.stringify(sample, null, 2)}`);
    log('\nDry run: no files written.');
    return failedAll ? 1 : 0;
  }

  writeJson(PATHS.report, {
    ranAt: now.toISOString(),
    sources: results.map((r) => ({ sourceId: r.source.id, ok: r.ok, error: r.error || null, valid: r.valid.length })),
    rejected,
  });

  if (failedAll) {
    console.error('\nEvery source failed; data files left untouched.');
    return 1;
  }

  const today = nyDateString(now);
  const liveOut = { updated: today, note: liveDoc.note || '', opportunities: merged.live };
  const pendingOut = { updated: today, note: pendingDoc.note || PENDING_NOTE, opportunities: merged.pending };
  PublishedFile.parse(liveOut);
  PublishedFile.parse(pendingOut);

  const pendingNeedsWrite = pendingDiff.changed || !existsSync(PATHS.pending);
  if (liveNeedsWrite) writeJson(PATHS.live, liveOut);
  if (pendingNeedsWrite) writeJson(PATHS.pending, pendingOut);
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
