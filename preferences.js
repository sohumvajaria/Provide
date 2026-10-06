(function initProvidePreferences() {
  const THEME_KEY = 'provide-theme';
  const FONT_KEY = 'provide-font-scale';

  function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.setAttribute('data-theme', 'dark');
    } else {
      root.removeAttribute('data-theme');
    }
    document.querySelectorAll('[data-theme-toggle]').forEach((toggle) => {
      toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
      const label = (key, fallback) => (window.ProvideI18n ? window.ProvideI18n.t(key, fallback) : fallback);
      toggle.textContent = theme === 'dark' ? label('theme.light', 'Light mode') : label('theme.dark', 'Dark mode');
    });
  }

  function applyFontScale(scale) {
    const root = document.documentElement;
    if (scale === 'large' || scale === 'xlarge') {
      root.setAttribute('data-font-scale', scale);
    } else {
      root.removeAttribute('data-font-scale');
    }
    document.querySelectorAll('[data-font-scale-btn]').forEach((btn) => {
      const btnScale = btn.getAttribute('data-font-scale-btn');
      const isActive =
        btnScale === scale || (btnScale === 'normal' && scale !== 'large' && scale !== 'xlarge');
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  function readStoredTheme() {
    try {
      const stored = localStorage.getItem(THEME_KEY);
      return stored === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  function readStoredFontScale() {
    try {
      const stored = localStorage.getItem(FONT_KEY);
      if (stored === 'large' || stored === 'xlarge') return stored;
      return 'normal';
    } catch {
      return 'normal';
    }
  }

  function setTheme(theme) {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* noop */
    }
  }

  function setFontScale(scale) {
    applyFontScale(scale);
    try {
      localStorage.setItem(FONT_KEY, scale);
    } catch {
      /* noop */
    }
  }

  function bindPreferenceControls() {
    document.addEventListener(
      'click',
      (event) => {
        const fontBtn = event.target.closest('[data-font-scale-btn]');
        if (fontBtn) {
          const scale = fontBtn.getAttribute('data-font-scale-btn') || 'normal';
          setFontScale(scale);
          return;
        }

        const themeToggle = event.target.closest('[data-theme-toggle]');
        if (themeToggle) {
          const next = readStoredTheme() === 'dark' ? 'light' : 'dark';
          setTheme(next);
        }
      },
      true
    );
  }

  applyTheme(readStoredTheme());
  applyFontScale(readStoredFontScale());
  bindPreferenceControls();
  document.addEventListener('provide-lang', () => applyTheme(readStoredTheme()));

  window.ProvidePreferences = {
    setTheme,
    setFontScale,
    readStoredTheme,
    readStoredFontScale,
  };
})();
