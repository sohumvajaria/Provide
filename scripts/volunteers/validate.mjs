/**
 * Pure validation rules. Each check returns null when it passes, or a short
 * human-readable reason when it fails. Network results (geocode, link check)
 * are passed in so everything here is unit-testable offline.
 */
import { z } from 'zod';
import { DAY_TYPES, TIMES_OF_DAY, TYPES, cleanText, hostOf, parseDateTime, slugify } from './lib.mjs';
import { STATE, STATE_NAME } from './region.mjs';

export const WINDOW_DAYS = 60;
export const MAX_HOURS = 12;
export const MIN_LLM_RELEVANCE = 0.8;
const DUP_WINDOW_MS = 30 * 60000;

const MISSION_RE =
  /\b(food|foods|meal|meals|pantry|pantries|hunger|nutrition|grocer\w*|produce|farm|garden|harvest|kitchen|water|well|health|clinic|medical|screening|wellness|blood|hospital)\b/i;

const RED_FLAGS = [
  [
    'asks for payment or fees',
    /\b(registration|entry|participation|program|volunteer) fees?\b|\bfees? (apply|required)\b|\bpay(ment)? (is )?required\b|\bpurchase (a |your )?tickets?\b|\btickets? (are )?(on sale|required)\b|\$\s?\d+(\.\d{2})?\s*(per (person|volunteer)|to (participate|register|attend|volunteer))/i,
  ],
  [
    'fundraiser or donation-only event',
    /\b(fundrais\w*|gala|golf (tournament|outing|classic)|silent auction|auction|5k|10k|fun run|hunger walk|crop walk|benefit (concert|dinner)|donation[- ]only|donations only|pledge drive)\b/i,
  ],
  ['requires a membership', /\b(members[- ]only|membership (is )?required|must be a (current |paid )?member)\b/i],
  [
    'restricted to licensed medical professionals',
    /\b(licensed|registered)\s+(rn|nurse|physician|pharmacist|dentist|clinician|provider|medical professional)s?\b[^.]{0,40}\b(only|required)\b|\b(rn|md|lpn|np)s? only\b|\bmust (be|hold) (a )?(licensed|current (nc )?licen[sc]e)/i,
  ],
];

/* ------------------------------------------------------------------ */

export function checkSourceDomain(sourceUrl, sources) {
  const host = hostOf(sourceUrl);
  if (!host) return 'source URL is not a valid URL';
  const allowed = new Set(sources.map((s) => hostOf(s.url)));
  return allowed.has(host) ? null : `source domain ${host} is not in sources.json`;
}

export function checkAddress(item) {
  return cleanText(item.address) ? null : 'no address';
}

export function checkSchedule(item, raw, now) {
  if (raw?.allDay) return 'listing has a date but no shift time';
  const start = parseDateTime(item.scheduleStart);
  const end = parseDateTime(item.scheduleEnd);
  if (!start && !end) return raw?.ongoing && item.timeOfDay === 'flexible' ? null : 'no start time';
  if (!start) return 'no start time';
  if (!end) return 'no end time';
  if (start.getTime() <= now.getTime()) return 'start time is in the past';
  if (start.getTime() > now.getTime() + WINDOW_DAYS * 86400000) return `starts more than ${WINDOW_DAYS} days out`;
  if (end.getTime() <= start.getTime()) return 'end is not after start';
  if (end.getTime() - start.getTime() > MAX_HOURS * 3600000) return `shift longer than ${MAX_HOURS} hours`;
  return null;
}

/** geo is the Census result ({ state, lat, lng, city }) or null for no match. */
export function checkNorthCarolina(geo) {
  if (!geo) return 'address did not geocode (US Census, no match)';
  if (geo.state !== STATE) return `address geocodes outside ${STATE_NAME} (${geo.state || 'unknown state'})`;
  return null;
}

export function checkRelevance(item, raw) {
  if (!TYPES.includes(item.type)) return `unknown type "${item.type}"`;
  if (item.type === 'other') {
    // Judge the listing itself; an org name like "Food Bank" must not carry an unrelated role.
    const text = `${raw?.title ?? item.name} ${item.description}`;
    if (!MISSION_RE.test(text)) return 'type "other" and no clear food, water, or health connection';
  }
  if (raw?.adapter === 'html-llm') {
    if (typeof raw.relevance !== 'number') return 'missing LLM relevance score';
    if (raw.relevance < MIN_LLM_RELEVANCE) return `LLM relevance ${raw.relevance} below ${MIN_LLM_RELEVANCE}`;
  }
  return null;
}

export function checkSignup(item, linkOk) {
  if (linkOk) return null;
  if (item.contactEmail || item.contactPhone) return null;
  return 'no working signup link and no contact email or phone';
}

export function checkRedFlags(item, raw) {
  if (raw?.availability === 'full') return 'no open spots (full, waitlist, or closed)';
  if (typeof raw?.price === 'number' && raw.price > 0) return 'asks for payment or fees';
  const text = `${item.name} ${item.description} ${item.notes}`;
  if (/\b(remote|virtual|online only|work from home)\b/i.test(text)) return 'remote or virtual role';
  if (/\bcourt[- ]ordered\b|\bcommunity service hours only\b/i.test(text)) return 'court-ordered community service only';
  for (const [reason, re] of RED_FLAGS) if (re.test(text)) return reason;
  return null;
}

const OUT_OF_SCOPE = [
  [/\b(tutor(?:ing)?|homework help)\b/i, 'tutoring'],
  [/\b(animal shelter|pet adoption|humane society)\b/i, 'animal shelter'],
  [/\b(theater|theatre|art class|gallery docent|concert choir)\b/i, 'arts'],
  [/\b(administrative assistant|data entry|office admin)\b/i, 'admin-only'],
];

/** Null when a listing is food, water, or health work. Aggregator adapters use this before validation. */
export function missionBlock(text) {
  const blob = cleanText(text);
  if (/\b(remote|virtual|online only|work from home)\b/i.test(blob)) return 'remote or virtual role';
  if (/\bcourt[- ]ordered\b|\bcommunity service hours only\b/i.test(blob)) return 'court-ordered community service only';
  if (MISSION_RE.test(blob)) return null;
  for (const [re, label] of OUT_OF_SCOPE) if (re.test(blob)) return `out of scope (${label})`;
  return 'not food, water, or health';
}

/* ------------------------------------------------------------------ */
/* Duplicates                                                          */
/* ------------------------------------------------------------------ */

const ADDRESS_WORDS = {
  street: 'st',
  road: 'rd',
  avenue: 'ave',
  boulevard: 'blvd',
  drive: 'dr',
  highway: 'hwy',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  suite: 'ste',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northcarolina: 'nc',
};

export function normalizeName(name) {
  return slugify(name);
}

export function normalizeAddress(address) {
  return slugify(address)
    .replace('north-carolina', 'northcarolina')
    .split('-')
    .map((w) => ADDRESS_WORDS[w] || w)
    .filter((w) => !/^\d{5}$/.test(w))
    .join('-');
}

function sameStart(a, b) {
  const x = parseDateTime(a);
  const y = parseDateTime(b);
  if (!x && !y) return true;
  if (!x || !y) return false;
  return Math.abs(x.getTime() - y.getTime()) <= DUP_WINDOW_MS;
}

/** Existing item (other than one with the same id) that this item duplicates, or null. */
export function findDuplicate(item, existing) {
  const name = normalizeName(item.name);
  const addr = normalizeAddress(item.address);
  return (
    existing.find(
      (other) =>
        other.id !== item.id &&
        normalizeName(other.name) === name &&
        normalizeAddress(other.address) === addr &&
        sameStart(other.scheduleStart, item.scheduleStart)
    ) || null
  );
}

export function checkDuplicate(item, existing) {
  const dup = findDuplicate(item, existing);
  if (!dup) return null;
  return dup.source === 'auto' ? `duplicate of ${dup.id}` : `duplicate of manual item ${dup.id}`;
}

/* ------------------------------------------------------------------ */
/* Composite                                                           */
/* ------------------------------------------------------------------ */

/**
 * Run every rule in order; first failure wins.
 * @param {object} item   normalized schema item
 * @param {object} raw    adapter output it came from
 * @param {{ sources: object[], now: Date, geo: object|null, linkOk: boolean, existing: object[] }} ctx
 */
export function validateOpportunity(item, raw, ctx) {
  return (
    checkSourceDomain(item.sourceUrl, ctx.sources) ||
    checkAddress(item) ||
    checkRedFlags(item, raw) ||
    checkSchedule(item, raw, ctx.now) ||
    checkRelevance(item, raw) ||
    checkNorthCarolina(ctx.geo) ||
    checkSignup(item, ctx.linkOk) ||
    checkDuplicate(item, ctx.existing) ||
    null
  );
}

/* ------------------------------------------------------------------ */
/* Output schema (what volunteer-find.js reads)                        */
/* ------------------------------------------------------------------ */

const isoWithOffset = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);

export const PublishedItem = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  type: z.enum(TYPES),
  address: z.string(),
  lat: z.number(),
  lng: z.number(),
  city: z.string(),
  scheduleSummary: z.string().min(1),
  scheduleStart: isoWithOffset.nullable(),
  scheduleEnd: isoWithOffset.nullable(),
  timeOfDay: z.enum(TIMES_OF_DAY),
  dayType: z.enum(DAY_TYPES),
  contactName: z.string(),
  contactEmail: z.string(),
  contactPhone: z.string(),
  website: z.string(),
  notes: z.string(),
  seriesId: z.string().min(1).optional(),
  recurrenceSummary: z.string().min(1).optional(),
  source: z.enum(['manual', 'auto']),
  sourceUrl: z.string(),
  verifiedAt: z.string(),
  verifiedVia: z.string().optional(),
});

export const PublishedFile = z.object({
  updated: z.string(),
  note: z.string(),
  opportunities: z.array(PublishedItem),
});
