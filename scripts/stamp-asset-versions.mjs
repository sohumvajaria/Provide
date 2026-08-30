#!/usr/bin/env node
/**
 * Stamp every local CSS and JS reference in the HTML with a hash of that
 * file's contents.
 *
 * Cloudflare caches style.css for 7 days and the scripts for 4 hours. A
 * deploy therefore ships new HTML while the edge keeps serving old assets,
 * and the site half-works in ways that look like bugs: the Health
 * Vulnerability toggle rendered from fresh HTML but did nothing, because
 * app.js was still the previous build.
 *
 * Hashing the URL means it changes exactly when the bytes change, so a new
 * deploy can never be masked by an old cache entry. A date-based version is
 * not enough; two changes on one day reuse the same query string.
 *
 * Vendored third-party files (vendor/) are left alone: they are pinned and
 * do not change between deploys.
 *
 * Run after editing any CSS or JS, before committing.
 *
 * Usage: node scripts/stamp-asset-versions.mjs
 *    or: npm run stamp-assets
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Matches href="foo.css" / src="foo.js", with or without an existing ?v=. */
const ASSET_RE =
  /(href|src)="([A-Za-z0-9._/-]+\.(?:css|js))(\?v=[A-Za-z0-9]*)?"/g;

/** @type {Map<string, string>} */
const hashes = new Map();

/**
 * @param {string} rel
 * @returns {string | null} short content hash, or null if the file is absent
 */
function hashFor(rel) {
  if (hashes.has(rel)) return hashes.get(rel);
  const path = join(ROOT, rel);
  if (!existsSync(path)) {
    hashes.set(rel, null);
    return null;
  }
  const h = createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 10);
  hashes.set(rel, h);
  return h;
}

let changedFiles = 0;
let stamped = 0;
/** @type {Set<string>} */
const skipped = new Set();

for (const file of readdirSync(ROOT).filter((f) => f.endsWith('.html'))) {
  const path = join(ROOT, file);
  const before = readFileSync(path, 'utf8');

  const after = before.replace(ASSET_RE, (match, attr, rel) => {
    // Vendored dependencies are pinned; leave their URLs untouched.
    if (rel.startsWith('vendor/')) return match;
    const h = hashFor(rel);
    if (!h) {
      skipped.add(rel);
      return match;
    }
    stamped += 1;
    return `${attr}="${rel}?v=${h}"`;
  });

  if (after !== before) {
    writeFileSync(path, after);
    changedFiles += 1;
  }
}

console.log(`Stamped ${stamped} references across ${changedFiles} changed pages.`);
for (const [rel, h] of [...hashes].filter(([, h]) => h).sort()) {
  console.log(`  ${rel.padEnd(24)} ${h}`);
}
if (skipped.size) {
  console.log(`\nReferenced but not found on disk (left as-is):`);
  for (const rel of skipped) console.log(`  ${rel}`);
}
