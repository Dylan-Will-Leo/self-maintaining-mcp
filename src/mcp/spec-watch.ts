import { z } from 'zod';
import { errorReason } from '../shared/index.js';
import type { Provenance } from './adapt-settings.js';

// The spec repo keeps one schema folder per published version, named by its date, beside a draft folder.
export const MCP_SPEC_VERSIONS_URL = 'https://api.github.com/repos/modelcontextprotocol/modelcontextprotocol/contents/schema';

export type SpecWatchDeps = { readonly fetch: (url: string, init?: RequestInit) => Promise<Response>; readonly timeoutMs: number };

export type SpecWatchResult<N extends string = string> =
  | { readonly newest: string; readonly cited: string; readonly stale: readonly N[] }  // cited: the newest version any analyser cites
  | { readonly error: string };

const FoldersSchema = z.array(z.object({ name: z.string(), type: z.string() }));
const VERSION = /^\d{4}-\d{2}-\d{2}$/;
const CITATION = /\bMCP spec (\d{4}-\d{2}-\d{2})\b/;

// Dated versions sort as strings, so the newest is the largest.
const newestOf = (versions: readonly string[]): string | undefined => versions.reduce<string | undefined>((newest, v) => (newest === undefined || v > newest ? v : newest), undefined);

/** Compares the newest published MCP spec version with those the analysers' provenance cites. Never throws. */
export async function checkMcpSpecVersions<N extends string>(
  settings: { readonly analysers: Readonly<Record<N, { readonly provenance: Provenance }>> },
  deps: SpecWatchDeps,
): Promise<SpecWatchResult<N>> {
  const citations = (Object.entries(settings.analysers) as [N, { readonly provenance: Provenance }][]).flatMap(([name, { provenance }]) => {
    const version = newestOf(provenance.basis.flatMap((entry) => CITATION.exec(entry)?.[1] ?? []));
    return version === undefined ? [] : [{ name, version }];
  });
  const cited = newestOf(citations.map((c) => c.version));
  if (cited === undefined) return { error: 'no analyser provenance cites an MCP spec version' };

  const published = await fetchVersions(deps);
  if ('error' in published) return published;
  const newest = newestOf(published.versions);
  if (newest === undefined) return { error: 'the MCP spec versions response lists no dated versions' };
  return { newest, cited, stale: citations.filter((c) => c.version < newest).map((c) => c.name).sort() };
}

async function fetchVersions({ fetch, timeoutMs }: SpecWatchDeps): Promise<{ readonly versions: readonly string[] } | { readonly error: string }> {
  let body: string;
  try {
    const response = await fetch(MCP_SPEC_VERSIONS_URL, { credentials: 'omit', headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { error: `could not fetch the MCP spec versions: HTTP ${response.status}` };
    body = await response.text();
  } catch (error) {
    return { error: `could not fetch the MCP spec versions: ${errorReason(error)}` };
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { error: 'the MCP spec versions response is not JSON' };
  }
  const folders = FoldersSchema.safeParse(json);
  if (!folders.success) return { error: 'the MCP spec versions response is not a list of folders' };
  return { versions: folders.data.filter((f) => f.type === 'dir' && VERSION.test(f.name)).map((f) => f.name) };
}
