// `import type` imports `SwarmConfig` solely for compile-time type checking; TypeScript erases this line in emitted JS.
import type { SwarmConfig } from "../types.js";

// Represents one turn in a chat-completion prompt (`system` sets rules, `user` supplies data, `assistant` holds prior model replies).
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

// Normalized response returned by every `LLMProvider` implementation so agents don't care which backend ran.
export interface CompletionResult {
  text: string;
  tokens: number;
  model: string;
  // `true` when produced locally by `MockProvider` (no network/API cost); `false` for real LLM calls.
  synthetic: boolean;
}

// Strategy interface (`LLMProvider`): abstracts OpenAI, Gemini, Anthropic, and Mock behind one `complete()` contract.
export interface LLMProvider {
  // `readonly` prevents callers from mutating `provider.name` after construction.
  readonly name: string;
  // `async`/Promise-returning method; `opts?` lets callers override temperature, token cap, or request strict JSON mode per call.
  complete(
    messages: ChatMessage[],
    opts?: { temperature?: number; maxTokens?: number; json?: boolean },
  ): Promise<CompletionResult>;
}

/**
 * Deterministic "LLM" used when `config.llm.offline` is true or no API key
 * is present. It returns structured placeholders so the whole pipeline can
 * run in CI and on airplanes without burning tokens.
 */
// `implements LLMProvider` forces TypeScript to verify at compile time that `MockProvider` satisfies every member of `LLMProvider`.
export class MockProvider implements LLMProvider {
  readonly name = "mock";

  // `async` makes this method always return a `Promise<CompletionResult>` even though its body executes synchronously.
  async complete(
    messages: ChatMessage[],
    opts?: { json?: boolean },
  ): Promise<CompletionResult> {
    // Optional chaining (`?.`) safely reads `.content` when `messages` is empty, and nullish coalescing (`??`) falls back to `""` only for `null`/`undefined`.
    const last = messages[messages.length - 1]?.content ?? "";
    // Ternary: if the caller asked for JSON (`opts?.json`), synthesize a valid JSON string so `JSON.parse` downstream won't throw.
    const text = opts?.json
      ? JSON.stringify(this.synthesizeJson(last))
      : this.synthesizeText(last);
    // `Math.ceil(text.length / 4)` estimates token count using the ~4-chars-per-token rule of thumb for English/code.
    return { text, tokens: Math.ceil(text.length / 4), model: "mock", synthetic: true };
  }

  private synthesizeText(prompt: string): string {
    // `.find(...)` locates the first non-empty line in the prompt to echo back as a deterministic `[offline]` summary.
    const head = prompt.split("\n").find((l) => l.trim().length > 0) ?? "task";
    return `[offline] ${head.slice(0, 160)}`;
  }

  private synthesizeJson(prompt: string): unknown {
    // Regex `/array|list|\[/i` (case-insensitive `i`): checks if the prompt asks for a JSON array/list; returns `[]` if so, otherwise `{}` so `extractJson` always gets a valid container.
    if (/array|list|\[/i.test(prompt)) return [];
    return {};
  }
}

// Indexed-access type (`SwarmConfig["llm"]["provider"]`) extracts the exact union `"openai" | "anthropic" | "gemini" | "mock"` directly from `SwarmConfig` so it never drifts out of sync.
export type LLMProviderName = SwarmConfig["llm"]["provider"];

// Picks a sensible default model ID for the chosen provider, allowing env vars (`GEMINI_MODEL`, `OPENAI_MODEL`) to override without code changes.
export function defaultModelFor(provider: LLMProviderName): string {
  if (provider === "anthropic") return "claude-3-5-sonnet-20241022";
  // Uses `||` (logical OR) instead of `??` so an empty string `GEMINI_MODEL=""` in `.env` still falls back to `"gemini-3.5-flash-lite"`.
  if (provider === "gemini") return process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  if (provider === "openai") return process.env.OPENAI_MODEL || "gpt-4o-mini";
  return "mock";
}

// Auto-detects which LLM provider to use from environment variables when the caller didn't pass `--llm`.
export function inferProviderFromEnv(): LLMProviderName {
  // Explicit `QA_LLM_PROVIDER` env var wins over key-based auto-detection.
  const explicit = process.env.QA_LLM_PROVIDER as LLMProviderName | undefined;
  if (explicit) return explicit;
  // Prefer free-tier Gemini if either `GEMINI_API_KEY` or `GOOGLE_API_KEY` is set.
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return "gemini";
  // If only `ANTHROPIC_API_KEY` is set (and not `OPENAI_API_KEY`), pick Anthropic.
  if (process.env.ANTHROPIC_API_KEY && !process.env.OPENAI_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  // Safe zero-config fallback when no keys are present.
  return "mock";
}

// Factory function: returns `MockProvider` whenever offline mode is requested or the selected provider's API key is missing; otherwise returns `LazyProvider`.
export function createProvider(config: SwarmConfig): LLMProvider {
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const wantOffline =
    config.llm.offline ||
    (config.llm.provider === "openai" && !process.env.OPENAI_API_KEY) ||
    (config.llm.provider === "anthropic" && !process.env.ANTHROPIC_API_KEY) ||
    (config.llm.provider === "gemini" && !geminiKey);
  if (wantOffline) return new MockProvider();
  return new LazyProvider(config);
}

// Lazily loads/calls the real HTTP/SDK provider only when `complete()` is actually invoked (avoids importing heavy SDKs during `--offline` runs).
class LazyProvider implements LLMProvider {
  readonly name: string;
  // TypeScript parameter property (`private config: SwarmConfig`) both declares `this.config` and assigns the constructor argument automatically.
  constructor(private config: SwarmConfig) {
    this.name = config.llm.provider;
  }

  async complete(
    messages: ChatMessage[],
    opts?: { temperature?: number; maxTokens?: number; json?: boolean },
  ): Promise<CompletionResult> {
    if (this.config.llm.provider === "openai") {
      // Dynamic `import("openai")` loads the OpenAI SDK only when needed, keeping startup fast and avoiding unused-dependency errors in other modes.
      const { default: OpenAI } = await import("openai");
      // Instantiates the OpenAI client; optional `OPENAI_BASE_URL` lets users point it at any OpenAI-compatible server (Groq, OpenRouter, Ollama).
      const client = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: process.env.OPENAI_BASE_URL || undefined,
      });
      // Calls OpenAI's Chat Completions API:
      // - `model`: e.g. `"gpt-4o-mini"`
      // - `temperature`: per-call override or `config.llm.temperature` (0.2)
      // - `max_tokens`: optional output cap
      // - `response_format`: `{ type: "json_object" }` forces valid JSON when `opts?.json` is true
      const res = await client.chat.completions.create({
        model: this.config.llm.model,
        temperature: opts?.temperature ?? this.config.llm.temperature,
        max_tokens: opts?.maxTokens,
        response_format: opts?.json ? { type: "json_object" } : undefined,
        messages,
      });
      const text = res.choices[0]?.message?.content ?? "";
      return {
        text,
        tokens: res.usage?.total_tokens ?? Math.ceil(text.length / 4),
        model: this.config.llm.model,
        synthetic: false,
      };
    }

    if (this.config.llm.provider === "gemini") {
      const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
      const model = this.config.llm.model || defaultModelFor("gemini");
      // Gemini's REST API separates system instructions from conversation turns, so we extract all `role === "system"` messages into one string.
      const systemText = messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n");
      // Gemini uses `"model"` instead of `"assistant"` for model turns and wraps each turn's text in `{ parts: [{ text }] }`.
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));

      // Calls Google's Generative Language REST API (`v1beta/models/<model>:generateContent`) directly via Node 20's built-in `fetch`:
      // - `encodeURIComponent(model)` safely escapes any special characters in the model name
      // - `x-goog-api-key` header authenticates without putting the key in the URL query string
      // - `AbortSignal.timeout(45_000)` aborts stalled requests after 45s so an unresponsive model doesn't hang the swarm indefinitely
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: AbortSignal.timeout(45_000),
          // Object spread with conditional `...(cond ? { key: val } : {})` omits `systemInstruction` entirely when there is no system prompt.
          body: JSON.stringify({
            ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
            contents: contents.length ? contents : [{ role: "user", parts: [{ text: "" }] }],
            generationConfig: {
              temperature: opts?.temperature ?? this.config.llm.temperature,
              // `Math.max(..., 2048)` ensures enough output room when Gemini Flash models spend part of the budget on internal thinking tokens.
              maxOutputTokens: Math.max(opts?.maxTokens ?? 2048, 2048),
              // `responseMimeType: "application/json"` instructs Gemini to emit raw JSON without markdown code fences.
              ...(opts?.json ? { responseMimeType: "application/json" } : {}),
            },
          }),
        },
      );
      if (!res.ok) throw new Error(`gemini ${res.status}: ${await res.text()}`);
      // Type assertion (`as { ... }`) gives compile-time structure to the parsed JSON returned by `res.json()`.
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { totalTokenCount?: number };
      };
      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join("\n") ?? "";
      return {
        text,
        tokens: data.usageMetadata?.totalTokenCount ?? Math.ceil(text.length / 4),
        model,
        synthetic: false,
      };
    }

    if (this.config.llm.provider === "anthropic") {
      // Calls Anthropic's Messages REST API directly via `fetch` (avoids needing the `@anthropic-ai/sdk` runtime wrapper):
      // - `x-api-key` and `anthropic-version: "2023-06-01"` are required headers for Anthropic's HTTP API
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.config.llm.model,
          max_tokens: opts?.maxTokens ?? 2048,
          temperature: opts?.temperature ?? this.config.llm.temperature,
          // Anthropic takes a top-level `system` string rather than a `role: "system"` entry inside `messages`.
          system: messages.find((m) => m.role === "system")?.content,
          messages: messages
            .filter((m) => m.role !== "system")
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      if (!res.ok) throw new Error(`anthropic ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as {
        content: { text: string }[];
        usage?: { input_tokens: number; output_tokens: number };
      };
      const text = data.content.map((c) => c.text).join("\n");
      return {
        text,
        tokens:
          (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
        model: this.config.llm.model,
        synthetic: false,
      };
    }

    // Defensive fallback if an unknown provider name is ever passed at runtime.
    return new MockProvider().complete(messages, opts);
  }
}
