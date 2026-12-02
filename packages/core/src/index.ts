// Barrel file (`index.ts`): re-exports the public API of `@vigilagent/core` so consumers (`cli`, `api`, `tests`)
// import from `"@vigilagent/core"` instead of reaching into internal subpaths.
// Notice the `.js` extensions on relative imports: in Node.js ESM with TypeScript (`moduleResolution: "NodeNext"`),
// TypeScript requires `.js` in import specifiers because it does NOT rewrite extensions when emitting `.js` files.

// `export *` re-exports all named runtime values AND types from `types.ts` (since `types.ts` is all types/interfaces + `DEFAULT_CONFIG`).
export * from "./types.js";
// Named re-exports make the public surface explicit and allow tree-shaking bundlers to drop unused modules.
export { SwarmGraph, mergeState } from "./graph/swarm-graph.js";
// Re-exports LLM provider factory, offline mock, and env-inference helpers.
export {
  createProvider,
  MockProvider,
  inferProviderFromEnv,
  defaultModelFor,
} from "./llm/provider.js";
// `export type` tells TypeScript to strip these exports completely in the compiled JS (prevents runtime errors when exporting interfaces/types under `isolatedModules`).
export type {
  LLMProvider,
  LLMProviderName,
  ChatMessage,
  CompletionResult,
} from "./llm/provider.js";
export { SwarmMemory } from "./memory/memory.js";
export {
  EmbeddedVectorStore,
  QdrantVectorStore,
  HashEmbedder,
  createVectorStore,
  cosine,
  stableUuid,
} from "./memory/store.js";
// Same `export type` pattern as line 18: exports only compile-time shapes from `./memory/store.js`.
export type { VectorStore, MemoryDoc, MemoryHit } from "./memory/store.js";

// Re-exports all seven specialized agent classes plus the shared `BaseAgent` utilities.
export { ExplorerAgent } from "./agents/explorer.js";
export { TestGeneratorAgent } from "./agents/test-generator.js";
export { ExecutorAgent } from "./agents/executor.js";
export { TriageAgent, buildBug } from "./agents/triage.js";
export { SecurityAgent, checkHeaders } from "./agents/security.js";
export { PerformanceAgent } from "./agents/performance.js";
export { ReporterAgent } from "./agents/reporter.js";
export { BudgetGuard, askJson, extractJson } from "./agents/base.js";
// Same `export type` pattern as line 18: exports `Agent` and `AgentContext` interfaces.
export type { Agent, AgentContext } from "./agents/base.js";

// Re-exports the tool layer (browser, HTTP, DB, issue trackers, OpenAPI parser).
export { PlaywrightBrowserTool, guessRole } from "./tools/browser.js";
export { HttpApiTool } from "./tools/api.js";
export { PostgresDbTool, NoopDbTool, createDbTool } from "./tools/db.js";
export {
  LocalIssueTracker,
  GitHubIssueTracker,
  JiraIssueTracker,
  CompositeIssueTracker,
  createIssueTracker,
  renderMarkdown,
} from "./tools/issue-tracker.js";
// Same `export type` pattern as line 18: exports the `IssueTracker` interface.
export type { IssueTracker } from "./tools/issue-tracker.js";
export { loadOpenApi, extractEndpoints, buildRequest, sampleFor } from "./tools/openapi.js";

// Re-exports self-healing and quarantine helpers.
export { healLocator, toHealRecord } from "./selfheal/locator-healer.js";
export { QuarantineManager } from "./selfheal/quarantine.js";

// Re-exports report renderers and disk artifact writer.
export { renderRunReport, renderJUnit } from "./report/markdown.js";
export { writeRunArtifacts } from "./report/writer.js";
export { renderPlaywright, absolutize } from "./report/render-playwright.js";
