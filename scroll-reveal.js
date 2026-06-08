const REVEAL_THRESHOLD = 0.08;
const REVEAL_ROOT_MARGIN = '0px 0px 8% 0px';
const HERO_REVEAL_STEP_MS = 120;

function revealElement(el) {
  el.classList.add('is-revealed');
}

function revealHowToAboveFold() {
  if (!document.body.classList.contains('page-how-to')) return;

  document.querySelectorAll(
    '.howto-nav[data-reveal], .howto-hero [data-reveal], .food-divider[data-reveal]'
  ).forEach(revealElement);
}

function revealHeroSequence() {
  const heroReveals = [...document.querySelectorAll('#hero [data-reveal]')].sort((a, b) => {
    const delayA = Number(a.getAttribute('data-reveal-delay') || 0);
    const delayB = Number(b.getAttribute('data-reveal-delay') || 0);
    return delayA - delayB;
  });

  requestAnimationFrame(() => {
    heroReveals.forEach((el) => {
      const step = Number(el.getAttribute('data-reveal-delay') || 0);
      window.setTimeout(() => revealElement(el), step * HERO_REVEAL_STEP_MS);
    });
  });
}

function initScrollReveal() {
  const revealEls = document.querySelectorAll('[data-reveal], [data-reveal-group]');
  if (!revealEls.length) return;

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) {
    revealEls.forEach(revealElement);
    return;
  }

  revealHeroSequence();
  revealHowToAboveFold();

  if (typeof IntersectionObserver === 'undefined') {
    revealEls.forEach(revealElement);
    return;
  }

  const pending = new Set();
  let frameId = 0;

  function flushReveals() {
    frameId = 0;
    pending.forEach((el) => {
      revealElement(el);
      observer.unobserve(el);
    });
    pending.clear();
  }

  function queueReveal(el) {
    pending.add(el);
    if (frameId) return;
    frameId = window.requestAnimationFrame(flushReveals);
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (!entry.isIntersecting) continue;
        queueReveal(entry.target);
      }
    },
    { threshold: REVEAL_THRESHOLD, rootMargin: REVEAL_ROOT_MARGIN }
  );

  revealEls.forEach((el) => {
    if (el.classList.contains('is-revealed')) return;
    if (el.closest('#hero')) return;
    observer.observe(el);
  });
}

initScrollReveal();
