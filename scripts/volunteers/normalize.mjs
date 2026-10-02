/**
 * Turn adapter output (RawOpportunity) into the exact item shape
 * volunteer-find.js reads, plus source / sourceUrl / verifiedAt.
 *
 * @typedef {object} RawOpportunity
 * @property {'ical'|'jsonld'|'html-llm'|'cervis'} adapter
 * @property {string} title
 * @property {string} description
 * @property {string|null} start   ISO 8601 with offset, null when unknown or ongoing
 * @property {string|null} end
 * @property {boolean} [allDay]    dated but no shift time given
 * @property {boolean} [ongoing]   role with no fixed shift time
 * @property {string} address
 * @property {string} locationName
 * @property {string} contactName
 * @property {string} contactEmail
 * @property {string} contactPhone
 * @property {string} signupUrl
 * @property {string} sourceUrl
 * @property {'open'|'full'|'unknown'} availability
 * @property {string} typeHint
 * @property {number|null} relevance  html-llm only
 * @property {number|null} price
 * @property {string} notes
 */
import {
  EXTRA_KEYS,
  SCHEMA_KEYS,
  TYPES,
  cleanText,
  deriveDayType,
  deriveTimeOfDay,
  formatScheduleSummary,
  makeId,
  parseDateTime,
  toNyIso,
} from './lib.mjs';

const TYPE_RULES = [
  ['food-drive', /\bfood drive/],
  ['well-testing', /\bwell (water )?test/],
  ['water-distribution', /\bwater (distribution|giveaway|pick-?up)|\bbottled water/],
  ['health-screening', /\bscreening|\bblood pressure|\bhealth fair/],
  ['clinic-support', /\bclinic|\bmedical|\bdental|\bpharmacy/],
  ['meal-service', /\bkitchen|\bmeals?\b|\bculinary|\bcook|\bsoup/],
  ['delivery', /\bdeliver|\bdriver|\bmeals on wheels/],
  ['pantry', /\bpantry|\bmarket\b|\bclient (choice|services)|\bdistribution/],
  ['packing', /\bpack|\bsort|\bwarehouse|\binspect|\bbox(es)?\b|\bbackpack/],
  ['outreach', /\boutreach|\badvocacy|\bcanvass|\btabling/],
];

export function inferType(raw, source) {
  const hint = String(raw.typeHint || '').toLowerCase();
  if (TYPES.includes(hint) && hint !== 'other') return hint;
  const title = `${raw.title} ${hint}`.toLowerCase();
  for (const [type, re] of TYPE_RULES) if (re.test(title)) return type;
  if (source.defaultType && TYPES.includes(source.defaultType)) return source.defaultType;
  const desc = String(raw.description || '').toLowerCase();
  for (const [type, re] of TYPE_RULES) if (re.test(desc)) return type;
  return 'other';
}

/**
 * Keep only the street address part of a location string, e.g. the Events
 * Calendar format "Venue, 285 Livingston St., Asheville, NC, 28801, United States".
 */
export function cleanAddress(value) {
  let s = cleanText(value).replace(/\\,/g, ',');
  s = s.replace(/,?\s*(United States( of America)?|USA)\s*$/i, '');
  const parts = s.split(/\s*,\s*/);
  const firstStreet = parts.findIndex((p) => /^\d+[A-Za-z]?\s+\S/.test(p));
  if (firstStreet > 0) s = parts.slice(firstStreet).join(', ');
  return s
    .replace(/,?\s*\b(NC|North Carolina)\b,?\s*(\d{5}(?:-\d{4})?)?\s*$/i, (_, st, zip) => `, NC${zip ? ` ${zip}` : ''}`)
    .replace(/^, /, '');
}

export function displayName(source, title) {
  const org = cleanText(source.orgName);
  if (title.toLowerCase().includes(org.toLowerCase())) return title;
  return `${org}: ${title}`;
}

/** Order keys exactly as the schema, then source / sourceUrl / verifiedAt. */
export function orderKeys(item) {
  const out = {};
  for (const k of [...SCHEMA_KEYS, ...EXTRA_KEYS]) if (k in item) out[k] = item[k];
  for (const k of Object.keys(item)) if (!(k in out)) out[k] = item[k];
  return out;
}

/**
 * @param {RawOpportunity} raw
 * @param {object} source  entry from sources.json
 * @param {{lat:number,lng:number,city:string}|null} geo
 * @param {Date} now
 */
export function toItem(raw, source, geo, now) {
  const start = raw.start ? parseDateTime(raw.start) : null;
  const end = raw.end ? parseDateTime(raw.end) : null;
  const title = cleanText(raw.title);
  const named = raw.orgName ? { ...source, orgName: raw.orgName } : source;
  const address = cleanAddress(raw.address) || cleanText(source.defaultAddress || '');
  const city = geo?.city || '';
  const website = /^https?:\/\//i.test(raw.signupUrl || '') ? raw.signupUrl : source.url;

  return orderKeys({
    id: makeId(cleanText(named.orgName), title, city, start),
    name: displayName(named, title),
    description: cleanText(raw.description),
    type: inferType(raw, source),
    address,
    lat: geo ? geo.lat : null,
    lng: geo ? geo.lng : null,
    city,
    scheduleSummary: start ? formatScheduleSummary(start, end) : 'Ongoing · flexible schedule',
    scheduleStart: start ? toNyIso(start) : null,
    scheduleEnd: end ? toNyIso(end) : null,
    timeOfDay: deriveTimeOfDay(start),
    dayType: deriveDayType(start, end),
    contactName: cleanText(raw.contactName),
    contactEmail: cleanText(raw.contactEmail) || cleanText(source.defaultContactEmail || ''),
    contactPhone: cleanText(raw.contactPhone),
    website,
    notes: cleanText(raw.notes),
    ...(raw.orgName ? { orgName: raw.orgName } : {}),
    source: 'auto',
    sourceUrl: raw.sourceUrl || source.url,
    verifiedAt: now.toISOString(),
  });
}
