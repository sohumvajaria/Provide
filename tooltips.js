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
    document.body.appendChild(portal);
  }

  function textOf(tip) {
    const bubble = tip.querySelector('.info-bubble');
    return (bubble ? bubble.textContent : tip.getAttribute('aria-label') || '').trim();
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

  function show(tip) {
    if (!tip) return;
    ensure();
    openTip = tip;
    const text = document.createTextNode(textOf(tip));
    portal.textContent = '';
    portal.appendChild(text);
    portal.appendChild(arrow);
    portal.hidden = false;
    place(tip);
  }

  function hide() {
    openTip = null;
    if (portal) portal.hidden = true;
  }

  document.addEventListener('mouseover', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (tip) show(tip);
  });

  document.addEventListener('mouseout', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (!tip || tip !== openTip) return;
    if (event.relatedTarget && tip.contains(event.relatedTarget)) return;
    hide();
  });

  document.addEventListener('focusin', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (tip) show(tip);
  });

  document.addEventListener('focusout', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (tip && tip === openTip) hide();
  });

  document.addEventListener('pointerdown', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (!tip || event.pointerType === 'mouse') return;
    event.preventDefault();
    event.stopPropagation();
    if (openTip === tip) hide();
    else show(tip);
  });

  document.addEventListener('click', (event) => {
    const tip = event.target.closest?.('.info-tooltip');
    if (tip) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (openTip) hide();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openTip) hide();
  });

  window.addEventListener('scroll', () => {
    if (openTip) place(openTip);
  }, true);

  window.addEventListener('resize', () => {
    if (openTip) place(openTip);
  });
})();
