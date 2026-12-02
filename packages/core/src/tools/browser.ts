import type { DiscoveredElement, DiscoveredPage, NetworkObservation } from "../types.js";

/**
 * Browser tool — a thin, swappable wrapper over Playwright.
 *
 * We deliberately keep the surface tiny (goto, snapshot, click, fill) so the
 * Explorer agent reasons about *intent*, not Playwright minutiae. That also
 * makes it trivial to mock in unit tests.
 */
// Playwright is a headless browser-automation library (Chromium/Firefox/WebKit) used here to crawl live pages,
// observe network/console events, and execute generated UI tests.
export interface BrowserTool {
  launch(): Promise<void>;
  goto(url: string): Promise<{ status: number; url: string }>;
  snapshot(): Promise<DiscoveredPage>;
  click(selector: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  screenshot(path: string): Promise<void>;
  network(): NetworkObservation[];
  close(): Promise<void>;
}

export interface PlaywrightBrowserOptions {
  headless: boolean;
  baseUrl?: string;
  /** Capture a screenshot per page — useful evidence for bug reports. */
  screenshotDir?: string;
}

export class PlaywrightBrowserTool implements BrowserTool {
  // Typed as `any` because `playwright` is dynamically imported in `launch()`, avoiding top-level runtime coupling.
  private browser: any;
  private context: any;
  private page: any;
  private net: NetworkObservation[] = [];

  constructor(private opts: PlaywrightBrowserOptions) {}

  async launch(): Promise<void> {
    // Same dynamic `import()` pattern as `provider.ts`: loads `playwright` only when a browser is actually launched.
    const { chromium } = await import("playwright");
    // `chromium.launch({ headless })` spawns a Chromium browser process (`headless: true` = no visible GUI window).
    this.browser = await chromium.launch({ headless: this.opts.headless });
    // `newContext(...)` creates an isolated incognito-like browser context:
    // - `viewport`: fixed 1440x900 desktop size so responsive layouts and screenshots are consistent across machines
    // - `ignoreHTTPSErrors`: allows crawling staging/local apps with self-signed TLS certs without failing navigation
    this.context = await this.browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
    });
    // Opens a single tab (`Page`) inside that isolated context.
    this.page = await this.context.newPage();
    // `.on("response", ...)` registers a Playwright event listener that fires for every HTTP response received by the tab.
    this.page.on("response", (res: any) => {
      const req = res.request();
      // Only record `document`, `xhr`, and `fetch` traffic (skipping images/fonts/CSS) so `network` stays focused on app/API calls.
      if (["document", "xhr", "fetch"].includes(req.resourceType())) {
        this.net.push({
          method: req.method(),
          url: res.url(),
          status: res.status(),
          contentType: res.headers()["content-type"],
        });
      }
    });
    // `.on("pageerror", ...)` captures uncaught JavaScript exceptions thrown inside the page so `ExplorerAgent`/`TriageAgent` can see them.
    this.page.on("pageerror", (err: Error) => {
      this.net.push({
        method: "PAGEERROR",
        url: this.page.url(),
        status: 0,
        jsonShape: { message: err.message },
      });
    });
  }

  async goto(url: string): Promise<{ status: number; url: string }> {
    // `page.goto(url, opts)` navigates the tab:
    // - `waitUntil: "domcontentloaded"` resolves once HTML is parsed (faster and less flaky than waiting for all third-party pixels)
    // - `timeout: 30_000` aborts navigation after 30s if the target server hangs
    const res = await this.page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    // Best-effort wait up to 5s for SPAs to finish initial XHR/fetch calls; `.catch(() => {})` ignores timeout on apps with long-polling/WebSockets.
    await this.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { status: res?.status() ?? 0, url: this.page.url() };
  }

  async snapshot(): Promise<DiscoveredPage> {
    const url: string = this.page.url();
    const title: string = await this.page.title();
    // `page.evaluate(fn)` serializes `fn`, executes it *inside* the browser's DOM sandbox, and returns JSON-serializable results back to Node.js.
    const raw = await this.page.evaluate(() => {
      // Queries all interactive HTML elements and ARIA widget roles in document order.
      const els = Array.from(
        document.querySelectorAll(
          "a, button, input, select, textarea, [role=button], [role=link], [role=tab]",
        ),
      );
      const seen = new Set<string>();
      const out: any[] = [];
      for (const el of els) {
        const e = el as HTMLElement;
        // Priority order for human-readable element name: `data-testid` > `name` > `aria-label` > `placeholder` > visible text > tag name.
        const name =
          e.getAttribute("data-testid") ||
          e.getAttribute("name") ||
          e.getAttribute("aria-label") ||
          (e as HTMLInputElement).placeholder ||
          e.textContent?.trim().slice(0, 40) ||
          e.tagName.toLowerCase();
        // Skip unnamed or duplicate-named elements so the prompt stays compact.
        if (!name || seen.has(name)) continue;
        seen.add(name);
        // Builds a ranked fallback list of Playwright selectors from most resilient (`data-testid`) to bare tag name.
        const selectors: string[] = [];
        if (e.getAttribute("data-testid"))
          selectors.push(`[data-testid="${e.getAttribute("data-testid")}"]`);
        if (e.getAttribute("name")) selectors.push(`[name="${e.getAttribute("name")}"]`);
        if (e.getAttribute("aria-label"))
          selectors.push(`[aria-label="${e.getAttribute("aria-label")}"]`);
        const text = e.textContent?.trim().slice(0, 40);
        if (text && (e.tagName === "BUTTON" || e.tagName === "A"))
          selectors.push(`text=${text}`);
        selectors.push(e.tagName.toLowerCase());
        out.push({
          name,
          selectors,
          tag: e.tagName.toLowerCase(),
          role: e.getAttribute("role") ?? undefined,
          label: e.getAttribute("aria-label") ?? undefined,
          placeholder: (e as HTMLInputElement).placeholder ?? undefined,
          fillable: ["input", "textarea", "select"].includes(e.tagName.toLowerCase()),
          clickable: ["button", "a"].includes(e.tagName.toLowerCase()) ||
            e.getAttribute("role") === "button",
          required: (e as HTMLInputElement).required ?? undefined,
          inputType: (e as HTMLInputElement).type ?? undefined,
        });
      }
      // Collects all absolute `http(s)` `<a href>` URLs (browser resolves relative `href`s onto `HTMLAnchorElement.href` automatically).
      const links = Array.from(document.querySelectorAll("a[href]"))
        .map((a) => (a as HTMLAnchorElement).href)
        .filter((h) => h.startsWith("http"));
      return { els: out, links };
    });

    // Drops same-page `#fragment` links and caps outgoing links at 200 to prevent crawl queue bloat on link-heavy pages.
    const links: string[] = raw.links
      .filter((l: string) => !l.includes("#"))
      .slice(0, 200);

    const screenshotDir = this.opts.screenshotDir;
    let screenshot: string | undefined;
    if (screenshotDir) {
      // Regex `/[^a-z0-9]/gi` replaces any non-alphanumeric URL char with `_` to build a safe filename (capped at 80 chars).
      const safe = url.replace(/[^a-z0-9]/gi, "_").slice(0, 80);
      screenshot = `${screenshotDir}/${safe}.png`;
      await this.screenshot(screenshot).catch(() => undefined);
    }

    return {
      id: url,
      url,
      title,
      role: guessRole(url, title),
      elements: raw.els as DiscoveredElement[],
      // Shallow copy `[...this.net]` snapshots the network log without aliasing the mutable array.
      network: [...this.net],
      links,
      screenshot,
      discoveredAt: new Date().toISOString(),
    };
  }

  async click(selector: string): Promise<void> {
    // `.locator(selector).first().click({ timeout: 10_000 })` avoids strict-mode errors when multiple matches exist and fails fast after 10s.
    await this.page.locator(selector).first().click({ timeout: 10_000 });
  }

  async fill(selector: string, value: string): Promise<void> {
    // `.fill(...)` clears the input and types `value` atomically, waiting up to 10s for the element to become visible/editable.
    await this.page.locator(selector).first().fill(value, { timeout: 10_000 });
  }

  async screenshot(path: string): Promise<void> {
    // `fullPage: true` stitches the entire scrollable document rather than only the 1440x900 viewport.
    await this.page.screenshot({ path, fullPage: true });
  }

  network(): NetworkObservation[] {
    return [...this.net];
  }

  async close(): Promise<void> {
    // Swallows close errors so cleanup never masks an earlier test/crawl error.
    await this.context?.close().catch(() => {});
    await this.browser?.close().catch(() => {});
  }
}

/** Heuristic page-role classifier — used when the LLM is offline. */
export function guessRole(url: string, title: string): string {
  const s = `${url} ${title}`.toLowerCase();
  // Case-sensitive regexes (safe because `s` is already lowercased) classify common web app page archetypes.
  if (/login|signin|sign-in|auth/.test(s)) return "auth";
  if (/register|signup|sign-up/.test(s)) return "registration";
  if (/dashboard|home|overview/.test(s)) return "dashboard";
  if (/checkout|cart|payment/.test(s)) return "checkout";
  if (/search|results/.test(s)) return "search";
  if (/profile|account|settings/.test(s)) return "account";
  if (/admin/.test(s)) return "admin";
  if (/docs|help|faq/.test(s)) return "docs";
  return "generic";
}
