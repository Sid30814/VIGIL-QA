// Imports `createHash` from Node's built-in `node:crypto` module (`node:` prefix explicitly targets core built-ins, never npm packages).
import { createHash } from "node:crypto";
import type { SwarmConfig } from "../types.js";

// One document stored in vector memory (both text payload and its fixed-dimension numeric embedding vector).
export interface MemoryDoc {
  id: string;
  text: string;
  vector: number[];
  metadata: Record<string, unknown>;
}

// One similarity-search result returned by `VectorStore.search()` (`score` is cosine similarity in [-1, 1]).
export interface MemoryHit {
  id: string;
  text: string;
  score: number;
  metadata: Record<string, unknown>;
}

// Storage abstraction (`VectorStore`): allows `SwarmMemory` to swap seamlessly between in-process `EmbeddedVectorStore` and external `QdrantVectorStore`.
export interface VectorStore {
  readonly kind: string;
  upsert(docs: MemoryDoc[]): Promise<void>;
  search(
    vector: number[],
    limit: number,
    filter?: Record<string, unknown>,
  ): Promise<MemoryHit[]>;
  count(): Promise<number>;
  clear(): Promise<void>;
}

/** Deterministic hashing embedder — no network, stable across runs. */
// Feature-hashing ("hashing trick") embedder: maps arbitrary text into a fixed 256-dim vector locally in microseconds with zero API cost,
// trading semantic synonym understanding for zero-latency, deterministic token-overlap similarity.
export class HashEmbedder {
  // Default `dims = 256` balances collision rate against fast cosine-similarity loops in pure JS.
  constructor(private dims = 256) {}

  embed(text: string): number[] {
    // Allocates a zero-initialized `number[]` of length `this.dims`.
    const vec = new Array<number>(this.dims).fill(0);
    // Regex `/[a-z0-9_]+/g`: extracts lowercase alphanumeric/underscore tokens (`g` = global match all occurrences), ignoring punctuation.
    const tokens = text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
    for (const tok of tokens) {
      // SHA-1 digest of each token produces 20 deterministic bytes so identical tokens always hash to the same bucket across runs.
      const h = createHash("sha1").update(tok).digest();
      // `readUInt32BE(0) % this.dims` reads the first 4 bytes as an unsigned 32-bit big-endian int to pick the vector bucket index.
      const idx = h.readUInt32BE(0) % this.dims;
      // Uses byte 4's parity (`+1` or `-1` signed random projection) to reduce hash-collision bias between unrelated tokens.
      const sign = h[4]! % 2 === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign;
    }
    // L2-normalizes the vector so `cosine(a, b)` reduces to a plain dot product.
    return normalize(vec);
  }
}

// Scales `v` to unit length (`||v|| = 1`); `|| 1` guards against division by zero on an empty-text all-zero vector.
function normalize(v: number[]): number[] {
  const mag = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / mag);
}

// Dot product of two unit vectors equals cosine similarity (`1.0` = identical, `0` = orthogonal, `-1` = opposite).
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) dot += a[i]! * b[i]!;
  return dot;
}

// Deterministically converts any string ID (like `"page:123"`) into a RFC-4122-shaped UUIDv5 string because Qdrant rejects arbitrary non-UUID string point IDs.
export function stableUuid(input: string): string {
  const h = createHash("sha1").update(input).digest("hex");
  // Format as a UUIDv5-ish string; Qdrant accepts string ids but UUIDs are
  // friendlier to dashboards.
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    // Sets the UUID version nibble to `5`.
    `5${h.slice(13, 16)}`,
    // Bitwise `(n & 0x3) | 0x8` sets the RFC-4122 variant bits (`10xx` -> `8`, `9`, `a`, or `b`) on the 17th hex char.
    ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16) + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}

/**
 * In-process brute-force vector store. Used for tests, CI, and demos where
 * standing up Qdrant is overkill. The interface is identical to the Qdrant
 * adapter so swapping is a one-line config change.
 */
export class EmbeddedVectorStore implements VectorStore {
  readonly kind = "embedded";
  private docs: MemoryDoc[] = [];

  async upsert(docs: MemoryDoc[]): Promise<void> {
    // `Map` keyed by `d.id` deduplicates in O(n), ensuring re-upserting an existing ID overwrites the old document instead of duplicating it.
    const byId = new Map(this.docs.map((d) => [d.id, d]));
    for (const d of docs) byId.set(d.id, d);
    this.docs = [...byId.values()];
  }

  async search(
    vector: number[],
    limit: number,
    filter?: Record<string, unknown>,
  ): Promise<MemoryHit[]> {
    let pool = this.docs;
    if (filter) {
      // Exact-match metadata filtering (`Object.entries` + `.every`) mirrors Qdrant's `must` filter semantics.
      pool = pool.filter((d) =>
        Object.entries(filter).every(([k, v]) => d.metadata[k] === v),
      );
    }
    return pool
      .map((d) => ({
        id: d.id,
        text: d.text,
        score: cosine(vector, d.vector),
        metadata: d.metadata,
      }))
      // Sort descending by similarity score and keep the top `limit` hits.
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async count(): Promise<number> {
    return this.docs.length;
  }

  async clear(): Promise<void> {
    this.docs = [];
  }
}

/**
 * Qdrant adapter. Qdrant is the "real" backend; it is optional at runtime so
 * that `offline: true` demos work with zero infrastructure.
 */
// Qdrant is an open-source vector database (runs in Docker on port 6333) that persists embeddings and supports fast HNSW nearest-neighbor search across runs.
export class QdrantVectorStore implements VectorStore {
  readonly kind = "qdrant";
  private client: unknown;

  constructor(
    private url: string,
    private collection: string,
    private dims = 256,
  ) {}

  // Lazily connects to Qdrant and ensures the target collection exists on first use.
  private async getClient(): Promise<Record<string, CallableFunction>> {
    if (this.client) return this.client as Record<string, CallableFunction>;
    // Same dynamic `import()` pattern as `provider.ts`: loads `@qdrant/js-client-rest` only when Qdrant is actually configured.
    const { QdrantClient } = await import("@qdrant/js-client-rest");
    const c = new QdrantClient({ url: this.url });
    // Probe whether `this.collection` exists; if Qdrant throws (404), create it with cosine distance and `this.dims` dimensions.
    try {
      await c.getCollection(this.collection);
    } catch {
      await c.createCollection(this.collection, {
        vectors: { size: this.dims, distance: "Cosine" },
      });
    }
    this.client = c;
    return c as unknown as Record<string, CallableFunction>;
  }

  async upsert(docs: MemoryDoc[]): Promise<void> {
    const c = await this.getClient();
    // `wait: true` blocks until Qdrant commits the points to index so an immediate `search()` sees them.
    await c.upsert!(this.collection, {
      wait: true,
      points: docs.map((d) => ({
        id: stableUuid(d.id),
        vector: d.vector,
        payload: { text: d.text, ...d.metadata },
      })),
    });
  }

  async search(
    vector: number[],
    limit: number,
    filter?: Record<string, unknown>,
  ): Promise<MemoryHit[]> {
    const c = await this.getClient();
    // Translates flat `{ key: value }` filter into Qdrant's `{ must: [{ key, match: { value } }] }` query DSL.
    const must = filter
      ? Object.entries(filter).map(([k, v]) => ({ key: k, match: { value: v } }))
      : undefined;
    // `with_payload: true` asks Qdrant to return stored metadata + `text` alongside each point's similarity `score`.
    const res = (await c.search!(this.collection, {
      vector,
      limit,
      filter: must ? { must } : undefined,
      with_payload: true,
    })) as { id: string | number; score: number; payload?: Record<string, unknown> }[];
    return res.map((r) => ({
      id: String(r.id),
      text: String(r.payload?.text ?? ""),
      score: r.score,
      metadata: r.payload ?? {},
    }));
  }

  async count(): Promise<number> {
    const c = await this.getClient();
    const res = (await c.count!(this.collection)) as { count: number };
    return res.count;
  }

  async clear(): Promise<void> {
    const c = await this.getClient();
    // Fastest way to wipe a Qdrant collection is delete + recreate with the same vector schema.
    await c.deleteCollection!(this.collection);
    await c.createCollection!(this.collection, {
      vectors: { size: this.dims, distance: "Cosine" },
    });
  }
}

// Factory: selects `QdrantVectorStore` only when `embedded` is false AND `qdrantUrl` is provided; otherwise returns `EmbeddedVectorStore`.
export function createVectorStore(config: SwarmConfig): VectorStore {
  if (!config.memory.embedded && config.memory.qdrantUrl) {
    return new QdrantVectorStore(config.memory.qdrantUrl, config.memory.collection);
  }
  return new EmbeddedVectorStore();
}
