(function initNavMenus() {
  const dropdowns = [...document.querySelectorAll('[data-nav-dropdown]')];
  if (!dropdowns.length) return;

  function closeDropdown(dropdown) {
    const toggle = dropdown.querySelector('[data-nav-dropdown-toggle]');
    const menu = dropdown.querySelector('[data-nav-dropdown-menu]');
    if (!toggle || !menu) return;
    toggle.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    dropdown.classList.remove('is-open');
  }

  function openDropdown(dropdown) {
    dropdowns.forEach((other) => {
      if (other !== dropdown) closeDropdown(other);
    });
    const toggle = dropdown.querySelector('[data-nav-dropdown-toggle]');
    const menu = dropdown.querySelector('[data-nav-dropdown-menu]');
    if (!toggle || !menu) return;
    toggle.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    dropdown.classList.add('is-open');
  }

  function toggleDropdown(dropdown) {
    if (dropdown.classList.contains('is-open')) closeDropdown(dropdown);
    else openDropdown(dropdown);
  }

  dropdowns.forEach((dropdown) => {
    const toggle = dropdown.querySelector('[data-nav-dropdown-toggle]');
    if (!toggle) return;

    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleDropdown(dropdown);
    });
  });

  document.addEventListener('click', (event) => {
    dropdowns.forEach((dropdown) => {
      if (!dropdown.contains(event.target)) closeDropdown(dropdown);
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    dropdowns.forEach(closeDropdown);
  });
})();

// Phone menu: on narrow screens the top links collapse behind a Menu button so
// the header stays one row and every link gets a full-size tap target.
(function initMobileNav() {
  const nav = document.getElementById('hero-nav');
  const actions = nav && nav.querySelector('.nav-actions');
  if (!nav || !actions) return;

  const here = location.pathname.split('/').pop() || 'index.html';
  const links = [
    ...actions.querySelectorAll(':scope > a.nav-link'),
    ...actions.querySelectorAll('.nav-dropdown-item'),
  ];

  const panel = document.createElement('div');
  panel.className = 'nav-mobile-panel';
  panel.id = 'nav-mobile-panel';
  panel.hidden = true;
  links.forEach((link) => {
    const item = document.createElement('a');
    item.className = 'nav-mobile-item';
    item.href = link.getAttribute('href');
    item.textContent = link.textContent.trim();
    const target = (item.getAttribute('href') || '').split('#')[0];
    if (target === here && !(item.getAttribute('href') || '').includes('#')) item.setAttribute('aria-current', 'page');
    panel.appendChild(item);
  });

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-menu-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  toggle.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path class="nav-menu-icon-open" d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<path class="nav-menu-icon-close" d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '</svg><span>Menu</span>';

  actions.appendChild(toggle);
  nav.appendChild(panel);

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    nav.classList.toggle('is-menu-open', open);
  }

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = panel.hidden;
    setOpen(open);
    if (open) panel.querySelector('a')?.focus();
  });
  panel.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !nav.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });
  window.matchMedia('(min-width: 761px)').addEventListener('change', (mq) => {
    if (mq.matches) setOpen(false);
  });
})();
