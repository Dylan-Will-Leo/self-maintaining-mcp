import { glob } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { SourceFile } from '../mcp/index.js';

export type SourceFileDeps = {
  readonly glob: (patterns: readonly string[], cwd: string) => Promise<readonly string[]>;  // matches relative to cwd
  readonly realpath: (path: string) => Promise<string>;
  readonly readFile: (path: string) => Promise<string>;
};

// The glob src/bin.ts passes in: node:fs glob, collected.
export async function globFiles(patterns: readonly string[], cwd: string): Promise<string[]> {
  const matches: string[] = [];
  for await (const match of glob([...patterns], { cwd })) matches.push(match);
  return matches;
}

const isInside = (root: string, path: string): boolean => {
  const fromRoot = relative(root, path);
  return fromRoot !== '' && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
};

// Reads pipeline.yaml source globs from the repo. A match that leaves the repo, by its path or through a symlink, is never read.
export async function readSourceFiles(repo: string, patterns: readonly string[], deps: SourceFileDeps): Promise<SourceFile[]> {
  const realRepo = await deps.realpath(repo);
  const matches = [...new Set((await deps.glob(patterns, repo)).map((match) => resolve(repo, match)))];
  const inside = await Promise.all(
    matches.map(async (path) => (isInside(repo, path) && isInside(realRepo, await deps.realpath(path)) ? path : undefined)),
  );
  const paths = inside.filter((path) => path !== undefined).sort();
  return Promise.all(paths.map(async (path) => ({ path: relative(repo, path).split(sep).join('/'), content: await deps.readFile(path) })));
}
