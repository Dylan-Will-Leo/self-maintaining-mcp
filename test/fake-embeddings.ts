import { createHash } from 'node:crypto';
import type { Embedder } from '../src/code-factory/index.js';

const DIMENSIONS = 64;

export type FakeEmbeddings = Embedder & { readonly texts: readonly string[] };

// Hashes each word into one of 64 dimensions, so texts that share words point the same way. No model, no network.
export function createFakeEmbeddings(): FakeEmbeddings {
  const texts: string[] = [];
  return {
    texts,
    embedQuery: (text) => {
      texts.push(text);
      const vector = new Array<number>(DIMENSIONS).fill(0);
      for (const word of text.toLowerCase().match(/[a-z0-9_]+/g) ?? []) {
        const slot = createHash('sha256').update(word).digest().readUInt32BE(0) % DIMENSIONS;
        vector[slot] = (vector[slot] ?? 0) + 1;
      }
      return Promise.resolve(vector);
    },
  };
}
