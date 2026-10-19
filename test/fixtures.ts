import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { z } from 'zod';
import {
  parseAdaptInput,
  parseUsageLog,
  type PermissionFile,
  PermissionFileSchema,
  type ServerConfig,
  ServerConfigSchema,
  type ToolSnapshot,
  ToolSnapshotSchema,
  type UsageEvent,
} from '../src/mcp/index.js';

const FIXTURES_DIR = fileURLToPath(new URL('../fixtures/', import.meta.url));

const fixturePath = (relativePath: string) => `${FIXTURES_DIR}${relativePath}`;

async function loadYaml<S extends z.ZodType>(schema: S, relativePath: string): Promise<z.output<S>> {
  const text = await readFile(fixturePath(relativePath), 'utf8');
  return parseAdaptInput(schema, parse(text), relativePath);
}

export type ConfigFixture = {
  readonly config: ServerConfig;
  readonly permissions: PermissionFile;
  readonly toolSnapshot: ToolSnapshot;
};

export async function loadConfigFixture(name: string): Promise<ConfigFixture> {
  const [config, permissions, toolSnapshot] = await Promise.all([
    loadYaml(ServerConfigSchema, `config/${name}/server.yaml`),
    loadYaml(PermissionFileSchema, `config/${name}/permissions.yaml`),
    loadYaml(ToolSnapshotSchema, `config/${name}/tool-snapshot.yaml`),
  ]);
  return { config, permissions, toolSnapshot };
}

export async function loadUsageLogFixture(name: string): Promise<UsageEvent[]> {
  return parseUsageLog(await readFile(fixturePath(`logs/${name}.jsonl`), 'utf8'));
}
