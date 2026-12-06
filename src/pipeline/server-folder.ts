import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { z } from 'zod';
import { type ApiSourceConfig, ApiSourceConfigSchema, type ToolBindings, ToolBindingsSchema } from '../api/index.js';
import {
  type AdaptSettings,
  type Neighbours,
  NeighboursSchema,
  parseAdaptSettings,
  type PermissionFile,
  PermissionFileSchema,
  type ServerConfig,
  ServerConfigSchema,
  type ToolSnapshot,
  ToolSnapshotSchema,
} from '../mcp/index.js';
import { errorReason } from '../shared/index.js';
import { InvalidServerFolder } from './invalid-server-folder.js';
import { type PipelineConfig, PipelineConfigSchema } from './pipeline-config.js';

export type ServerFolder = {
  readonly dir: string;
  readonly pipeline: PipelineConfig;  // repo is absolute
  readonly settings: AdaptSettings;  // config/adapt.yaml merged with the folder's adapt.yaml
  readonly sourceConfig?: ApiSourceConfig;
  readonly neighbours?: Neighbours;
  readonly repo: {
    readonly config: ServerConfig;
    readonly permissions: PermissionFile;
    readonly toolSnapshot?: ToolSnapshot;
    readonly bindings?: ToolBindings;
    readonly apiSnapshot?: string;  // spec text, for loadSpec
  };
};

// Fixed by the layout, never configured: see the PIPELINE plan's server folder.
export const serverFolderPaths = (dir: string) =>
  ({
    pipeline: join(dir, 'pipeline.yaml'),
    adaptOverride: join(dir, 'adapt.yaml'),
    sourceConfig: join(dir, 'api.yaml'),
    neighbours: join(dir, 'neighbours.yaml'),
    usageLog: join(dir, 'usage.jsonl'),
    observationLog: join(dir, 'observations.jsonl'),
    deadLetters: join(dir, 'dead-letters.jsonl'),
    traces: join(dir, 'traces.sqlite'),
    traceLog: join(dir, 'traces.jsonl'),  // when no embedding model is set, so there's no work history
    reports: join(dir, 'reports'),
    runs: join(dir, 'runs'),
  }) as const;

export type LoadServerFolderDeps = {
  readonly readFile: (path: string) => Promise<string>;
  readonly defaults: string;  // config/adapt.yaml text
};

export async function loadServerFolder(dir: string, deps: LoadServerFolderDeps): Promise<ServerFolder> {
  const paths = serverFolderPaths(dir);
  const pipelinePath = paths.pipeline;
  const parsed = await readYaml(deps, pipelinePath, PipelineConfigSchema);
  const pipeline = { ...parsed, repo: resolve(dir, parsed.repo) };
  const inRepo = (file: string) => join(pipeline.repo, file);

  const [config, permissions, toolSnapshot, bindings, apiSnapshot, settings, sourceConfig, neighbours] = await Promise.all([
    readYaml(deps, inRepo('server.yaml'), ServerConfigSchema),
    readYaml(deps, inRepo('permissions.yaml'), PermissionFileSchema),
    readOptionalYaml(deps, inRepo('tool-snapshot.yaml'), ToolSnapshotSchema),
    readOptionalYaml(deps, inRepo('api-bindings.yaml'), ToolBindingsSchema),
    readOptional(deps, inRepo('api-snapshot.yaml')),
    loadSettings(deps, paths.adaptOverride),
    readOptionalYaml(deps, paths.sourceConfig, ApiSourceConfigSchema),
    readOptionalYaml(deps, paths.neighbours, NeighboursSchema),
  ]);

  if (pipeline.server !== config.name) {
    throw new InvalidServerFolder(pipelinePath, `server "${pipeline.server}" differs from ${inRepo('server.yaml')} name "${config.name}"`);
  }

  return {
    dir,
    pipeline,
    settings,
    ...(sourceConfig === undefined ? {} : { sourceConfig }),
    ...(neighbours === undefined ? {} : { neighbours }),
    repo: {
      config,
      permissions,
      ...(toolSnapshot === undefined ? {} : { toolSnapshot }),
      ...(bindings === undefined ? {} : { bindings }),
      ...(apiSnapshot === undefined ? {} : { apiSnapshot }),
    },
  };
}

async function loadSettings(deps: LoadServerFolderDeps, path: string): Promise<AdaptSettings> {
  const override = await readOptional(deps, path);
  return wrapping(path, () => parseAdaptSettings(deps.defaults, override));
}

async function readYaml<S extends z.ZodType>(deps: LoadServerFolderDeps, path: string, schema: S): Promise<z.output<S>> {
  const parsed = await readOptionalYaml(deps, path, schema);
  if (parsed === undefined) throw new InvalidServerFolder(path, 'missing');
  return parsed;
}

async function readOptionalYaml<S extends z.ZodType>(deps: LoadServerFolderDeps, path: string, schema: S): Promise<z.output<S> | undefined> {
  const text = await readOptional(deps, path);
  if (text === undefined) return undefined;
  const raw = wrapping(path, (): unknown => parse(text));
  const result = schema.safeParse(raw);
  if (!result.success) throw new InvalidServerFolder(path, prettify(result.error), { cause: result.error });
  return result.data;
}

async function readOptional(deps: LoadServerFolderDeps, path: string): Promise<string | undefined> {
  try {
    return await deps.readFile(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw new InvalidServerFolder(path, errorReason(error), { cause: error });
  }
}

// Keeps the wrapped error's message, such as an InvalidAdaptInput naming the override key.
function wrapping<T>(path: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new InvalidServerFolder(path, errorReason(error), { cause: error });
  }
}

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

const prettify = (error: z.ZodError): string => error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
