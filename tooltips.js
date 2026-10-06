(function initProvideTooltips() {
  const GAP = 8;
  const MAX_W = 260;
  let portal = null;
  let arrow = null;
  let openTip = null;

  function ensure() {
    if (portal) return;
    portal = document.createElement('div');
    portal.id = 'tip-portal';
    portal.hidden = true;
    portal.setAttribute('role', 'tooltip');
    arrow = document.createElement('span');
    arrow.className = 'tip-portal-arrow';
    portal.appendChild(arrow);
    portal.style.position = 'fixed';
    portal.style.zIndex = '10000';
    portal.style.pointerEvents = 'none';
    document.body.appendChild(portal);
  }

  function textOf(tip) {
    const bubble = tip.querySelector('.info-bubble');
    const fromBubble = bubble ? bubble.textContent.trim() : '';
    if (fromBubble) return fromBubble;
    return (tip.getAttribute('data-tooltip') || tip.getAttribute('aria-label') || '').trim();
  }

  function place(tip) {
    const rect = tip.getBoundingClientRect();
    portal.hidden = false;
    portal.style.display = 'block';
    portal.style.maxWidth = 'min(' + MAX_W + 'px, calc(100vw - ' + (GAP * 2) + 'px))';
    const pw = portal.offsetWidth;
    const ph = portal.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = rect.top - GAP - ph;
    let placeName = 'top';
    if (top < GAP) {
      top = rect.bottom + GAP;
      placeName = 'bottom';
    }
    if (top + ph > vh - GAP) {
      top = Math.max(GAP, vh - GAP - ph);
    }
    let left = rect.left + rect.width / 2 - pw / 2;
    left = Math.max(GAP, Math.min(left, vw - GAP - pw));
    portal.style.left = left + 'px';
    portal.style.top = top + 'px';
    portal.dataset.place = placeName;
    const anchorX = rect.left + rect.width / 2 - left;
    portal.style.setProperty('--tip-x', Math.max(12, Math.min(pw - 12, anchorX)) + 'px');
  }

  const TRIGGER = '.info-tooltip, [data-tooltip]';
  // Scroll moves elements under a still cursor and the browser then fires
  // pointerover. Hold show() until the pointer actually moves again.
  let holdShow = false;

  function triggerFrom(target) {
    return target && target.closest ? target.closest(TRIGGER) : null;
  }

  function show(tip) {
    if (!tip) return;
    ensure();
    openTip = tip;
    const text = document.createTextNode(textOf(tip));
    portal.textContent = '';
    portal.appendChild(text);
    portal.appendChild(arrow);
    portal.style.visibility = 'visible';
    portal.style.opacity = '1';
    portal.hidden = false;
    place(tip);
  }

  function hide() {
    openTip = null;
    if (!portal) return;
    portal.hidden = true;
    portal.style.visibility = 'hidden';
    portal.style.opacity = '0';
  }

  function hideForScroll() {
    holdShow = true;
    hide();
  }

  document.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const tip = triggerFrom(event.target);
    if (!tip) return;
    const from = event.relatedTarget;
    if (from && tip.contains(from)) return;
    if (holdShow) return;
    show(tip);
  });

  document.addEventListener('pointerout', (event) => {
    if (event.pointerType === 'touch') return;
    const tip = triggerFrom(event.target);
    if (!tip || tip !== openTip) return;
    const to = event.relatedTarget;
    if (to && tip.contains(to)) return;
    hide();
  });

  document.addEventListener('pointermove', (event) => {
    if (!holdShow || event.pointerType === 'touch') return;
    if (event.movementX || event.movementY) holdShow = false;
  });

  document.addEventListener('focusin', (event) => {
    const tip = triggerFrom(event.target);
    if (tip) show(tip);
  });

  document.addEventListener('focusout', (event) => {
    if (!openTip || !openTip.contains(event.target)) return;
    const next = event.relatedTarget;
    if (next && openTip.contains(next)) return;
    hide();
  });

  document.addEventListener('pointerdown', (event) => {
    const tip = triggerFrom(event.target);
    if (event.pointerType === 'touch') {
      if (tip) {
        event.preventDefault();
        event.stopPropagation();
        if (openTip === tip) hide();
        else show(tip);
      } else {
        hide();
      }
      return;
    }
    if (!tip) hide();
  });

  document.addEventListener('click', (event) => {
    const tip = triggerFrom(event.target);
    if (!tip) return;
    event.preventDefault();
    event.stopPropagation();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });

  window.addEventListener('scroll', hideForScroll, { capture: true, passive: true });
  window.addEventListener('wheel', hideForScroll, { capture: true, passive: true });
  window.addEventListener('resize', hideForScroll);

  function watchExplorerChrome() {
    const panel = document.getElementById('filters-drawer-panel');
    const dashboard = document.getElementById('domain-current-label');
    if (!panel && !dashboard) return;
    const observer = new MutationObserver(() => hide());
    if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
    if (dashboard) observer.observe(dashboard, { childList: true, characterData: true, subtree: true });
  }

  function armLeaflet(Lref) {
    if (!Lref || !Lref.Map || Lref.Map.__tipHide) return;
    Lref.Map.__tipHide = true;
    Lref.Map.addInitHook(function onMap() {
      this.on('movestart zoomstart', hide);
    });
    const orig = Lref.Map.prototype.fire;
    if (orig && !orig.__tipHide) {
      function wrapped(type) {
        if (type === 'movestart' || type === 'zoomstart') hide();
        return orig.apply(this, arguments);
      }
      wrapped.__tipHide = true;
      Lref.Map.prototype.fire = wrapped;
    }
  }

  if (window.L) {
    armLeaflet(window.L);
  } else {
    try {
      Object.defineProperty(window, 'L', {
        configurable: true,
        enumerable: true,
        get() { return undefined; },
        set(value) {
          Object.defineProperty(window, 'L', {
            value,
            writable: true,
            configurable: true,
            enumerable: true
          });
          armLeaflet(value);
        }
      });
    } catch (err) {
      window.setTimeout(() => armLeaflet(window.L), 0);
    }
  }

  watchExplorerChrome();
})();
