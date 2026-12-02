// `defineConfig` provides typed autocomplete for Playwright Test; `devices` supplies preset browser/viewport profiles.
import { defineConfig, devices } from "@playwright/test";

/**
 * Config for running VigilAgent's *own* regression suite (tests/regression and
 * tests/e2e). Generated app tests written by the swarm live under
 * `vigilagent-out/tests` and can be run with `--config` pointing here.
 */
export default defineConfig({
  testDir: "./tests",
  // Runs test files in parallel across worker processes for speed.
  fullyParallel: true,
  // `!!process.env.CI` coerces truthy CI env var to boolean; fails the build if someone accidentally left `test.only(...)` committed.
  forbidOnly: !!process.env.CI,
  // Retry once on CI to surface flaky tests; fail fast locally (`0` retries).
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  // Emits GitHub Actions annotations + JUnit XML in CI, or a clean terminal list locally.
  reporter: process.env.CI
    ? [["github"], ["junit", { outputFile: "test-results/junit.xml" }]]
    : [["list"]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: process.env.QA_BASE_URL ?? "http://localhost:4318",
    // Retains traces, failure screenshots, and videos only when a test fails so disk usage stays small.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  // Splits tests into headless API/unit specs (`*.api.spec.ts`) and Chromium browser specs (`*.ui.spec.ts`).
  projects: [
    {
      name: "api",
      testMatch: /.*\.api\.spec\.ts/,
      use: { baseURL: process.env.QA_BASE_URL ?? "http://localhost:4318" },
    },
    {
      name: "chromium",
      testMatch: /.*\.ui\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Auto-starts the demo app unless `QA_BASE_URL` points at an already-running server.
  // Note: `examples/demo-app` is not in `package.json` workspaces, so this command fails unless run via `tsx examples/demo-app/server.ts`.
  webServer: process.env.QA_BASE_URL
    ? undefined
    : {
        command: "npm run --workspace examples/demo-app start",
        url: "http://localhost:4318/health",
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      },
});
