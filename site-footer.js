(function initSiteFooter() {
  if (document.documentElement.classList.contains('explorer-preview-embed')) return;

  const slot = document.querySelector('[data-site-footer]');
  if (!slot) return;

  slot.outerHTML = `
<footer class="site-footer" role="contentinfo">
  <div class="site-footer-inner">
    <div class="site-footer-grid">
      <div class="site-footer-brand">
        <a href="index.html" class="site-footer-logo" aria-label="Provide home">
          <img class="nav-sprout site-footer-sprout" src="assets/provide-logo.png?v=44f1325ac1" alt="" width="32" height="32" decoding="async" />
          <div class="nav-logo-text-wrap">
            <span class="logo-title">Provide</span>
            <span class="logo-sub">Resource Access</span>
          </div>
        </a>
        <p class="site-footer-tagline">Making food, clean water, and healthcare more accessible across North Carolina.</p>
      </div>

      <div class="site-footer-col">
        <h2 class="site-footer-heading">Quick Links</h2>
        <ul class="site-footer-links">
          <li><a href="index.html">Home</a></li>
          <li><a href="how-to.html">User Guide</a></li>
          <li><a href="explorer.html">Explorer</a></li>
        </ul>
      </div>

      <div class="site-footer-col">
        <h2 class="site-footer-heading">Get Involved</h2>
        <ul class="site-footer-links">
          <li><a href="volunteers.html">Community Volunteering</a></li>
          <li><a href="join-us.html">Join Us</a></li>
          <li><a href="about-us.html">About Us</a></li>
        </ul>
      </div>

      <div class="site-footer-col">
        <h2 class="site-footer-heading">Legal</h2>
        <ul class="site-footer-links">
          <li><a href="privacy.html">Your privacy</a></li>
          <li><a href="sources.html">Where our numbers come from</a></li>
          <li><a href="privacy-policy.html">Privacy Policy</a></li>
          <li><a href="terms-of-service.html">Terms of Service</a></li>
          <li><a href="contact-us.html">Contact</a></li>
        </ul>
      </div>

      <div class="site-footer-col">
        <h2 class="site-footer-heading">Connect</h2>
        <div class="site-footer-social">
          <a class="site-footer-social-link" href="mailto:provide.nc.team@gmail.com" aria-label="Email">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 6h16v12H4zM4 7l8 6 8-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </a>
        </div>
      </div>
    </div>

    <div class="site-footer-bottom">
      <p class="site-footer-copy">© 2026 Provide. All rights reserved.</p>
    </div>
  </div>
</footer>
`.trim();
})();
