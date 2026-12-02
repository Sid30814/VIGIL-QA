// Same `import type` pattern as `provider.ts`: imports only compile-time interfaces for prompt builder signatures.
import type { DiscoveredPage, GeneratedTest, TestResult } from "../types.js";

// System prompt for `ExplorerAgent`: instructs the LLM to rank interactive DOM elements by bug-finding value and return strict JSON.
export const PLANNER_SYSTEM = `You are the Explorer agent inside VigilAgent.
You are given the DOM summary of a web page. Decide which interactive elements
are worth exercising to uncover bugs, and give each element a short, stable name.

Rules:
- Prefer elements that mutate state: forms, submit buttons, filters, nav.
- Ignore purely decorative links and cookie banners unless they block flow.
- If the page looks like a login, say so and list credential fields first.
- Return STRICT JSON. No prose, no markdown fences.`;

// Builds the user prompt for `ExplorerAgent` from a single `DiscoveredPage` snapshot.
export function explorerPrompt(page: DiscoveredPage): string {
  // `.slice(0, 40)` caps the element list at 40 items so large DOMs don't blow up the LLM context window or token budget.
  const els = page.elements
    .slice(0, 40)
    .map(
      (e) =>
        `- ${e.tag}${e.role ? `[role=${e.role}]` : ""} name="${e.name}" label="${e.label ?? ""}" placeholder="${e.placeholder ?? ""}" fillable=${e.fillable} clickable=${e.clickable}`,
    )
    .join("\n");
  return `URL: ${page.url}
Title: ${page.title}
Guessed role: ${page.role}

Elements:
${els || "(none)"}

Return JSON: { "role": string, "priorityElements": string[], "notes": string }`;
}

// System prompt for `TestGeneratorAgent`: enforces deterministic, independent, role-first Playwright test specs in JSON.
export const GENERATOR_SYSTEM = `You are the Test Generator agent inside VigilAgent.
You write Playwright tests in TypeScript that are:
- Deterministic and independent (no shared state between tests).
- Assertion-rich but not brittle (prefer role/text locators over CSS).
- Small: one behaviour per test.

Return STRICT JSON only.`;

// Builds the user prompt asking the LLM to turn one `(page, intent)` pair into `input.count` concrete `TestStep` sequences.
export function generatorPrompt(input: {
  page: DiscoveredPage;
  intent: string;
  count: number;
}): string {
  return `Page: ${input.page.url} (${input.page.title})
Intent to cover: ${input.intent}
Produce ${input.count} test case(s).

Return JSON array where each item is:
{
  "title": string,
  "kind": "ui",
  "intent": string,
  "steps": [
    { "action": "goto", "url": string },
    { "action": "click", "selector": string },
    { "action": "fill", "selector": string, "value": string },
    { "action": "expect", "assertion": string }
  ],
  "expected": string,
  "tags": string[],
  "priority": "P0" | "P1" | "P2"
}`;
}

// System prompt for `TriageAgent`: defines the 5-way failure taxonomy (`product-bug` vs `test-bug` vs `flaky` vs `environment` vs `unknown`).
export const TRIAGE_SYSTEM = `You are the Triage agent inside VigilAgent.
You receive a failed test plus its captured signals (console, network, stack).
Classify the failure and justify it with concrete evidence.

Classifications:
- product-bug: the application is wrong.
- test-bug: the test is wrong / asserted the wrong thing.
- flaky: non-deterministic, timing or ordering dependent.
- environment: infra, DNS, missing service, auth expiry.
- unknown: not enough evidence.

Return STRICT JSON only.`;

// Formats a failed `TestResult` (plus its original `GeneratedTest` intent) into a structured prompt for root-cause classification.
// Note: stack traces are truncated to 12 lines so deep framework frames don't crowd out the console/network signals below.
export function triagePrompt(result: TestResult, test?: GeneratedTest): string {
  const signals = (result.signals ?? [])
    .map((s) => `  [${s.kind}/${s.level ?? "-"}] ${s.message}`)
    .join("\n");
  return `Test: ${result.title}
Status: ${result.status} (attempts=${result.attempts}, ${result.durationMs}ms)
Error: ${result.error ?? "(none)"}
Stack:
${(result.stack ?? "").split("\n").slice(0, 12).join("\n")}
Failed selector: ${result.failedSelector ?? "(none)"}
Signals:
${signals || "(none)"}
Original intent: ${test?.intent ?? "(unknown)"}

Return JSON: {
  "classification": "...",
  "confidence": 0..1,
  "rootCause": string,
  "evidence": string[],
  "reproducible": boolean,
  "recommendation": string
}`;
}

// System prompt for `SecurityAgent`: instructs the LLM to act as an evidence-grounded AppSec reviewer (no hallucinated vulnerabilities).
export const SECURITY_SYSTEM = `You are the Security agent inside VigilAgent.
Reason about HTTP responses and DOM for common web weaknesses.
Only report findings you can back with the evidence provided. Never invent
vulnerabilities. Return STRICT JSON only.`;

// Builds the security review prompt from an endpoint's response headers (pretty-printed JSON) and the first 2000 chars of its body.
export function securityPrompt(input: {
  url: string;
  headers: Record<string, string>;
  bodySnippet: string;
}): string {
  return `URL: ${input.url}
Response headers:
${JSON.stringify(input.headers, null, 2)}
Body snippet:
${input.bodySnippet.slice(0, 2000)}

Return JSON array of {
  "title": string,
  "category": "xss"|"sqli"|"csrf"|"authz"|"secrets"|"headers"|"cors"|"other",
  "severity": "blocker"|"critical"|"major"|"minor"|"trivial",
  "evidence": string,
  "remediation": string,
  "cwe": string
}`;
}

// System prompt for `ReporterAgent`'s coverage-gap analysis: identifies explored pages that have no corresponding generated tests.
export const COVERAGE_SYSTEM = `You are the Reporter agent inside VigilAgent.
Given the list of pages explored and tests generated, identify coverage gaps —
user journeys or pages that were discovered but not exercised.
Return STRICT JSON only.`;

// Computes the set difference (`pages` minus `tests.origin`) and asks the LLM to summarize high-value untested flows.
export function coveragePrompt(input: {
  pages: DiscoveredPage[];
  tests: GeneratedTest[];
}): string {
  // `Set` gives O(1) membership lookup when filtering `input.pages` against tested origin URLs.
  const tested = new Set(input.tests.map((t) => t.origin));
  const untested = input.pages.filter((p) => !tested.has(p.url));
  return `Explored pages (${input.pages.length}), tested origins (${tested.size}).
Untested pages:
${untested.map((p) => `- ${p.url} (${p.role})`).join("\n") || "(none)"}

Return JSON array of {
  "area": string,
  "description": string,
  "confidence": 0..1,
  "suggestion": string
}`;
}
