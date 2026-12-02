# Concepts Explained — VigilAgent Glossary

Running ledger of every non-baseline language construct, library/framework primitive, design pattern, and domain concept explained in full across the codebase, with the `file:line` of its first occurrence.

| Concept / Symbol | Category | First Occurrence |
|---|---|---|
| TypeScript `export type` union types | TypeScript | `packages/core/src/types.ts` (line 10) |
| TypeScript `export interface` & optional properties (`?:`) | TypeScript | `packages/core/src/types.ts` (line 21) |
| `Record<K, V>` utility type | TypeScript | `packages/core/src/types.ts` (line 138) |
| Discriminated union (`TestStep`) | TypeScript | `packages/core/src/types.ts` (line 73) |
| Numeric separators (`600_000`) & `DEFAULT_CONFIG` | TypeScript / Config | `packages/core/src/types.ts` (line 248) |
| ESM `.js` extension in TypeScript imports | TypeScript / Node ESM | `packages/core/src/index.ts` (line 2) |
| Barrel file (`index.ts`) re-exports (`export *` / `export type`) | TypeScript / Architecture | `packages/core/src/index.ts` (line 2) |
| `import type` (type-only import) | TypeScript | `packages/core/src/llm/provider.ts` (line 2) |
| `readonly` class/interface field | TypeScript | `packages/core/src/llm/provider.ts` (line 22) |
| `implements` interface contract | TypeScript | `packages/core/src/llm/provider.ts` (line 34) |
| Optional chaining (`?.`) & nullish coalescing (`??`) | JS / TS | `packages/core/src/llm/provider.ts` (line 42) |
| Indexed-access type (`SwarmConfig["llm"]["provider"]`) | TypeScript | `packages/core/src/llm/provider.ts` (line 63) |
| Constructor parameter property (`private config`) | TypeScript | `packages/core/src/llm/provider.ts` (line 97) |
| Dynamic `import()` for lazy-loading optional SDKs | JS / ESM | `packages/core/src/llm/provider.ts` (line 107) |
| `fetch` + `AbortSignal.timeout()` + `encodeURIComponent()` | Web/Node API | `packages/core/src/llm/provider.ts` (line 146) |
| `Set` for O(1) membership checks | JavaScript | `packages/core/src/llm/prompts.ts` (line 142) |
| `node:crypto` `createHash("sha1")` & feature hashing (`HashEmbedder`) | Node / ML | `packages/core/src/memory/store.ts` (line 2, 33) |
| Bitwise UUIDv5 formatting (`stableUuid`) | Bitwise / Qdrant | `packages/core/src/memory/store.ts` (line 63) |
| `Map` deduplication & `VectorStore` adapter pattern (`Embedded` vs `Qdrant`) | Architecture / DS | `packages/core/src/memory/store.ts` (line 86, 128) |
| `get` accessor & `clamp()` normalization | JS / Math | `packages/core/src/memory/memory.ts` (line 35, 160) |
| Playwright `chromium.launch` / `newContext` / `page.evaluate` | Browser Automation | `packages/core/src/tools/browser.ts` (line 42, 46, 82) |
| Playwright `locator().first()` & `fullPage` screenshots | Browser Automation | `packages/core/src/tools/browser.ts` (line 162, 171) |
| `AbortController` + `try/finally` timer cleanup | JS / Fetch | `packages/core/src/tools/api.ts` (line 30, 33) |
| `URLSearchParams` query-string encoding | Web/Node API | `packages/core/src/tools/openapi.ts` (line 90) |
| `pg.Pool` read-only SQL guard & `NoopDbTool` null-object pattern | Database / Pattern | `packages/core/src/tools/db.ts` (line 42, 50, 69) |
| `as const` literal narrowing & non-null assertion (`!`) | TypeScript | `packages/core/src/tools/issue-tracker.ts` (line 13, 141) |
| `Buffer.from(...).toString("base64")` & Composite pattern | Node / Pattern | `packages/core/src/tools/issue-tracker.ts` (line 86, 121) |
| Multi-signal heuristic locator healing (`healLocator`) | Self-Heal | `packages/core/src/selfheal/locator-healer.ts` (line 37) |
| Lazy TTL eviction & `Object.fromEntries` (`QuarantineManager`) | Self-Heal / JS | `packages/core/src/selfheal/quarantine.ts` (line 50, 77) |
| JUnit XML generation & `escapeXml` | CI / Reporting | `packages/core/src/report/markdown.ts` (line 146, 179) |
| Code generation with `JSON.stringify` quoting (`renderPlaywright`) | Codegen | `packages/core/src/report/render-playwright.ts` (line 26) |
| `Partial<SwarmState>` patch contract & `BudgetGuard` | Architecture / TS | `packages/core/src/agents/base.ts` (line 28, 33) |
| Generic `askJson<T>` & fence-stripping `extractJson` | TypeScript / LLM | `packages/core/src/agents/base.ts` (line 58, 77) |
| BFS crawl queue & `new URL(url).origin` same-origin guard | Algorithms / Web | `packages/core/src/agents/explorer.ts` (line 42, 100) |
| Async sleep (`new Promise(r => setTimeout(r, ms))`) & retry backoff | JS / Async | `packages/core/src/agents/executor.ts` (line 162, 190) |
| `Math.imul(31, h) | 0` 32-bit string hash | JS / Bitwise | `packages/core/src/agents/security.ts` (line 146) |
| `Buffer.byteLength` & median (`p50`) latency sampling | Node / Perf | `packages/core/src/agents/performance.ts` (line 58, 102) |
| Base-36 timestamp IDs (`Date.now().toString(36)`) & `mergeState` | JS / State | `packages/core/src/graph/swarm-graph.ts` (line 75, 155) |
| LangGraph `StateGraph` & `Annotation.Root` reducers | LangGraph | `packages/core/src/graph/langgraph-adapter.ts` (line 20, 52) |
| `commander` CLI builder (`isDefault`, `--no-dry-run`) & `process.exitCode` | CLI / Node | `packages/cli/src/index.ts` (line 30, 45, 76) |
| `Awaited<ReturnType<...>>` utility type | TypeScript | `packages/cli/src/index.ts` (line 185) |
| `express()` middleware, `import.meta.url` -> `__dirname`, & `202 Accepted` | Express / ESM | `apps/api/src/server.ts` (line 36, 40, 121) |
| Playwright `defineConfig` (`forbidOnly`, `projects`, `webServer`) | Playwright | `playwright.config.ts` (line 12, 31, 41) |
