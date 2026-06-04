(function initBackToTop() {
  const SCROLL_THRESHOLD = 300;

  function getScrollTop() {
    return (
      window.scrollY ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0
    );
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const scrollables = document.querySelectorAll(
      '#results-list, .mobile-drawer-panel.is-open'
    );
    scrollables.forEach((el) => {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function init() {
    const btn = document.getElementById('back-to-top');
    if (!btn) return;

    const updateVisibility = () => {
      const scrollTop = getScrollTop();
      const resultsList = document.getElementById('results-list');
      const resultsScroll = resultsList ? resultsList.scrollTop : 0;
      const isVisible = scrollTop > SCROLL_THRESHOLD || resultsScroll > SCROLL_THRESHOLD;
      btn.classList.toggle('is-visible', isVisible);
      btn.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
    };

    btn.addEventListener('click', scrollToTop);
    window.addEventListener('scroll', updateVisibility, { passive: true });

    const resultsList = document.getElementById('results-list');
    if (resultsList) {
      resultsList.addEventListener('scroll', updateVisibility, { passive: true });
    }

    updateVisibility();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
