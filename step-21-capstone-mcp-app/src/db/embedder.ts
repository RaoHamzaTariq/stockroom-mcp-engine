export const EMBEDDING_DIMENSIONS = 1024;

/**
 * Deterministic 1024-d test embedder for unit tests, CI, and offline seeding.
 * Maps normalized word tokens into a unit-length 1024-d vector so overlapping
 * terms have high cosine similarity.
 */
export function deterministicTestEmbed(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % EMBEDDING_DIMENSIONS;
    vec[idx] += 1;
  }

  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

/**
 * Embeds text using Cloudflare Workers AI `@cf/baai/bge-m3` (1024 dimensions),
 * falling back to `deterministicTestEmbed` when `env.AI` is unavailable (e.g. unit tests).
 */
export async function embedText(env: Partial<Env>, text: string): Promise<number[]> {
  if (env.AI) {
    const res = (await env.AI.run("@cf/baai/bge-m3", {
      text: [text],
    })) as { data?: number[][] };
    const vec = res?.data?.[0];
    if (!vec || vec.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Unexpected embedding dimensions: got ${vec?.length ?? 0}, expected ${EMBEDDING_DIMENSIONS}`
      );
    }
    return vec;
  }
  return deterministicTestEmbed(text);
}

export function toPgVector(vec: number[]): string {
  return `[${vec.join(",")}]`;
}
