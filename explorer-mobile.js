(function initExplorerMobile() {
  const MOBILE_MQ = window.matchMedia('(max-width: 640px)');
  const ONBOARDING_KEY = 'provide-explorer-onboarding-v1';
  const SWIPE_THRESHOLD = 50;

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
    const panel = document.getElementById('filters-drawer-panel');
    const isOpen = panel?.classList.contains('is-open') || document.body.classList.contains('mobile-filters-open');
    document.querySelectorAll('[data-mobile-filters-open]').forEach((btn) => {
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  function updateBackdrop() {
    const backdrop = getBackdrop();
    if (!backdrop) return;
    backdrop.classList.add('hidden');
    backdrop.setAttribute('aria-hidden', 'true');
  }

  function collapseResults() {
    setBodyClass('results-expanded', false);
    const panel = document.getElementById('results-drawer-panel');
    panel?.classList.remove('is-expanded');
    if (isMobile()) {
      panel?.classList.remove('is-open');
    }
    updateExpandButton();
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function collapseResultsBar() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    collapseResults();
    setBodyClass('mobile-results-collapsed', true);
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function showResultsPeek() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    setBodyClass('mobile-results-collapsed', false);
    collapseResults();
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function closeDrawers() {
    setBodyClass('mobile-filters-open', false);
    collapseResults();
    document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
    document.getElementById('results-drawer-panel')?.classList.remove('is-open');
    updateBackdrop();
    updateFiltersButtons();
  }

  function closeFiltersDrawer() {
    setBodyClass('mobile-filters-open', false);
    document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
    updateBackdrop();
    updateFiltersButtons();
  }

  function openFiltersDrawer() {
    const panel = document.getElementById('filters-drawer-panel');
    panel?.classList.add('is-open');
    if (isMobile()) {
      collapseResults();
      setBodyClass('mobile-results-collapsed', true);
      document.getElementById('results-drawer-panel')?.classList.remove('is-open');
      setBodyClass('mobile-filters-open', true);
      updateBackdrop();
    }
    updateFiltersButtons();
  }

  function expandResults() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    setBodyClass('mobile-filters-open', false);
    document.getElementById('filters-drawer-panel')?.classList.remove('is-open');
    if (isMobile()) {
      setBodyClass('mobile-results-collapsed', false);
    }
    setBodyClass('results-expanded', true);
    const panel = document.getElementById('results-drawer-panel');
    panel?.classList.add('is-expanded');
    if (isMobile()) {
      panel?.classList.add('is-open');
    }
    updateExpandButton();
    updateBackdrop();
    updateFiltersButtons();
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function openResultsDrawer() {
    showResultsPeek();
  }

  function toggleResultsExpanded() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    if (document.body.classList.contains('results-expanded')) {
      if (isMobile() && window.ProvideExplorerMobileDismiss) {
        window.ProvideExplorerMobileDismiss();
      } else {
        showResultsPeek();
      }
      return;
    }
    expandResults();
  }

  function setShowResultsVisible(visible) {
    const hasResults = Boolean(visible);
    document.body.classList.toggle('mobile-has-results', hasResults);

    if (!hasResults) {
      collapseResults();
      setBodyClass('mobile-results-collapsed', false);
    } else if (isMobile()) {
      setBodyClass('mobile-results-collapsed', true);
      collapseResults();
    }

    const btn = document.getElementById('mobile-show-results-btn');
    if (btn) {
      btn.classList.toggle('hidden', !hasResults);
    }

    updateExpandButton();
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function bindResultsExpand() {
    document.querySelectorAll('.results-expand-btn').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleResultsExpanded();
      });
    });
  }

  function bindResultsSwipe() {
    const panel = document.getElementById('results-drawer-panel');
    if (!panel) return;

    const ANIM_MS = 320;
    const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

    let startY = 0;
    let startX = 0;
    let dragY = 0;
    let isDragging = false;
    let dragAllowed = false;
    let touchStartedOnHandle = false;
    let touchStartedInList = false;
    let listDismissCandidate = false;

    function canInteract() {
      return isMobile()
        && document.body.classList.contains('mobile-has-results')
        && !document.body.classList.contains('mobile-filters-open');
    }

    function getState() {
      if (document.body.classList.contains('results-expanded')) return 'expanded';
      if (document.body.classList.contains('mobile-results-collapsed')) return 'collapsed';
      return 'peek';
    }

    function readHeightVar(name, fallback) {
      const value = parseFloat(getComputedStyle(document.body).getPropertyValue(name));
      return Number.isFinite(value) ? value : fallback;
    }

    function getFabStackPx() {
      const fabBar = document.querySelector('.mobile-fab-bar');
      if (fabBar) {
        const rect = fabBar.getBoundingClientRect();
        if (rect.height > 0) {
          return window.innerHeight - rect.top;
        }
      }
      return readHeightVar('--mobile-fab-stack', 52);
    }

    function getTravelDownOneStep() {
      const peek = readHeightVar('--mobile-results-peek-height', 132);
      const collapsed = readHeightVar('--mobile-results-collapsed-height', 52);
      const state = getState();

      if (state === 'expanded') {
        return Math.max(0, window.innerHeight - getFabStackPx() - peek);
      }
      if (state === 'peek') {
        return Math.max(0, peek - collapsed);
      }
      return 0;
    }

    function isDragHandle(target) {
      return Boolean(target.closest('.mobile-drawer-header, .mobile-results-grab'));
    }

    function resetDragStyles() {
      panel.classList.remove('is-dragging');
      panel.style.transition = '';
      panel.style.transform = '';
    }

    function setDragOffset(y) {
      dragY = Math.max(0, y);
      panel.classList.add('is-dragging');
      panel.style.transition = 'none';
      panel.style.transform = dragY > 0 ? `translateY(${dragY}px)` : '';
    }

    function animateOffset(toY, then) {
      panel.classList.remove('is-dragging');
      panel.style.transition = `transform ${ANIM_MS}ms ${EASING}`;
      panel.style.transform = toY > 0 ? `translateY(${toY}px)` : 'translateY(0)';

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        panel.removeEventListener('transitionend', onEnd);
        resetDragStyles();
        then?.();
      };

      const onEnd = (event) => {
        if (event.target !== panel || event.propertyName !== 'transform') return;
        finish();
      };

      panel.addEventListener('transitionend', onEnd);
      window.setTimeout(finish, ANIM_MS + 80);
    }

    function dismissOneStep() {
      if (panel.dataset.resultsAnimating === 'true') return;
      const state = getState();
      const travel = getTravelDownOneStep();
      if (travel <= 0 || state === 'collapsed') return;

      panel.dataset.resultsAnimating = 'true';
      const target = Math.max(travel, dragY);

      animateOffset(target, () => {
        if (state === 'expanded') {
          showResultsPeek();
        } else if (state === 'peek') {
          collapseResultsBar();
        }
        delete panel.dataset.resultsAnimating;
      });
    }

    window.ProvideExplorerMobileDismiss = dismissOneStep;

    function releaseDrag() {
      const travel = getTravelDownOneStep();
      const shouldDismiss = dragY > SWIPE_THRESHOLD || dragY > travel * 0.2;

      if (shouldDismiss && (getState() === 'expanded' || getState() === 'peek')) {
        dismissOneStep();
      } else {
        animateOffset(0, null);
      }

      isDragging = false;
      dragAllowed = false;
      dragY = 0;
    }

    panel.addEventListener('touchstart', (event) => {
      if (!canInteract() || panel.dataset.resultsAnimating === 'true') return;
      const touch = event.touches[0];
      startY = touch.clientY;
      startX = touch.clientX;
      isDragging = false;
      dragAllowed = false;
      dragY = 0;

      const state = getState();
      const resultsList = document.getElementById('results-list');
      touchStartedOnHandle = isDragHandle(event.target);
      touchStartedInList = Boolean(event.target.closest('#results-list'));
      const listScrollTop = resultsList ? resultsList.scrollTop : 0;

      listDismissCandidate = !touchStartedOnHandle
        && touchStartedInList
        && state === 'expanded'
        && listScrollTop <= 0;

      if (touchStartedOnHandle) {
        dragAllowed = true;
      }
    }, { passive: true });

    panel.addEventListener('touchmove', (event) => {
      if (!canInteract() || panel.dataset.resultsAnimating === 'true') return;

      const touch = event.touches[0];
      const deltaY = touch.clientY - startY;
      const deltaX = touch.clientX - startX;
      const resultsList = document.getElementById('results-list');
      const state = getState();

      if (touchStartedInList && !touchStartedOnHandle) {
        if (resultsList && resultsList.scrollTop > 0) {
          if (isDragging) {
            isDragging = false;
            dragAllowed = false;
            dragY = 0;
            animateOffset(0, null);
          }
          return;
        }
        if (deltaY <= 0) {
          return;
        }
        if (listDismissCandidate && deltaY > 10) {
          dragAllowed = true;
        } else if (!listDismissCandidate) {
          return;
        }
      }

      if (!dragAllowed) return;

      if (!isDragging && Math.abs(deltaX) > Math.abs(deltaY)) return;

      if (deltaY <= 0 || (state !== 'expanded' && state !== 'peek')) return;

      isDragging = true;
      setDragOffset(deltaY);
      if (event.cancelable) {
        event.preventDefault();
      }
    }, { passive: false });

    panel.addEventListener('touchend', (event) => {
      if (!canInteract() || panel.dataset.resultsAnimating === 'true') return;

      if (isDragging) {
        releaseDrag();
        touchStartedOnHandle = false;
        touchStartedInList = false;
        listDismissCandidate = false;
        return;
      }

      if (!touchStartedOnHandle) {
        touchStartedOnHandle = false;
        touchStartedInList = false;
        listDismissCandidate = false;
        return;
      }

      const endY = event.changedTouches[0].clientY;
      const endX = event.changedTouches[0].clientX;
      const deltaY = endY - startY;
      const deltaX = endX - startX;
      const state = getState();

      touchStartedOnHandle = false;
      touchStartedInList = false;
      listDismissCandidate = false;

      if (Math.abs(deltaY) < SWIPE_THRESHOLD || Math.abs(deltaX) > Math.abs(deltaY)) return;

      if (deltaY > 0) {
        if (state === 'expanded' || state === 'peek') {
          dismissOneStep();
        }
        return;
      }

      if (state === 'collapsed') {
        showResultsPeek();
        return;
      }

      if (state === 'peek') {
        expandResults();
      }
    }, { passive: true });

    panel.addEventListener('touchcancel', () => {
      if (!isDragging || panel.dataset.resultsAnimating === 'true') return;
      releaseDrag();
      touchStartedOnHandle = false;
      touchStartedInList = false;
      listDismissCandidate = false;
    }, { passive: true });

    const grab = panel.querySelector('.mobile-results-grab');
    if (grab) {
      grab.addEventListener('click', () => {
        if (!canInteract() || panel.dataset.resultsAnimating === 'true') return;
        if (document.body.classList.contains('mobile-results-collapsed')) {
          showResultsPeek();
          return;
        }
        if (!document.body.classList.contains('results-expanded')) {
          dismissOneStep();
        }
      });
    }

    const header = panel.querySelector('.mobile-drawer-header');
    if (header) {
      header.addEventListener('click', (event) => {
        if (!canInteract() || panel.dataset.resultsAnimating === 'true') return;
        if (!document.body.classList.contains('mobile-results-collapsed')) return;
        if (event.target.closest('button')) return;
        showResultsPeek();
      });
    }
  }

  function bindFiltersPanel() {
    const panel = document.getElementById('filters-drawer-panel');
    if (!panel) return;

    panel.addEventListener('click', (event) => {
      event.stopPropagation();
    });

    panel.addEventListener('touchstart', (event) => {
      event.stopPropagation();
    }, { passive: true });
  }

  function bindDrawerControls() {
    const resultsBtn = document.getElementById('mobile-show-results-btn');

    document.querySelectorAll('[data-mobile-filters-open]').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        const filtersPanel = document.getElementById('filters-drawer-panel');
        if (filtersPanel?.classList.contains('is-open') || document.body.classList.contains('mobile-filters-open')) {
          closeFiltersDrawer();
        } else {
          openFiltersDrawer();
        }
      });
    });

    if (resultsBtn) {
      resultsBtn.addEventListener('click', showResultsPeek);
    }

    document.querySelectorAll('[data-close-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.closest('#filters-drawer-panel')) {
          closeFiltersDrawer();
          return;
        }
        if (document.body.classList.contains('results-expanded')) {
          if (isMobile() && window.ProvideExplorerMobileDismiss) {
            window.ProvideExplorerMobileDismiss();
          } else {
            showResultsPeek();
          }
          return;
        }
        if (isMobile() && window.ProvideExplorerMobileDismiss) {
          window.ProvideExplorerMobileDismiss();
          return;
        }
        collapseResultsBar();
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
    dismiss.textContent = 'Tap tip or anywhere to continue';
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
      document.removeEventListener('click', onHighlightTap, true);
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

    function onHighlightTap(event) {
      if (!overlay.isConnected) {
        document.removeEventListener('click', onHighlightTap, true);
        return;
      }
      if (!event.target.closest?.('.onboarding-highlight')) return;
      event.preventDefault();
      event.stopPropagation();
      nextStep();
    }

    overlay.addEventListener('click', nextStep);
    document.addEventListener('click', onHighlightTap, true);
    document.body.appendChild(overlay);

    window.setTimeout(() => {
      positionBubble();
    }, 400);
  }

  function init() {
    if (!document.body.classList.contains('page-explorer')) return;

    bindDrawerControls();
    bindResultsExpand();
    bindResultsSwipe();
    bindFiltersPanel();
    bindDetailPanelSheet();
    updateExpandButton();
    updateFiltersButtons();
    updateBackdrop();

    MOBILE_MQ.addEventListener('change', () => {
      if (!isMobile()) {
        setBodyClass('mobile-filters-open', false);
        setBodyClass('mobile-results-collapsed', false);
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
    closeFiltersDrawer,
    expandResults,
    collapseResults,
    collapseResultsBar,
    showResultsPeek,
    setShowResultsVisible,
  };
})();
