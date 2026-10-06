(function initProvideTour() {
  const SEEN_KEY = 'provide-tour-seen';
  const GAP = 10;
  const MARGIN = 8;

  const steps = [
    {
      sel: '#zip-row',
      title: 'Find a place',
      body: 'Type a street or ZIP code in North Carolina. Then press Find.',
    },
    {
      sel: '#locate-btn',
      title: 'Use your location',
      body: 'Press this to search from where you are. The browser asks first.',
    },
    {
      sel: '#radius-row',
      title: 'Choose how far',
      body: 'Pick 2, 5, or 10 miles from that place.',
    },
    {
      sel: '.mobile-filters-trigger',
      title: 'Filters and layers',
      body: 'Open this to show or hide types of help, and to turn map layers on.',
    },
    {
      sel: '#results-list',
      title: 'Read the list',
      body: 'Each card shows the name, hours, and how far it is. Press the heart to save a place.',
      prepare: 'results',
    },
    {
      sel: 'map',
      title: 'See the pins',
      body: 'Pins match the list. Press a pin to read more.',
    },
    {
      sel: '.sidebar-header-tools a.help-211',
      title: 'Call 2-1-1',
      body: 'This call is free, day and night. A person can help you find food, water, or care.',
    },
    {
      sel: '#explorer-tour-btn',
      title: 'Replay this tour',
      body: 'Press the question mark any time to see these tips again.',
    },
  ];

  let index = 0;
  let open = false;
  let lastFocus = null;

  function readSeen() {
    try {
      return localStorage.getItem(SEEN_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function writeSeen() {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch (err) {
      /* private mode */
    }
  }

  function root() {
    return document.getElementById('provide-tour');
  }

  function targetFor(step) {
    if (step.sel === 'map') {
      return document.querySelector('.leaflet-marker-icon') || document.getElementById('map');
    }
    return document.querySelector(step.sel);
  }

  function ensure() {
    if (root()) return;
    const el = document.createElement('div');
    el.id = 'provide-tour';
    el.hidden = true;
    el.innerHTML =
      '<div class="coach-shade"></div>' +
      '<div class="coach-spot" aria-hidden="true"></div>' +
      '<div class="coach-pop" role="dialog" aria-modal="true" aria-labelledby="tour-title">' +
      '<p class="tour-count" id="tour-count"></p>' +
      '<h2 id="tour-title"></h2>' +
      '<p class="tour-body" id="tour-body"></p>' +
      '<div class="tour-actions">' +
      '<button type="button" data-tour-skip>Skip</button>' +
      '<button type="button" data-tour-back>Back</button>' +
      '<button type="button" class="nav-btn" data-tour-next>Next</button>' +
      '</div></div>';
    document.body.appendChild(el);
    el.querySelector('[data-tour-back]').addEventListener('click', () => show(index - 1));
    el.querySelector('[data-tour-next]').addEventListener('click', () => {
      if (index >= steps.length - 1) closeTour(true);
      else show(index + 1);
    });
    el.querySelector('[data-tour-skip]').addEventListener('click', () => closeTour(true));
  }

  function focusables() {
    const box = root();
    if (!box) return [];
    return [...box.querySelectorAll('button')].filter((el) => !el.disabled);
  }

  function onKey(event) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTour(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function prepare(step) {
    const mobile = window.ProvideExplorerMobile;
    if (step.prepare === 'results' && mobile?.isMobile?.()) {
      mobile.openResultsDrawer?.();
    }
  }

  function place(target) {
    const box = root();
    const spot = box.querySelector('.coach-spot');
    const pop = box.querySelector('.coach-pop');
    const rect = target.getBoundingClientRect();
    const pad = 6;
    spot.style.top = Math.max(0, rect.top - pad) + 'px';
    spot.style.left = Math.max(0, rect.left - pad) + 'px';
    spot.style.width = Math.min(window.innerWidth, rect.width + pad * 2) + 'px';
    spot.style.height = Math.min(window.innerHeight, rect.height + pad * 2) + 'px';

    pop.hidden = false;
    pop.style.visibility = 'hidden';
    pop.style.top = '0px';
    pop.style.left = '0px';
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const narrow = vw <= 640;
    const order = narrow
      ? ['bottom', 'top', 'right', 'left']
      : ['right', 'left', 'bottom', 'top'];
    const spots = {
      right: { top: rect.top + rect.height / 2 - ph / 2, left: rect.right + GAP },
      left: { top: rect.top + rect.height / 2 - ph / 2, left: rect.left - GAP - pw },
      bottom: { top: rect.bottom + GAP, left: rect.left + rect.width / 2 - pw / 2 },
      top: { top: rect.top - GAP - ph, left: rect.left + rect.width / 2 - pw / 2 },
    };
    let placeName = order.find((name) => {
      const c = spots[name];
      return c.top >= MARGIN && c.left >= MARGIN && c.top + ph <= vh - MARGIN && c.left + pw <= vw - MARGIN;
    });
    if (!placeName) placeName = order[0];
    const chosen = spots[placeName];
    const left = Math.max(MARGIN, Math.min(chosen.left, vw - MARGIN - pw));
    const top = Math.max(MARGIN, Math.min(chosen.top, vh - MARGIN - ph));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.visibility = '';
    pop.dataset.place = placeName;
    const ax = rect.left + rect.width / 2 - left;
    const ay = rect.top + rect.height / 2 - top;
    pop.style.setProperty('--arrow-x', Math.max(16, Math.min(pw - 16, ax)) + 'px');
    pop.style.setProperty('--arrow-y', Math.max(16, Math.min(ph - 16, ay)) + 'px');
  }

  function show(nextIndex) {
    ensure();
    index = Math.max(0, Math.min(steps.length - 1, nextIndex));
    const step = steps[index];
    const box = root();
    prepare(step);
    box.querySelector('#tour-count').textContent = 'Step ' + (index + 1) + ' of ' + steps.length;
    box.querySelector('#tour-title').textContent = step.title;
    box.querySelector('#tour-body').textContent = step.body;
    box.querySelector('.coach-pop').setAttribute('aria-label', step.title);
    const back = box.querySelector('[data-tour-back]');
    back.disabled = index === 0;
    box.querySelector('[data-tour-next]').textContent = index === steps.length - 1 ? 'Done' : 'Next';
    const target = targetFor(step);
    if (target) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    window.requestAnimationFrame(() => {
      const live = targetFor(step);
      if (live) place(live);
    });
  }

  function openTour(trigger) {
    ensure();
    lastFocus = trigger || document.getElementById('explorer-tour-btn');
    open = true;
    root().hidden = false;
    show(0);
    root().querySelector('[data-tour-next]').focus();
  }

  function closeTour(markSeen) {
    if (!open && root()?.hidden) return;
    if (markSeen) writeSeen();
    open = false;
    const box = root();
    if (box) box.hidden = true;
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  function reposition() {
    if (!open) return;
    const live = targetFor(steps[index]);
    if (live) place(live);
  }

  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);

  const replay = document.getElementById('explorer-tour-btn');
  if (replay) {
    replay.addEventListener('click', () => openTour(replay));
  }

  if (!readSeen()) {
    openTour(replay);
  }
})();
