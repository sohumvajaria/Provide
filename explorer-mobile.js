(function initExplorerMobile() {
  const MOBILE_MQ = window.matchMedia('(max-width: 640px)');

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

  function applyCollapsedBar() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    collapseResults();
    setBodyClass('mobile-results-collapsed', true);
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  function applyPeek() {
    if (!document.body.classList.contains('mobile-has-results')) return;
    setBodyClass('mobile-results-collapsed', false);
    collapseResults();
    document.dispatchEvent(new CustomEvent('provide:mobile-results-changed'));
  }

  // ── Results sheet motion ───────────────────────────────────────────
  // The sheet's three states (bar, peek, full list) differ in height,
  // side insets and corner radius, which CSS cannot transition between
  // class changes. withSheetMotion measures the sheet, applies the state,
  // then glides inline geometry from the old box to the new one.
  const SHEET_MS = 340;
  const SHEET_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SHEET_INLINE = ['transition', 'top', 'left', 'width', 'height', 'bottom', 'right', 'maxHeight', 'transform', 'borderTopLeftRadius', 'borderTopRightRadius', 'zIndex'];

  function resultsPanel() {
    return document.getElementById('results-drawer-panel');
  }

  function clearSheetInline(panel) {
    window.clearTimeout(panel._sheetTimer);
    for (const prop of SHEET_INLINE) panel.style[prop] = '';
    delete panel.dataset.sheetMoving;
  }

  function isRect(value) {
    return Boolean(value && typeof value.top === 'number' && typeof value.height === 'number');
  }

  function withSheetMotion(change, fromRect) {
    const panel = resultsPanel();
    const animate = panel && isMobile() && !REDUCED_MOTION.matches
      && document.body.classList.contains('mobile-has-results');
    if (!animate) {
      if (panel) clearSheetInline(panel);
      change();
      return;
    }
    const before = isRect(fromRect) ? fromRect : panel.getBoundingClientRect();
    const radiusBefore = getComputedStyle(panel).borderTopLeftRadius;
    panel.classList.remove('is-dragging');
    clearSheetInline(panel);
    change();
    const after = panel.getBoundingClientRect();
    const radiusAfter = getComputedStyle(panel).borderTopLeftRadius;
    const moved = Math.abs(before.top - after.top) + Math.abs(before.height - after.height)
      + Math.abs(before.left - after.left) + Math.abs(before.width - after.width);
    if (!before.height || !after.height || moved < 2) return;

    const style = panel.style;
    Object.assign(style, {
      transition: 'none',
      top: `${before.top}px`,
      left: `${before.left}px`,
      width: `${before.width}px`,
      height: `${before.height}px`,
      bottom: 'auto',
      right: 'auto',
      maxHeight: 'none',
      transform: 'none',
      borderTopLeftRadius: radiusBefore,
      borderTopRightRadius: radiusBefore,
      zIndex: '1125',
    });
    panel.dataset.sheetMoving = 'true';
    void panel.offsetHeight;
    style.transition = ['top', 'left', 'width', 'height', 'border-top-left-radius', 'border-top-right-radius']
      .map((prop) => `${prop} ${SHEET_MS}ms ${SHEET_EASE}`)
      .join(', ');
    Object.assign(style, {
      top: `${after.top}px`,
      left: `${after.left}px`,
      width: `${after.width}px`,
      height: `${after.height}px`,
      borderTopLeftRadius: radiusAfter,
      borderTopRightRadius: radiusAfter,
    });
    panel._sheetTimer = window.setTimeout(() => clearSheetInline(panel), SHEET_MS + 40);
  }

  function collapseResultsBar(fromRect) {
    withSheetMotion(applyCollapsedBar, fromRect);
  }

  function showResultsPeek(fromRect) {
    withSheetMotion(applyPeek, fromRect);
  }

  function expandResults(fromRect) {
    withSheetMotion(applyExpanded, fromRect);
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

  function applyExpanded() {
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

    let startY = 0;
    let startX = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let startRect = null;
    let isDragging = false;
    let dragAllowed = false;
    let touchStartedOnHandle = false;
    let touchStartedInList = false;
    let listDismissCandidate = false;
    let suppressClickUntil = 0;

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

    /** Space under the results bar: the iPhone home-indicator inset. */
    function getFabStackPx() {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;height:var(--mobile-fab-stack, 0px)';
      document.body.appendChild(probe);
      const px = probe.getBoundingClientRect().height;
      probe.remove();
      return Number.isFinite(px) ? px : 0;
    }

    /** Where the sheet's top edge sits in each state. */
    function stateTops() {
      const base = window.innerHeight - getFabStackPx();
      return {
        expanded: 0,
        peek: base - readHeightVar('--mobile-results-peek-height', 132),
        collapsed: base - readHeightVar('--mobile-results-collapsed-height', 52),
      };
    }

    function isDragHandle(target) {
      return Boolean(target.closest('.mobile-drawer-header, .mobile-results-grab'));
    }

    /** Close one step: full list -> peek -> bar. */
    function dismissOneStep() {
      const state = getState();
      if (state === 'expanded') showResultsPeek();
      else if (state === 'peek') collapseResultsBar();
    }

    window.ProvideExplorerMobileDismiss = dismissOneStep;

    function beginDrag(deltaY) {
      isDragging = true;
      window.clearTimeout(panel._sheetTimer);
      delete panel.dataset.sheetMoving;
      // Pulling up from the bar or peek: show the full list now, so it is
      // already there as the sheet grows under the finger.
      if (deltaY < 0 && getState() !== 'expanded') applyExpanded();
      panel.classList.add('is-dragging');
      Object.assign(panel.style, {
        transition: 'none',
        transform: 'none',
        bottom: 'auto',
        right: 'auto',
        maxHeight: 'none',
        left: `${startRect.left}px`,
        width: `${startRect.width}px`,
        zIndex: '1125',
      });
    }

    /** Top edge follows the finger; the bottom edge stays put. */
    function moveTo(deltaY) {
      const bottom = startRect.bottom;
      const lowest = bottom - readHeightVar('--mobile-results-collapsed-height', 52);
      let top = startRect.top + deltaY;
      if (top < 0) top = 0;
      if (top > lowest) top = lowest + (top - lowest) * 0.25;
      panel.style.top = `${top}px`;
      panel.style.height = `${Math.max(0, bottom - top)}px`;
    }

    function release(timeStamp) {
      const rect = panel.getBoundingClientRect();
      if (timeStamp - lastT > 90) velocity = 0;
      // A flick goes to the next stop in its direction; a slow release
      // settles on the nearest stop.
      const stops = Object.entries(stateTops()).sort((a, b) => a[1] - b[1]);
      let target = null;
      if (velocity < -0.25) {
        target = stops.filter(([, top]) => top < rect.top - 4).pop()?.[0];
      } else if (velocity > 0.25) {
        target = stops.find(([, top]) => top > rect.top + 4)?.[0];
      }
      if (!target) {
        let best = Infinity;
        for (const [name, top] of stops) {
          const distance = Math.abs(rect.top - top);
          if (distance < best) {
            best = distance;
            target = name;
          }
        }
      }
      panel.classList.remove('is-dragging');
      if (target === 'expanded') expandResults(rect);
      else if (target === 'peek') showResultsPeek(rect);
      else collapseResultsBar(rect);
      suppressClickUntil = Date.now() + 400;
      isDragging = false;
      dragAllowed = false;
      velocity = 0;
    }

    function resetTouch() {
      touchStartedOnHandle = false;
      touchStartedInList = false;
      listDismissCandidate = false;
    }

    panel.addEventListener('touchstart', (event) => {
      if (!canInteract()) return;
      const touch = event.touches[0];
      startY = touch.clientY;
      startX = touch.clientX;
      lastY = touch.clientY;
      lastT = event.timeStamp;
      velocity = 0;
      startRect = panel.getBoundingClientRect();
      isDragging = false;
      dragAllowed = false;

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
      if (!canInteract()) return;

      const touch = event.touches[0];
      const deltaY = touch.clientY - startY;
      const deltaX = touch.clientX - startX;
      const resultsList = document.getElementById('results-list');

      if (touchStartedInList && !touchStartedOnHandle && !isDragging) {
        // In the list, scrolling wins; only a pull down from the very top
        // of the full list drags the sheet.
        if (resultsList && resultsList.scrollTop > 0) return;
        if (deltaY <= 0) return;
        if (listDismissCandidate && deltaY > 10) {
          dragAllowed = true;
        } else {
          return;
        }
      }

      if (!dragAllowed) return;

      if (!isDragging) {
        if (Math.abs(deltaY) < 6 || Math.abs(deltaX) > Math.abs(deltaY)) return;
        const state = getState();
        if (deltaY < 0 && state === 'expanded') return;
        if (deltaY > 0 && state === 'collapsed') return;
        beginDrag(deltaY);
      }

      const dt = event.timeStamp - lastT;
      if (dt > 0) {
        const sample = (touch.clientY - lastY) / dt;
        velocity = velocity === 0 ? sample : 0.7 * sample + 0.3 * velocity;
        lastY = touch.clientY;
        lastT = event.timeStamp;
      }
      moveTo(deltaY);
      if (event.cancelable) {
        event.preventDefault();
      }
    }, { passive: false });

    panel.addEventListener('touchend', (event) => {
      if (isDragging) release(event.timeStamp);
      resetTouch();
    }, { passive: true });

    panel.addEventListener('touchcancel', (event) => {
      if (isDragging) release(event.timeStamp);
      resetTouch();
    }, { passive: true });

    const clickSuppressed = () => Date.now() < suppressClickUntil;

    const grab = panel.querySelector('.mobile-results-grab');
    if (grab) {
      grab.addEventListener('click', () => {
        if (!canInteract() || clickSuppressed()) return;
        if (document.body.classList.contains('mobile-results-collapsed')) {
          expandResults();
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
        if (!canInteract() || clickSuppressed()) return;
        if (!document.body.classList.contains('mobile-results-collapsed')) return;
        if (event.target.closest('button')) return;
        // A tap on the bar means "show me the list": open it in one step.
        expandResults();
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

  function init() {
    if (!document.body.classList.contains('page-explorer')) return;

    bindDrawerControls();
    bindResultsExpand();
    bindResultsSwipe();
    bindFiltersPanel();
    bindDetailPanelSheet();
    updateExpandButton();
    // On phones the filters drawer covers the search box, so start with it
    // closed: the first thing a visitor needs is where to type an address.
    if (isMobile()) closeFiltersDrawer();
    else openFiltersDrawer();
    updateBackdrop();
    try { localStorage.removeItem('provide-tour-seen'); } catch (err) {}

    MOBILE_MQ.addEventListener('change', () => {
      if (!isMobile()) {
        document.getElementById('filters-drawer-panel')?.classList.add('is-open');
        setBodyClass('mobile-filters-open', false);
        setBodyClass('mobile-results-collapsed', false);
        document.getElementById('results-drawer-panel')?.classList.remove('is-open');
        updateBackdrop();
        updateFiltersButtons();
        return;
      }
      const filtersOpen = document.getElementById('filters-drawer-panel')?.classList.contains('is-open');
      setBodyClass('mobile-filters-open', Boolean(filtersOpen));
      if (document.body.classList.contains('results-expanded')) {
        document.getElementById('results-drawer-panel')?.classList.add('is-open', 'is-expanded');
      }
      updateFiltersButtons();
    });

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
