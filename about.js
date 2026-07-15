(function initAboutTabs() {
  const tabs = [...document.querySelectorAll('[data-about-tab]')];
  const panels = [...document.querySelectorAll('[data-about-panel]')];
  if (!tabs.length || !panels.length) return;

  function activate(id) {
    tabs.forEach((tab) => {
      const on = tab.getAttribute('data-about-tab') === id;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    panels.forEach((panel) => {
      const on = panel.getAttribute('data-about-panel') === id;
      panel.classList.toggle('is-active', on);
      panel.hidden = !on;
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      activate(tab.getAttribute('data-about-tab') || 'ingest');
    });
  });

  document.querySelector('.about-tabs')?.addEventListener('keydown', (event) => {
    const order = tabs;
    const current = document.activeElement;
    const index = order.indexOf(current);
    if (index < 0) return;

    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % order.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + order.length) % order.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = order.length - 1;
    if (next < 0) return;

    event.preventDefault();
    order[next].focus();
    activate(order[next].getAttribute('data-about-tab') || 'ingest');
  });
})();
