(function initExplorerMobile() {
  const MOBILE_MQ = window.matchMedia('(max-width: 640px)');
  const ONBOARDING_KEY = 'provide-explorer-onboarding-v1';

  function isMobile() {
    return MOBILE_MQ.matches;
  }

  function setBodyClass(className, on) {
    document.body.classList.toggle(className, on);
  }

  function getBackdrop() {
    return document.getElementById('mobile-drawer-backdrop');
  }

  function updateExpandButton() {
    const isExpanded = document.body.classList.contains('results-expanded');
    document.querySelectorAll('.results-expand-btn').forEach((btn) => {
      btn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      btn.setAttribute('aria-label', isExpanded ? 'Minimize results' : 'Expand results');
    });
  }

  function updateFiltersButtons() {
    const isOpen = document.body.classList.contains('mobile-filters-open');
    document.querySelectorAll('[data-mobile-filters-open]').forEach((btn) => {
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  function updateBackdrop() {
    const backdrop = getBackdrop();
    if (!backdrop) return;
    const open = document.body.classList.contains('mobile-filters-open');
    backdrop.classList.toggle('hidden', !open);
    backdrop.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  function collapseResults() {
    setBodyClass('results-expanded', false);
    const panel = document.getElementById('results-drawer-panel');
    panel?.classList.remove('is-expanded');
    if (isMobile()) {
      panel?.classList.remove('is-open');
    }
    updateExpandButton();
  }

  function closeDrawers() {
    setBodyClass('mobile-filters-open', false);
    collapseResults();
    document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
    document.getElementById('results-drawer-panel')?.classList.remove('is-open');
    updateBackdrop();
    updateFiltersButtons();
  }

  function openFiltersDrawer() {
    if (!isMobile()) return;
    collapseResults();
    document.getElementById('results-drawer-panel')?.classList.remove('is-open');
    setBodyClass('mobile-filters-open', true);
    document.getElementById('filters-drawer-panel')?.classList.add('is-open');
    updateBackdrop();
    updateFiltersButtons();
  }

  function expandResults() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    setBodyClass('mobile-filters-open', false);
    document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
    setBodyClass('results-expanded', true);
    const panel = document.getElementById('results-drawer-panel');
    panel?.classList.add('is-expanded');
    if (isMobile()) {
      panel?.classList.add('is-open');
    }
    updateExpandButton();
    updateBackdrop();
  }

  function openResultsDrawer() {
    expandResults();
  }

  function toggleResultsExpanded() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    if (document.body.classList.contains('results-expanded')) {
      collapseResults();
      return;
    }
    expandResults();
  }

  function setShowResultsVisible(visible) {
    const hasResults = Boolean(visible);
    document.body.classList.toggle('mobile-has-results', hasResults);

    if (!hasResults) {
      collapseResults();
    }

    const btn = document.getElementById('mobile-show-results-btn');
    if (btn) {
      btn.classList.toggle('hidden', !hasResults);
    }

    updateExpandButton();
  }

  function bindResultsExpand() {
    document.querySelectorAll('.results-expand-btn').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleResultsExpanded();
      });
    });
  }

  function bindDrawerControls() {
    const resultsBtn = document.getElementById('mobile-show-results-btn');
    const backdrop = getBackdrop();

    document.querySelectorAll('[data-mobile-filters-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (document.body.classList.contains('mobile-filters-open')) {
          closeDrawers();
        } else {
          openFiltersDrawer();
        }
      });
    });

    if (resultsBtn) {
      resultsBtn.addEventListener('click', expandResults);
    }

    if (backdrop) {
      backdrop.addEventListener('click', closeDrawers);
    }

    document.querySelectorAll('[data-close-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (document.body.classList.contains('results-expanded')) {
          collapseResults();
          return;
        }
        closeDrawers();
      });
    });
  }

  function bindDetailPanelSheet() {
    const panel = document.getElementById('detail-panel');
    if (!panel) return;

    const observer = new MutationObserver(() => {
      if (!isMobile()) return;
      const isOpen = !panel.classList.contains('hidden');
      panel.classList.toggle('detail-sheet-open', isOpen);
    });

    observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
  }

  function createOnboardingOverlay() {
    if (!isMobile()) return;
    try {
      if (localStorage.getItem(ONBOARDING_KEY) === 'dismissed') return;
    } catch {
      return;
    }

    const steps = [
      {
        target: '#search-section',
        text: 'Enter an address or ZIP code, then tap Find.',
      },
      {
        target: '.mobile-filters-trigger',
        text: 'Tap Filters & map layers to choose resource types, food scarcity, and bus routes.',
      },
      {
        target: '#map-container',
        text: 'Drag with one finger to move the map. Double-tap to search that spot.',
      },
    ];

    let stepIndex = 0;
    const overlay = document.createElement('div');
    overlay.id = 'mobile-onboarding';
    overlay.className = 'mobile-onboarding';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Explorer tips');

    const bubble = document.createElement('div');
    bubble.className = 'mobile-onboarding-bubble';
    overlay.appendChild(bubble);

    const dismiss = document.createElement('p');
    dismiss.className = 'mobile-onboarding-dismiss';
    dismiss.textContent = 'Tap anywhere to continue';
    overlay.appendChild(dismiss);

    function positionBubble() {
      const step = steps[stepIndex];
      const target = document.querySelector(step.target);
      const hint = document.getElementById('map-gesture-hint');

      if (step.revealHint && hint) {
        hint.classList.remove('hidden');
        hint.setAttribute('aria-hidden', 'false');
      } else if (hint) {
        hint.classList.add('hidden');
        hint.setAttribute('aria-hidden', 'true');
      }

      if (!target) {
        bubble.textContent = step.text;
        bubble.style.top = '40%';
        bubble.style.left = '50%';
        bubble.style.transform = 'translate(-50%, -50%)';
        return;
      }

      const rect = target.getBoundingClientRect();
      bubble.textContent = step.text;
      const top = Math.min(rect.bottom + 12, window.innerHeight - 120);
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - 280));
      bubble.style.top = `${top}px`;
      bubble.style.left = `${left}px`;
      bubble.style.transform = 'none';

      target.classList.add('onboarding-highlight');
      document.querySelectorAll('.onboarding-highlight').forEach((el) => {
        if (el !== target) el.classList.remove('onboarding-highlight');
      });
    }

    function finish() {
      document.querySelectorAll('.onboarding-highlight').forEach((el) => {
        el.classList.remove('onboarding-highlight');
      });
      overlay.remove();
      try {
        localStorage.setItem(ONBOARDING_KEY, 'dismissed');
      } catch {
        /* noop */
      }
    }

    function nextStep() {
      stepIndex += 1;
      if (stepIndex >= steps.length) {
        finish();
        return;
      }
      positionBubble();
    }

    overlay.addEventListener('click', nextStep);
    document.body.appendChild(overlay);

    window.setTimeout(() => {
      positionBubble();
    }, 400);
  }

  function init() {
    if (!document.body.classList.contains('page-explorer')) return;

    bindDrawerControls();
    bindResultsExpand();
    bindDetailPanelSheet();
    updateExpandButton();
    updateFiltersButtons();

    MOBILE_MQ.addEventListener('change', () => {
      if (!isMobile()) {
        setBodyClass('mobile-filters-open', false);
        document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
        document.getElementById('results-drawer-panel')?.classList.remove('is-open');
        updateBackdrop();
        return;
      }
      if (document.body.classList.contains('results-expanded')) {
        document.getElementById('results-drawer-panel')?.classList.add('is-open', 'is-expanded');
      } else {
        closeDrawers();
      }
    });

    window.setTimeout(createOnboardingOverlay, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.ProvideExplorerMobile = {
    isMobile,
    openResultsDrawer,
    openFiltersDrawer,
    closeDrawers,
    expandResults,
    collapseResults,
    setShowResultsVisible,
  };
})();
