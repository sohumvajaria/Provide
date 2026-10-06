(function initProvideTour() {
  const SEEN_KEY = 'provide-tour-seen';
  const steps = [
    { sel: '#address-input', title: 'tour.search.title', fallback: 'Find a place', body: 'tour.search.body', bodyFallback: 'Type a street or ZIP code in North Carolina. Then press Find.' },
    { sel: '#radius-row', title: 'tour.radius.title', fallback: 'Choose how far', body: 'tour.radius.body', bodyFallback: 'Pick 2, 5, or 10 miles from that place.' },
    { sel: '#domain-switcher', title: 'tour.domains.title', fallback: 'Pick food, water, or health', body: 'tour.domains.body', bodyFallback: 'Each button shows a different kind of help near you.' },
    { sel: '#filter-section', title: 'tour.filters.title', fallback: 'Turn layers on or off', body: 'tour.filters.body', bodyFallback: 'Use the check boxes to show only what you need. Open now hides places that are closed.' },
    { sel: '#results-section', title: 'tour.results.title', fallback: 'Read the list', body: 'tour.results.body', bodyFallback: 'Each card shows the name, hours, and how far it is. Press the heart to save a place.' },
    { sel: '#map', title: 'tour.map.title', fallback: 'See the pins', body: 'tour.map.body', bodyFallback: 'Pins match the list. Press a pin to read more.' },
    { sel: '.sidebar-nav-links .help-211', title: 'tour.help.title', fallback: 'Call 2-1-1', body: 'tour.help.body', bodyFallback: 'This call is free, day and night. A person can help you find food, water, or care.' },
    { sel: '[data-lang-toggle]', title: 'tour.lang.title', fallback: 'Read it in Spanish', body: 'tour.lang.body', bodyFallback: 'Press Espanol to use this site in Spanish. Press English to switch back.' },
  ];

  let index = 0;
  let open = false;
  let lastFocus = null;

  function t(key, fallback) {
    if (window.ProvideI18n && typeof window.ProvideI18n.t === 'function') {
      return window.ProvideI18n.t(key, fallback);
    }
    return fallback;
  }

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

  function ensure() {
    if (root()) return;
    const el = document.createElement('div');
    el.id = 'provide-tour';
    el.className = 'tour';
    el.hidden = true;
    el.innerHTML =
      '<div class="tour-backdrop" data-tour-dismiss></div>' +
      '<div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title">' +
      '<p class="tour-count" id="tour-count"></p>' +
      '<h2 id="tour-title"></h2>' +
      '<p class="tour-body" id="tour-body"></p>' +
      '<div class="tour-actions">' +
      '<button type="button" data-tour-skip></button>' +
      '<button type="button" data-tour-back></button>' +
      '<button type="button" class="nav-btn" data-tour-next></button>' +
      '</div></div>';
    document.body.appendChild(el);
    el.querySelector('[data-tour-back]').addEventListener('click', () => show(index - 1));
    el.querySelector('[data-tour-next]').addEventListener('click', () => {
      if (index >= steps.length - 1) closeTour(true);
      else show(index + 1);
    });
    el.querySelectorAll('[data-tour-skip], [data-tour-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => closeTour(true));
    });
  }

  function focusables() {
    const box = root();
    if (!box) return [];
    return [...box.querySelectorAll('button')].filter((el) => !el.disabled && el.offsetParent !== null);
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

  function show(nextIndex) {
    ensure();
    index = Math.max(0, Math.min(steps.length - 1, nextIndex));
    const step = steps[index];
    const box = root();
    box.querySelector('#tour-count').textContent = t('tour.progress', 'Step {n} of {total}')
      .replace('{n}', String(index + 1))
      .replace('{total}', String(steps.length));
    const title = t(step.title, step.fallback);
    const body = t(step.body, step.bodyFallback);
    box.querySelector('#tour-title').textContent = title;
    box.querySelector('#tour-body').textContent = body;
    box.querySelector('.tour-card').setAttribute('aria-label', title);
    box.querySelector('[data-tour-skip]').textContent = t('tour.skip', 'Skip');
    const back = box.querySelector('[data-tour-back]');
    back.textContent = t('tour.back', 'Back');
    back.disabled = index === 0;
    box.querySelector('[data-tour-next]').textContent =
      index === steps.length - 1 ? t('tour.done', 'Done') : t('tour.next', 'Next');
    document.querySelectorAll('.tour-target').forEach((el) => el.classList.remove('tour-target'));
    const target = document.querySelector(step.sel);
    if (target) {
      target.classList.add('tour-target');
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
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
    document.querySelectorAll('.tour-target').forEach((el) => el.classList.remove('tour-target'));
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  document.addEventListener('keydown', onKey);
  document.addEventListener('provide-lang', () => {
    if (open) show(index);
  });

  const replay = document.getElementById('explorer-tour-btn');
  if (replay) {
    replay.addEventListener('click', () => openTour(replay));
  }

  if (!readSeen()) {
    openTour(replay);
  }
})();
