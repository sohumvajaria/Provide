/**
 * Headless Chromium for JS-rendered pages. One browser is launched on first
 * use and reused for every page in the run; call close() when the run ends.
 * Playwright is imported lazily so runs that never render do not load it.
 */
import { USER_AGENT } from './lib.mjs';

export const RENDER_TIMEOUT_MS = 20000;

export function createRenderer({ launch, timeoutMs = RENDER_TIMEOUT_MS } = {}) {
  let browserPromise = null;

  async function browser() {
    if (!browserPromise) {
      browserPromise = (async () => {
        if (launch) return launch();
        const { chromium } = await import('playwright');
        return chromium.launch({ headless: true });
      })();
      browserPromise.catch(() => {
        browserPromise = null;
      });
    }
    return browserPromise;
  }

  /** Rendered HTML of the page after network idle (or after the timeout, whichever is first). */
  async function render(url) {
    const b = await browser();
    const context = await b.newContext({ userAgent: USER_AGENT });
    try {
      const page = await context.newPage();
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
      } catch (err) {
        // Analytics beacons can keep the network busy forever; keep what has rendered.
        if (err?.name !== 'TimeoutError') throw err;
      }
      return await page.content();
    } finally {
      await context.close();
    }
  }

  async function close() {
    if (!browserPromise) return;
    const p = browserPromise;
    browserPromise = null;
    try {
      await (await p).close();
    } catch {
      /* launch failed; nothing to close */
    }
  }

  return { render, close };
}
