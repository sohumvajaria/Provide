/**
 * English / Español for Provide pages.
 * Choice is stored in localStorage key provide-lang.
 */
(function initProvideI18n() {
  const KEY = 'provide-lang';
  const originals = new WeakMap();
  let lang = 'en';
  let dict = {};
  let english = {};

  function readLang() {
    try {
      return localStorage.getItem(KEY) === 'es' ? 'es' : 'en';
    } catch {
      return 'en';
    }
  }

  function writeLang(next) {
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage can be blocked */
    }
  }

  function t(key, fallback) {
    const table = lang === 'es' ? dict : english;
    const value = table[key];
    if (typeof value === 'string') return value;
    if (typeof fallback === 'string') return fallback;
    return english[key] || key;
  }

  function applyAttrs() {
    document.documentElement.lang = lang === 'es' ? 'es' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (!originals.has(el)) originals.set(el, el.textContent);
      el.textContent = t(key, originals.get(el));
    });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      if (!originals.has(el)) originals.set(el, el.innerHTML);
      el.innerHTML = t(key, originals.get(el));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (!el.dataset.i18nPlaceholderEn) el.dataset.i18nPlaceholderEn = el.getAttribute('placeholder') || '';
      el.setAttribute('placeholder', t(key, el.dataset.i18nPlaceholderEn));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (!el.dataset.i18nAriaEn) el.dataset.i18nAriaEn = el.getAttribute('aria-label') || '';
      el.setAttribute('aria-label', t(key, el.dataset.i18nAriaEn));
    });
    const titleKey = document.documentElement.getAttribute('data-i18n-title');
    if (titleKey) {
      if (!document.documentElement.dataset.i18nTitleEn) document.documentElement.dataset.i18nTitleEn = document.title;
      document.title = t(titleKey, document.documentElement.dataset.i18nTitleEn);
    }
  }

  function applyPhrases() {
    const phrases = lang === 'es' ? dict.phrases || {} : null;
    if (!document.body) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node = walker.nextNode();
    while (node) {
      nodes.push(node);
      node = walker.nextNode();
    }
    for (const textNode of nodes) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest('.result-card, .leaflet-popup, #detail-name, #detail-address, script, style')) continue;
      if (!originals.has(textNode)) originals.set(textNode, textNode.nodeValue);
      const original = originals.get(textNode);
      const trimmed = original.trim();
      if (!trimmed) continue;
      const translated = phrases && phrases[trimmed];
      if (!translated && lang === 'es') continue;
      const next = lang === 'es' ? translated : trimmed;
      textNode.nodeValue = original.replace(trimmed, next);
    }
  }

  function paintToggle(btn) {
    const es = lang === 'es';
    btn.textContent = es ? 'English' : 'Español';
    btn.setAttribute('aria-pressed', es ? 'true' : 'false');
    btn.setAttribute('aria-label', es ? 'Switch to English' : 'Cambiar a español');
  }

  function makeToggle() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-link lang-toggle';
    btn.setAttribute('data-lang-toggle', '');
    paintToggle(btn);
    btn.addEventListener('click', () => setLang(lang === 'es' ? 'en' : 'es'));
    return btn;
  }

  function mountToggles() {
    const nav = document.querySelector('.nav-actions');
    if (nav && !nav.querySelector('[data-help-211]')) {
      const help = document.createElement('a');
      help.className = 'nav-btn help-211';
      help.href = 'tel:211';
      help.setAttribute('data-help-211', '');
      help.setAttribute('data-i18n', 'help.211');
      help.textContent = t('help.211', 'Get help: call 2-1-1 (free, 24/7)');
      nav.appendChild(help);
    }
    document.querySelectorAll('[data-lang-toggle]').forEach(paintToggle);
    if (document.querySelector('[data-lang-toggle]')) return;
    const nav = document.querySelector('.nav-actions');
    if (nav) {
      const explorer = nav.querySelector('.nav-btn');
      const btn = makeToggle();
      if (explorer) nav.insertBefore(btn, explorer);
      else nav.appendChild(btn);
    }
    const side = document.querySelector('.sidebar-nav-links');
    if (side) side.appendChild(makeToggle());
  }

  function apply() {
    applyAttrs();
    applyPhrases();
    mountToggles();
    document.dispatchEvent(new CustomEvent('provide-lang', { detail: { lang } }));
  }

  function setLang(next) {
    lang = next === 'es' ? 'es' : 'en';
    writeLang(lang);
    apply();
  }

  async function load() {
    lang = readLang();
    try {
      const [enRes, esRes] = await Promise.all([fetch('i18n/en.json'), fetch('i18n/es.json')]);
      if (enRes.ok) english = await enRes.json();
      if (esRes.ok) dict = await esRes.json();
    } catch {
      english = {};
      dict = {};
    }
    apply();
  }

  window.ProvideI18n = { t, setLang, getLang: () => lang, apply };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();
