import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { z } from 'zod';
import {
  parseAdaptInput,
  type PermissionFile,
  type SourceFile,
  PermissionFileSchema,
  type ServerConfig,
  ServerConfigSchema,
  type ToolSnapshot,
  ToolSnapshotSchema,
} from '../mcp/index.js';

const TOOL_SNAPSHOT_FILE = 'tool-snapshot.yaml';

export type RepoConfig = { readonly config: ServerConfig; readonly permissions: PermissionFile; readonly toolSnapshot?: ToolSnapshot };

export async function readRepoConfig(worktree: string): Promise<RepoConfig> {
  const [config, permissions, toolSnapshot] = await Promise.all([
    readYaml(worktree, 'server.yaml', ServerConfigSchema),
    readYaml(worktree, 'permissions.yaml', PermissionFileSchema),
    readToolSnapshot(worktree),
  ]);
  return toolSnapshot === undefined ? { config, permissions } : { config, permissions, toolSnapshot };
}

const SOURCE_DIR = 'src';
const SOURCE_FILE = /\.[cm]?[jt]s$/;

export const isTestPath = (path: string): boolean => /(^|\/)(test|tests|__tests__)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);

// The server's code under src/, without tests, for the analysers that read source. None when there is no src/.
export async function readRepoSource(worktree: string): Promise<SourceFile[]> {
  let files: string[];
  try {
    files = await readdir(join(worktree, SOURCE_DIR), { recursive: true });
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const paths = files.map((file) => `${SOURCE_DIR}/${file.replaceAll('\\', '/')}`).filter((path) => SOURCE_FILE.test(path) && !isTestPath(path)).sort();
  return Promise.all(paths.map(async (path) => ({ path, content: await readFile(join(worktree, path), 'utf8') })));
}

export async function readToolSnapshot(worktree: string): Promise<ToolSnapshot | undefined> {
  try {
    return await readYaml(worktree, TOOL_SNAPSHOT_FILE, ToolSnapshotSchema);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

export const writeToolSnapshot = (worktree: string, snapshot: ToolSnapshot): Promise<void> =>
  writeFile(join(worktree, TOOL_SNAPSHOT_FILE), stringifyYaml(snapshot), 'utf8');

async function readYaml<S extends z.ZodType>(worktree: string, file: string, schema: S): Promise<z.output<S>> {
  return parseAdaptInput(schema, parseYaml(await readFile(join(worktree, file), 'utf8')), file);
}

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';
