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
