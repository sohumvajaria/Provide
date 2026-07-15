(function initBackToTop() {
  const SCROLL_THRESHOLD = 300;

  function isMobileExplorer() {
    return document.body.classList.contains('page-explorer')
      && window.matchMedia('(max-width: 640px)').matches;
  }

  function getScrollTop() {
    return (
      window.scrollY ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0
    );
  }

  function scrollToTop() {
    if (window.ProvideLenis?.instance) {
      window.ProvideLenis.instance.scrollTo(0);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    const resultsList = document.getElementById('results-list');
    if (resultsList) {
      resultsList.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function init() {
    const btn = document.getElementById('back-to-top');
    if (!btn) return;

    const updateVisibility = () => {
      const resultsList = document.getElementById('results-list');
      const resultsScroll = resultsList ? resultsList.scrollTop : 0;
      const mobileResultsOpen = isMobileExplorer()
        && document.body.classList.contains('mobile-has-results')
        && !document.body.classList.contains('mobile-results-collapsed');
      const scrollTop = getScrollTop();
      const isVisible = mobileResultsOpen
        ? resultsScroll > SCROLL_THRESHOLD
        : scrollTop > SCROLL_THRESHOLD || resultsScroll > SCROLL_THRESHOLD;

      btn.classList.toggle('is-visible', isVisible);
      btn.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
    };

    btn.addEventListener('click', scrollToTop);
    window.addEventListener('scroll', updateVisibility, { passive: true });
    document.addEventListener('provide:mobile-results-changed', updateVisibility);

    if (window.ProvideLenis?.onScroll) {
      window.ProvideLenis.onScroll(updateVisibility);
    } else {
      window.addEventListener(
        'provide:lenis-ready',
        () => {
          window.ProvideLenis?.onScroll?.(updateVisibility);
        },
        { once: true }
      );
    }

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
