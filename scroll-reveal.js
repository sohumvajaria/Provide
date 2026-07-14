function revealElement(el) {
  el.classList.add('is-revealed');
}

function initScrollReveal() {
  document
    .querySelectorAll('[data-reveal], [data-reveal-group]')
    .forEach(revealElement);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initScrollReveal, { once: true });
} else {
  initScrollReveal();
}
