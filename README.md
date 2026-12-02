# VigilAgent

**An autonomous multi-agent QA system that explores web apps & OpenAPI specs, generates Playwright tests, executes them with self-healing locators, triages failures, audits security & performance, and writes bug reports.**

[![license](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![typescript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)
[![playwright](https://img.shields.io/badge/Playwright-1.49-2EAD33.svg)](https://playwright.dev)

---

## How it works

VigilAgent runs 7 specialized agents sequentially over a shared `SwarmState` via [SwarmGraph](packages/core/src/graph/swarm-graph.ts):

```
Target URL / OpenAPI Spec
  │
  ▼
[1. Explorer] ──▶ [2. Test Generator] ──▶ [3. Executor (Playwright + Self-Heal)]
                                                        │
                                                        ▼
[7. Reporter] ◀── [6. Performance] ◀── [5. Security] ◀── [4. Triage]
  │
  └──▶ report.md · junit.xml · state.json · bugs/*.md · tests/*.spec.ts
```

1. **Explorer** (`packages/core/src/agents/explorer.ts`) — Crawls same-origin pages with Playwright Chromium, snapshots interactive DOM elements, and classifies page roles.
2. **Test Generator** (`packages/core/src/agents/test-generator.ts`) — Derives intents, uses the LLM to generate Playwright UI steps (or deterministically builds API contract tests from OpenAPI), and deduplicates against vector memory.
3. **Executor** (`packages/core/src/agents/executor.ts`) — Runs UI & API tests, retries transient failures, auto-heals broken selectors (`healLocator`), and quarantines repeated flakes (`QuarantineManager`).
4. **Triage** (`packages/core/src/agents/triage.ts`) — Classifies failures (`product-bug`, `test-bug`, `flaky`, `environment`, `unknown`) with confidence scores and builds fingerprinted `BugReport`s.
5. **Security** (`packages/core/src/agents/security.ts`) — Audits HTTP security headers (CSP, HSTS, X-Frame-Options, CORS, server version leaks) and runs optional LLM body analysis.
6. **Performance** (`packages/core/src/agents/performance.ts`) — Measures median TTFB, payload size, and network request counts against configurable budgets.
7. **Reporter** (`packages/core/src/agents/reporter.ts`) — Detects coverage gaps, files bugs (local Markdown by default, or Jira/GitHub), and outputs `report.md` + `junit.xml`.

---

## Tech Stack

- **LLM:** Google **Gemini** free tier (`GEMINI_API_KEY`, default `gemini-3.5-flash-lite`) via REST, plus OpenAI (`OPENAI_API_KEY` / `OPENAI_BASE_URL`), Anthropic (`ANTHROPIC_API_KEY`), or zero-key `--offline` mock mode.
- **Browser & Tests:** Playwright (headless Chromium) + Node.js 20+ / TypeScript.
- **Memory & Dedup:** Built-in `EmbeddedVectorStore` + deterministic `HashEmbedder` (no external DB required; optional Qdrant via `QDRANT_URL`).
- **Control Plane:** Express HTTP API (`apps/api/src/server.ts`) + single-page live dashboard (`apps/web/index.html`).
- **Orchestration:** Dependency-free `SwarmGraph` (optional LangGraph schema adapter in `packages/core/src/graph/langgraph-adapter.ts`).

---

## Quick Start

### 1. Install & Build
```bash
npm install
npm run build
npx playwright install chromium
```

### 2. Configure `.env`
```bash
cp .env.example .env
```
Add your free Google AI Studio key in `.env`:
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
```
*(Leave `QDRANT_URL` and `DATABASE_URL` commented out to use the built-in in-memory defaults, or pass `--offline` to run with zero API keys.)*

### 3. Run Against the Demo App

Start the deliberately-flawed demo app (`http://localhost:4318`) in Terminal 1:
```bash
npx tsx examples/demo-app/server.ts
```

**Option A — Web Dashboard (`http://localhost:4317`):**
```bash
npm run api
```
Open **http://localhost:4317**, enter `http://localhost:4318`, and click **Start swarm**.

**Option B — CLI:**
```bash
npm run swarm -- run http://localhost:4318 --max-pages 5 --max-tests 8
```

Artifacts are written to `./vigilagent-out/` (`report.md`, `junit.xml`, `state.json`, `bugs/*.md`, `tests/*.spec.ts`).

---

## CLI Options

```bash
npm run swarm -- run <target> [options]

  --openapi            Treat target as a JSON OpenAPI spec
  --both               Explore both web UI and OpenAPI spec
  --base-url <url>     Base URL for relative links / API paths
  --max-pages <n>      Max pages to crawl (default: 25)
  --max-tests <n>      Max tests to generate (default: 80)
  --llm <provider>     gemini | openai | anthropic | mock
  --model <name>       Override model name
  --offline            Use deterministic mock LLM (no API keys)
  --headed             Show browser window during crawl/execution
  --no-dry-run         Actually file issues to Jira/GitHub
```

---

## Configuration (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | — | Free-tier Google Gemini API key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID |
| `OPENAI_API_KEY` | — | OpenAI (or OpenAI-compatible) API key |
| `OPENAI_BASE_URL` | — | Custom base URL (e.g. Groq, OpenRouter, Ollama) |
| `ANTHROPIC_API_KEY` | — | Anthropic Claude API key |
| `QA_LLM_PROVIDER` | auto-detected | Force `gemini` \| `openai` \| `anthropic` \| `mock` |
| `QDRANT_URL` | embedded | Optional Qdrant URL for persistent vector memory |
| `PORT` | `4317` | Control-plane API & dashboard port |
| `QA_TTFB_BUDGET_MS` | `800` | Median TTFB budget (ms) |

---

## Project Structure

```
├── apps/
│   ├── api/                 # Express control-plane API (port 4317)
│   └── web/                 # Live dashboard UI (index.html)
├── packages/
│   ├── core/                # SwarmGraph, 7 agents, LLM/memory/tools/self-heal/reporters
│   └── cli/                 # CLI entrypoint
├── examples/demo-app/       # Sample buggy Express app + OpenAPI spec (port 4318)
├── docs/                    # ARCHITECTURE.md & AGENTS.md
└── concepts-explained.md    # Line-by-line learning glossary
```

License: [Apache-2.0](LICENSE)
# VIGIL-QA
