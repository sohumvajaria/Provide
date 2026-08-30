#!/usr/bin/env node
/**
 * Stamp every page's stylesheet link with a hash of style.css.
 *
 * Cloudflare serves style.css with max-age=604800 (7 days) while JS gets 4
 * hours, so a deploy can otherwise ship new HTML against a week-old
 * stylesheet and the site renders broken. A date-based version doesn't fix
 * that on its own: two CSS changes on the same day reuse the same query, and
 * the edge keeps serving the first one. Hashing the file means the URL
 * changes exactly when the bytes change, and never otherwise.
 *
 * Run after any style.css edit, before committing.
 *
 * Usage: node scripts/stamp-css-version.mjs
 *    or: npm run stamp-css
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = join(ROOT, 'style.css');

const hash = createHash('sha1')
  .update(readFileSync(CSS))
  .digest('hex')
  .slice(0, 10);

const LINK_RE = /href="style\.css(?:\?v=[A-Za-z0-9]*)?"/g;

let changed = 0;
let alreadyCurrent = 0;

for (const file of readdirSync(ROOT).filter((f) => f.endsWith('.html'))) {
  const path = join(ROOT, file);
  const before = readFileSync(path, 'utf8');
  if (!LINK_RE.test(before)) {
    LINK_RE.lastIndex = 0;
    continue;
  }
  LINK_RE.lastIndex = 0;

  const after = before.replace(LINK_RE, `href="style.css?v=${hash}"`);
  if (after === before) {
    alreadyCurrent += 1;
    continue;
  }
  writeFileSync(path, after);
  changed += 1;
}

console.log(`style.css sha1: ${hash}`);
console.log(`  updated:          ${changed} pages`);
console.log(`  already current:  ${alreadyCurrent} pages`);
