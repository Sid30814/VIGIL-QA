/**
 * VigilAgent shared domain types.
 *
 * These types are the contract between every agent, tool, and reporter in the
 * swarm. Keeping them in one file is deliberate: the state graph is typed
 * against `SwarmState`, and every node reads from / writes to that state.
 */

// TypeScript `export type` creates a named type alias visible to other modules; here it is a string-literal union,
// meaning a variable of type `AgentRole` can ONLY hold one of these exact seven strings (checked at compile time,
// erased completely at runtime — unlike an `enum`, it emits zero JavaScript code and works seamlessly with JSON).
export type AgentRole =
  | "explorer"
  | "test-generator"
  | "executor"
  | "triage"
  | "security"
  | "performance"
  | "reporter";

// `export interface` defines the compile-time shape of an object; unlike `class`, interfaces exist only in TypeScript
// for type-checking and allow declaration merging, making them the idiomatic choice for plain data records in `SwarmState`.
export interface DiscoveredPage {
  id: string;
  url: string;
  title: string;
  role: string;
  // `DiscoveredElement[]` means an array whose elements must each conform to the `DiscoveredElement` interface below.
  elements: DiscoveredElement[];
  // Network requests observed while loading/interacting with this page (used by security/triage/API correlation).
  network: NetworkObservation[];
  // Outgoing href links found on the page so the crawler knows which URLs to visit next.
  links: string[];
  // `?:` marks `screenshot` as optional (`string | undefined`) because headless crawls may skip capturing images or fail on a page.
  screenshot?: string;
  discoveredAt: string;
}

// Represents one interactive DOM element (button, input, link, etc.) scraped from a `DiscoveredPage`.
export interface DiscoveredElement {
  name: string;
  // Ordered list of candidate CSS/Playwright selectors (most stable first, e.g. `data-testid` before generic tag).
  selectors: string[];
  tag: string;
  // Optional ARIA role (e.g. `"button"`, `"textbox"`) — preferred over brittle CSS classes for Playwright locators.
  role?: string;
  label?: string;
  placeholder?: string;
  fillable: boolean;
  clickable: boolean;
  required?: boolean;
  inputType?: string;
}

// Captures a single HTTP/pageerror event observed by Playwright's network listener during page exploration or test execution.
export interface NetworkObservation {
  method: string;
  url: string;
  // Optional because failed/aborted requests or `PAGEERROR` events may have no HTTP status code.
  status?: number;
  contentType?: string;
  // `unknown` is TypeScript's type-safe top type (unlike `any`, you must narrow/check its type before reading properties on it).
  jsonShape?: unknown;
}

// Represents a single test case produced by `TestGeneratorAgent` (either via LLM for UI or deterministically from OpenAPI).
export interface GeneratedTest {
  id: string;
  title: string;
  // Inline string-literal union restricting `kind` to the four test categories supported by the executor and reporter.
  kind: "ui" | "api" | "security" | "performance";
  origin: string;
  intent: string;
  // Ordered sequence of `TestStep` actions rendered into Playwright code and executed by `ExecutorAgent`.
  steps: TestStep[];
  expected: string;
  tags: string[];
  // Priority tiers (`P0` = critical path, `P1` = standard, `P2` = nice-to-have) used for sorting/reporting.
  priority: "P0" | "P1" | "P2";
  // Optional generated Playwright TypeScript source code (`renderPlaywright` populates this after normalization).
  code?: string;
  // Optional SHA-1 hash of test intent/steps used to deduplicate tests across runs in `SwarmMemory`.
  fingerprint?: string;
}

// Discriminated union: every member shares a literal `action` tag (`"goto"`, `"click"`, etc.) so TypeScript
// automatically narrows the remaining fields inside a `switch (step.action)` without manual type casts.
export type TestStep =
  | { action: "goto"; url: string }
  | { action: "click"; selector: string; description?: string }
  | { action: "fill"; selector: string; value: string; description?: string }
  | { action: "expect"; assertion: string; description?: string }
  | { action: "request"; method: string; url: string; body?: unknown }
  | { action: "wait"; ms: number }
  | { action: "custom"; code: string };

// Outcome of executing one `GeneratedTest` inside `ExecutorAgent`.
export interface TestResult {
  testId: string;
  title: string;
  // `"flaky"` means it failed then passed on retry; `"quarantined"` means `QuarantineManager` suppressed CI failure after repeated flakes.
  status: "passed" | "failed" | "flaky" | "skipped" | "quarantined";
  durationMs: number;
  error?: string;
  stack?: string;
  // Evidence files (screenshots, traces, logs) attached for triage and bug reports.
  artifacts: Artifact[];
  attempts: number;
  // Populated when a Playwright locator times out, triggering `healLocator` in `ExecutorAgent`.
  failedSelector?: string;
  // Runtime console/network/DOM signals collected during the test run to give `TriageAgent` root-cause context.
  signals?: RunSignal[];
}

// Reference to a generated evidence file on disk (used in both `TestResult` and `BugReport`).
export interface Artifact {
  kind: "screenshot" | "trace" | "video" | "log" | "har" | "json";
  path: string;
  description?: string;
}

// One diagnostic event (browser console log, HTTP 4xx/5xx, or DOM warning) recorded while a test ran.
export interface RunSignal {
  kind: "console" | "network" | "dom";
  level?: "error" | "warn" | "info";
  message: string;
  at: string;
}

// Classification produced by `TriageAgent` for each failed test so teams don't file bugs for flaky or infra issues.
export interface TriageVerdict {
  testId: string;
  classification:
    | "product-bug"
    | "test-bug"
    | "flaky"
    | "environment"
    | "unknown";
  // Numeric confidence between 0 and 1; `TriageAgent` only files a `BugReport` when `classification === "product-bug"` and confidence is high enough.
  confidence: number;
  rootCause: string;
  evidence: string[];
  reproducible: boolean;
  recommendation: string;
  quarantined?: boolean;
}

// Standard 5-level bug severity scale shared by `BugReport` and `SecurityFinding`.
export type Severity = "blocker" | "critical" | "major" | "minor" | "trivial";

// Structured bug payload sent to Jira, GitHub Issues, or local Markdown files via `IssueTracker`.
export interface BugReport {
  id: string;
  title: string;
  summary: string;
  severity: Severity;
  stepsToReproduce: string[];
  expected: string;
  actual: string;
  evidence: Artifact[];
  // `Record<string, string>` is TypeScript's built-in utility type for a dictionary/map object with `string` keys and `string` values
  // (cleaner and safer than `{ [key: string]: string }`).
  environment: Record<string, string>;
  target: "jira" | "github" | "local";
  // External ticket key/URL (e.g. `"QA-42"` or `"#12"`) filled after `IssueTracker.file()` succeeds.
  externalRef?: string;
  fingerprint: string;
  createdAt: string;
}

// Represents an untested area or missing flow identified by `ReporterAgent` at the end of a run.
export interface CoverageGap {
  area: string;
  description: string;
  confidence: number;
  suggestion: string;
}

// Represents one security issue detected by `SecurityAgent` (e.g., missing CSP/HSTS headers, reflected XSS, leaked secrets).
export interface SecurityFinding {
  id: string;
  title: string;
  category:
    | "xss"
    | "sqli"
    | "csrf"
    | "authz"
    | "secrets"
    | "headers"
    | "cors"
    | "other";
  severity: Severity;
  url: string;
  evidence: string;
  remediation: string;
  // Optional Common Weakness Enumeration ID (e.g. `"CWE-79"` for XSS) for security compliance mapping.
  cwe?: string;
}

// Represents one web performance measurement checked against a budget by `PerformanceAgent`.
export interface PerformanceFinding {
  id: string;
  url: string;
  metric: "ttfb" | "lcp" | "fcp" | "cls" | "tbt" | "request-count" | "payload";
  value: number;
  unit: string;
  budget: number;
  passed: boolean;
  recommendation: string;
}

// Top-level runtime configuration passed into `SwarmGraph` (constructed by CLI flags, API request body, or defaults).
export interface SwarmConfig {
  target: string;
  targetKind: "web" | "openapi" | "both";
  maxPages: number;
  maxTests: number;
  agents: AgentRole[];
  baseUrl?: string;
  headless: boolean;
  serial: boolean;
  // Number of consecutive flaky failures before `QuarantineManager` marks a test quarantined.
  flakeThreshold: number;
  // When true, external issue trackers (Jira/GitHub) return `dry-run://...` refs instead of creating real tickets.
  dryRun: boolean;
  outputDir: string;
  // Nested LLM configuration block; supports OpenAI, Anthropic, Google Gemini, or deterministic offline `mock`.
  llm: {
    provider: "openai" | "anthropic" | "gemini" | "mock";
    model: string;
    temperature: number;
    offline: boolean;
  };
  // Nested vector memory configuration: either external Qdrant (`qdrantUrl`) or in-process `EmbeddedVectorStore` (`embedded: true`).
  memory: {
    qdrantUrl?: string;
    collection: string;
    embedded: boolean;
  };
  // Hard caps enforced by `BudgetGuard` so runaway loops cannot burn unbounded LLM calls or tokens.
  budget: {
    maxLlmCalls: number;
    maxTokens: number;
  };
}

// Baseline configuration used whenever callers omit fields; `SwarmGraph.run()` spreads this first, then overrides with user config.
export const DEFAULT_CONFIG: SwarmConfig = {
  target: "http://localhost:3000",
  targetKind: "web",
  // Cap exploration at 25 pages by default so a crawl doesn't wander infinitely on large sites.
  maxPages: 25,
  // Cap generated tests at 80 so execution + LLM cost stay bounded for a single run.
  maxTests: 80,
  // Default pipeline order: explore -> generate -> execute -> triage -> security -> performance -> report.
  agents: [
    "explorer",
    "test-generator",
    "executor",
    "triage",
    "security",
    "performance",
    "reporter",
  ],
  headless: true,
  serial: false,
  // Quarantine after 2 consecutive flakes (balances catching real flakiness without hiding one-off glitches).
  flakeThreshold: 2,
  // Safe default: never post real Jira/GitHub issues unless the user explicitly opts out with `--no-dry-run` / `dryRun: false`.
  dryRun: true,
  outputDir: "./vigilagent-out",
  llm: {
    provider: "openai",
    model: "gpt-4o-mini",
    // Low temperature (0.2) keeps JSON outputs and test steps deterministic rather than creative.
    temperature: 0.2,
    offline: false,
  },
  memory: {
    collection: "vigilagent",
    // Embedded in-memory vector store requires zero external services (no Docker/Qdrant needed out of the box).
    embedded: true,
  },
  budget: {
    // 400 LLM calls max per run — enough for ~25 pages * multiple agents without risking an infinite loop.
    maxLlmCalls: 400,
    // `600_000` uses TypeScript/ES2021 numeric separators (`_`) for readability (identical to `600000` at runtime).
    maxTokens: 600_000,
  },
};

// Shared mutable-by-patch state object passed sequentially through every agent in `SwarmGraph`.
export interface SwarmState {
  config: SwarmConfig;
  pages: DiscoveredPage[];
  apiEndpoints: ApiEndpoint[];
  tests: GeneratedTest[];
  results: TestResult[];
  verdicts: TriageVerdict[];
  bugs: BugReport[];
  coverageGaps: CoverageGap[];
  securityFindings: SecurityFinding[];
  performanceFindings: PerformanceFinding[];
  log: AgentLogEntry[];
  feedback: FeedbackSignal[];
  usage: { llmCalls: number; tokens: number };
  errors: string[];
  phase: SwarmPhase;
  runId: string;
}

// Lifecycle phases tracked on `SwarmState.phase` so the dashboard and CLI know where the run is or if it failed.
export type SwarmPhase =
  | "init"
  | "exploring"
  | "generating"
  | "executing"
  | "triaging"
  | "security"
  | "performance"
  | "reporting"
  | "done"
  | "failed";

// One structured log line emitted via `AgentContext.log()` and streamed to the CLI / dashboard.
export interface AgentLogEntry {
  at: string;
  agent: AgentRole;
  message: string;
  level: "info" | "warn" | "error" | "debug";
  data?: unknown;
}

// Human or CI reinforcement signal stored in `SwarmMemory` to bias future test generation away from noisy areas.
export interface FeedbackSignal {
  target: string;
  weight: number;
  note: string;
  at: string;
}

// Normalized representation of one OpenAPI operation (path + HTTP method) parsed by `tools/openapi.ts`.
export interface ApiEndpoint {
  method: string;
  path: string;
  summary?: string;
  operationId?: string;
  // Array of inline parameter descriptors (`in` is `"path"`, `"query"`, `"header"`, or `"cookie"`).
  parameters: { name: string; in: string; required: boolean; schema?: unknown }[];
  requestBodySchema?: unknown;
  // Maps HTTP status codes (e.g. `"200"`, `"404"`) to their OpenAPI response description and optional JSON schema.
  responses: Record<string, { description?: string; schema?: unknown }>;
  tags: string[];
}

// Audit record produced by `selfheal/locator-healer.ts` whenever a broken selector is repaired mid-run.
export interface HealRecord {
  testId: string;
  brokenSelector: string;
  healedSelector: string;
  strategy: string;
  confidence: number;
  at: string;
}

// Persisted state for a flaky test tracked by `selfheal/quarantine.ts`.
export interface QuarantineRecord {
  testId: string;
  title: string;
  reason: string;
  flakeCount: number;
  quarantinedAt: string;
  expiresAt?: string;
}
