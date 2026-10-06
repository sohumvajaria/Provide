(function initSourceDates() {
  fetch('data/manifest.json')
    .then((res) => (res.ok ? res.json() : null))
    .then((manifest) => {
      document.querySelectorAll('[data-manifest]').forEach((el) => {
        const key = el.getAttribute('data-manifest');
        const day = manifest && manifest.files ? manifest.files[key] : null;
        el.textContent = day || 'Date not recorded';
      });
    })
    .catch(() => {
      document.querySelectorAll('[data-manifest]').forEach((el) => {
        el.textContent = 'Date not recorded';
      });
    });
})();
