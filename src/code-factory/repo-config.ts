import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { z } from 'zod';
import {
  parseAdaptInput,
  type PermissionFile,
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
