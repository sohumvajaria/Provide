/**
 * TEFAP (The Emergency Food Assistance Program) designation helpers.
 * Metrolina and others embed "(TEFAP Provider)" in display names.
 */

/**
 * @param {string | null | undefined} name
 * @returns {{ name: string | null, tefap: boolean }}
 */
export function extractTefap(name) {
  if (typeof name !== 'string' || !name.trim()) {
    return { name: null, tefap: false };
  }

  const tefap = /\bTEFAP\b/i.test(name);
  let cleaned = name
    .replace(/\(\s*TEFAP(?:\s*&\s*CSFP)?\s*Provider\s*\)/gi, ' ')
    .replace(/\bTEFAP(?:\s*&\s*CSFP)?\s*Provider\s*\)?/gi, ' ')
    .replace(/\(\s*CSFP\s*Provider\s*\)/gi, ' ')
    .replace(/\bCSFP\s*Provider\s*\)?/gi, ' ')
    .replace(/\bTEFAP\b/gi, ' ')
    .replace(/\(\s*&\s*\)/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s*([,/])\s*/g, '$1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[,\s/]+$/g, '')
    .replace(/^[,\s/]+/g, '')
    .trim();

  return { name: cleaned || null, tefap };
}
