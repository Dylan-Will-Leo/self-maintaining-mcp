import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parse, parseDocument } from 'yaml';
import type { z } from 'zod';
import type { FixtureHooks } from '../fixtures/mcp/fixture-hooks.js';
import healthyTools from '../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import {
  type CodeFactoryRun,
  commitFixtureRepo,
  createRepoFixture as createRepoFixtureIn,
  parseTraceLog,
  removeFixtureDir,
  type RepoFixture,
  type RepoFixtureInput,
  type ToolLister,
  type Trace,
} from '../src/code-factory/index.js';
import { collectFixtureObservations } from './fake-api.js';
import { createFakeModel, type FakeModel } from './fake-model.js';
import {
  type ApiAnalyserName,
  type ApiSourceConfig,
  ApiSourceConfigSchema,
  loadSpec,
  parseApiInput,
  parseSpecSettings,
  phase2SpecAnalysers,
  runSpecAgent,
  type SpecContext,
  type SpecReport,
  SpecReportSchema,
  type SpecSettings,
  type ToolBindings,
  ToolBindingsSchema,
} from '../src/api/index.js';
import {
  type AdaptContext,
  type AdaptReport,
  AdaptReportSchema,
  type AdaptSettings,
  type AnalyserName,
  createMemoryDeadLetterSink,
  defaultAnalysers,
  type Neighbours,
  NeighboursSchema,
  parseAdaptInput,
  parseAdaptSettings,
  parseUsageLog,
  type PermissionFile,
  PermissionFileSchema,
  type ServerConfig,
  type SourceFile,
  ServerConfigSchema,
  type ToolSnapshot,
  ToolSnapshotSchema,
  type UsageEvent,
  runAdapt,
} from '../src/mcp/index.js';

const FIXTURES_DIR = fileURLToPath(new URL('../fixtures/', import.meta.url));
const ADAPT_SETTINGS_PATH = fileURLToPath(new URL('../config/adapt.yaml', import.meta.url));
const SPEC_SETTINGS_PATH = fileURLToPath(new URL('../config/spec.yaml', import.meta.url));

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

export const loadNeighboursFixture = (name: string): Promise<Neighbours> => loadYaml(NeighboursSchema, `config/${name}/neighbours.yaml`);

export const readAdaptSettingsDefaults = (): Promise<string> => readFile(ADAPT_SETTINGS_PATH, 'utf8');

export const readSpecSettingsDefaults = (): Promise<string> => readFile(SPEC_SETTINGS_PATH, 'utf8');

let specSettings: Promise<SpecSettings> | undefined;

export function loadSpecSettingsFixture(): Promise<SpecSettings> {
  specSettings ??= readSpecSettingsDefaults().then(parseSpecSettings);
  return specSettings;
}

let adaptSettings: Promise<AdaptSettings> | undefined;

export function loadAdaptSettingsFixture(): Promise<AdaptSettings> {
  adaptSettings ??= readAdaptSettingsDefaults().then((defaults) => parseAdaptSettings(defaults));
  return adaptSettings;
}

export async function loadUsageLogFixture(name: string): Promise<UsageEvent[]> {
  return parseUsageLog(await readFile(fixturePath(`logs/${name}.jsonl`), 'utf8'));
}

export const loadChangelogFixture = (name: string): Promise<string> => readFile(fixturePath(`api/${name}/changelog.md`), 'utf8');

export async function loadSourceConfigFixture(name: string): Promise<ApiSourceConfig> {
  const relativePath = `api/${name}/api.yaml`;
  const text = await readFile(fixturePath(relativePath), 'utf8');
  return parseApiInput(ApiSourceConfigSchema, parse(text), relativePath);
}

export async function loadBindingsFixture(name: string): Promise<ToolBindings> {
  const relativePath = `api/${name}/api-bindings.yaml`;
  const text = await readFile(fixturePath(relativePath), 'utf8');
  return parseApiInput(ToolBindingsSchema, parse(text), relativePath);
}

export async function loadApiFixture(name: string): Promise<string> {
  return readFile(fixturePath(`api/${name}/openapi.yaml`), 'utf8');
}

export async function loadInvalidApiFixture(name: string): Promise<string> {
  return readFile(fixturePath(`api/invalid/${name}.yaml`), 'utf8');
}

export async function loadGatewayLogFixture(name: string): Promise<string> {
  return readFile(fixturePath(`gateway/${name}.jsonl`), 'utf8');
}

// A small memory/ tree: tool-design and reviewer agents, and the orders server's memory.
export const MEMORY_FIXTURE_ROOT = fixturePath('memory');

export type LlmFixtureKind = 'valid' | 'malformed';

export async function loadLlmFixture(analyser: AnalyserName | ApiAnalyserName, kind: LlmFixtureKind): Promise<unknown> {
  return JSON.parse(await readFile(fixturePath(`llm/${analyser}-${kind}.json`), 'utf8'));
}

export const readMcpSpecVersionsFixture = (): Promise<string> => readFile(fixturePath('mcp-spec/versions.json'), 'utf8');

export const AGENT_LLM_FIXTURES = [
  'tester-write-revise-status-description',
  'tool-design-change-revise-status-description',
  'reviewer-review-revise-status-description',
  'reviewer-review-revise-question',
  'tester-write-real-hunk-count-short',
  'tester-write-real-hunk-count-long',
  'tester-write-real-needs-person',
  'tester-write-real-create-refund-reason',
  'api-compatibility-change-real-create-refund-reason',
  'api-compatibility-change-real-create-refund-reason-pass-through',
  'reviewer-review-real-create-refund-reason-changes',
  'reviewer-review-real-create-refund-reason-approve',
  'tester-write',
  'tool-design-change',
  'reviewer-review',
  'tool-design-change-round-2',
  'tester-write-get-order',
  'security-hardening-change',
  'tester-write-page-size',
  'tool-performance-change-page-size',
  'reviewer-review-page-size',
  'tester-write-get-order-cache',
  'tool-performance-change-get-order-cache',
  'reviewer-review-get-order-cache',
  'tester-write-with-usage',
  'tester-write-allowed-origins',
  'tester-write-expired-grant',
  'access-control-change-expired-grant',
  'reviewer-review-expired-grant',
  'tester-write-wildcard-grant',
  'access-control-change-wildcard-grant',
  'reviewer-review-wildcard-grant',
  'tester-write-unused-grant',
  'access-control-change-unused-grant',
  'reviewer-review-unused-grant',
  'tester-write-keys-in-query',
  'access-control-change-keys-in-query',
  'reviewer-review-keys-in-query',
  'tester-write-key-age',
  'access-control-change-key-age',
  'reviewer-review-key-age',
  'tester-write-http-host',
  'access-control-change-http-host',
  'reviewer-review-http-host',
  'tester-write-rate-limit',
  'access-control-change-rate-limit',
  'reviewer-review-rate-limit',
  'tester-write-export-orders',
  'security-hardening-change-export-orders',
  'reviewer-review-export-orders',
  'tester-write-unused-export-orders',
  'tester-write-payments-key',
  'security-hardening-change-payments-key',
  'reviewer-review-payments-key',
  'tester-write-get-order-description',
  'security-hardening-change-get-order-description',
  'reviewer-review-get-order-description',
  'security-hardening-change-network-tool',
  'security-hardening-change-outside-worktree',
  'tester-write-delete-order',
  'api-compatibility-change-delete-order',
  'reviewer-review-delete-order',
  'tester-write-create-refund-reason',
  'api-compatibility-change-create-refund-reason',
  'reviewer-review-create-refund-reason',
  'tester-write-search-orders',
  'api-compatibility-change-search-orders',
  'reviewer-review-search-orders',
  'tester-write-list-orders-deprecated',
  'api-compatibility-change-list-orders-deprecated',
  'reviewer-review-list-orders-deprecated',
  'tester-write-get-order-customer-missing',
  'api-compatibility-change-get-order-customer-missing',
  'reviewer-review-get-order-customer-missing',
  'tester-write-get-order-oauth',
  'api-compatibility-change-api-snapshot',
  'tester-write-cancel-order',
  'api-coverage-change-cancel-order',
  'reviewer-review-cancel-order',
  'tester-write-list-orders-currency',
  'api-coverage-change-list-orders-currency',
  'reviewer-review-list-orders-currency',
  'learner-propose',
  'learner-promote',
  'learner-server-entry',
  'learner-propose-two-lessons',
  'learner-propose-rejected-commits',
] as const;

export type AgentLlmFixture = (typeof AGENT_LLM_FIXTURES)[number];

export async function loadAgentLlmFixture(name: AgentLlmFixture): Promise<unknown> {
  return JSON.parse(await readFile(fixturePath(`llm/${name}.json`), 'utf8'));
}

type McpFixtureModule = { createServer: (hooks?: FixtureHooks) => McpServer };

const isMcpFixtureModule = (module: unknown): module is McpFixtureModule =>
  typeof module === 'object' && module !== null && 'createServer' in module && typeof module.createServer === 'function';

export async function createMcpFixture(name: string, hooks?: FixtureHooks): Promise<McpServer> {
  const module: unknown = await import(`../fixtures/mcp/${name}/server.ts`);
  if (!isMcpFixtureModule(module)) {
    throw new Error(`fixtures/mcp/${name}/server.ts does not export createServer`);
  }
  return module.createServer(hooks);
}

export const FAKE_API_KEYS: ReadonlyMap<string, string> = new Map([
  ['fake-key-alice-0000', 'alice'],
  ['fake-key-support-bot-0000', 'support-bot'],
]);

export const fakeAuthenticate = (apiKey: string): Promise<string | undefined> => Promise.resolve(FAKE_API_KEYS.get(apiKey));

export type ConnectOptions = { readonly apiKey?: string; readonly sessionId?: string; readonly clientName?: string };

export async function connectClient(server: McpServer, { apiKey, sessionId, clientName = 'fixture-client' }: ConnectOptions = {}): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  if (sessionId !== undefined) serverTransport.sessionId = sessionId;
  if (apiKey !== undefined) {
    const send = clientTransport.send.bind(clientTransport);
    clientTransport.send = (message, options) =>
      send(message, { ...options, authInfo: { token: apiKey, clientId: 'fixture-client', scopes: [] } });
  }
  const client = new Client({ name: clientName, version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

// Imports the worktree's src/server.ts under a new URL each time, so a changed server is never served from the module cache.
export const fixtureToolLister: ToolLister = {
  async listTools(worktree) {
    const module: unknown = await import(`${pathToFileURL(join(worktree, 'src', 'server.ts')).href}?import=${randomUUID()}`);
    if (!isMcpFixtureModule(module)) throw new Error(`${worktree}/src/server.ts does not export createServer`);
    const client = await connectClient(module.createServer());
    try {
      return (await client.listTools()).tools;
    } finally {
      await client.close();
    }
  },
};

// A tools.command that serves an mcp/ fixture over stdio, from any working directory.
export const fixtureServerCommand = (name: string): string[] => [process.execPath, '--import', import.meta.resolve('tsx'), fixturePath('mcp/stdio.ts'), name];

export async function connectMcpFixture(name: string, hooks?: FixtureHooks): Promise<Client> {
  return connectClient(await createMcpFixture(name, hooks));
}

// path: where the source file sits in the report. A report fixture uses src/server.ts, its place in a fixture repo.
export async function loadMcpSourceFixture(name: string, path = `fixtures/mcp/${name}/server.ts`): Promise<SourceFile[]> {
  return [{ path, content: await readFile(fixturePath(`mcp/${name}/server.ts`), 'utf8') }];
}

const diffByKey = (before: Record<string, unknown>, after: Record<string, unknown>): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !isDeepStrictEqual(before[key], after[key]));

const byName = <T extends { readonly name: string }>(items: readonly T[]) =>
  Object.fromEntries(items.map((item) => [item.name, item]));

async function listFixtureTools(name: string) {
  const client = await connectMcpFixture(name);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

async function configDiffKeys(name: string): Promise<Record<string, unknown>> {
  const { config, permissions, toolSnapshot } = await loadConfigFixture(name);
  return {
    ...Object.fromEntries(Object.entries(config).map(([key, value]) => [`server.${key}`, value])),
    ...Object.fromEntries(permissions.grants.map((grant) => [`permissions.${grant.userId}`, grant])),
    'toolSnapshot.approvedAt': toolSnapshot.approvedAt,
    ...Object.fromEntries(toolSnapshot.tools.map((tool) => [`toolSnapshot.${tool.name}`, tool])),
  };
}

const diffKeys = async (kind: 'mcp' | 'config', name: string) =>
  kind === 'mcp' ? byName(await listFixtureTools(name)) : configDiffKeys(name);

export async function diffFromHealthy(kind: 'mcp' | 'config', name: string): Promise<string[]> {
  const [before, after] = await Promise.all([diffKeys(kind, 'healthy'), diffKeys(kind, name)]);
  return diffByKey(before, after).sort();
}

export const FIXTURE_WINDOW = { from: '2026-09-01T00:00:00Z', to: '2026-09-30T23:59:59Z' } as const;

export type AdaptContextFixture = {
  readonly mcp: string;
  readonly config: string;
  readonly logs: string;
  readonly withSource?: boolean;
  readonly sourcePath?: string;
};

export async function loadAdaptContextFixture({ mcp, config, logs, withSource = false, sourcePath }: AdaptContextFixture): Promise<AdaptContext> {
  const [tools, configFixture, events, source] = await Promise.all([
    listFixtureTools(mcp),
    loadConfigFixture(config),
    loadUsageLogFixture(logs),
    withSource ? loadMcpSourceFixture(mcp, sourcePath) : undefined,
  ]);
  return {
    window: FIXTURE_WINDOW,
    tools,
    toolSnapshot: configFixture.toolSnapshot,
    config: configFixture.config,
    permissions: configFixture.permissions,
    events,
    ...(source === undefined ? {} : { source }),
  };
}

const REPO_SOURCE_PATH = 'src/server.ts';

export const REPORT_FIXTURES = [
  'healthy',
  'loose-schema',
  'slow-tool',
  'overused-tool',
  'expired-grant',
  'wildcard-grant',
  'unused-grant',
  'weak-api-keys',
  'exposed-transport',
  'no-rate-limit',
  'injectable-tool',
  'leaked-secret',
  'poisoned-description',
] as const;

export type ReportFixture = (typeof REPORT_FIXTURES)[number];

const REPORT_CONTEXTS: Readonly<Record<ReportFixture, AdaptContextFixture>> = {
  healthy: { mcp: 'healthy', config: 'healthy', logs: 'healthy' },
  'loose-schema': { mcp: 'loose-schema', config: 'healthy', logs: 'healthy' },
  'slow-tool': { mcp: 'healthy', config: 'healthy', logs: 'slow-tool' },
  'overused-tool': { mcp: 'healthy', config: 'healthy', logs: 'overused-tool' },
  'expired-grant': { mcp: 'healthy', config: 'expired-grant', logs: 'healthy' },
  'wildcard-grant': { mcp: 'healthy', config: 'wildcard-grant', logs: 'healthy' },
  'unused-grant': { mcp: 'healthy', config: 'unused-grant', logs: 'healthy' },
  'weak-api-keys': { mcp: 'healthy', config: 'weak-api-keys', logs: 'healthy' },
  'exposed-transport': { mcp: 'healthy', config: 'exposed-transport', logs: 'healthy' },
  'no-rate-limit': { mcp: 'healthy', config: 'no-rate-limit', logs: 'healthy' },
  'injectable-tool': { mcp: 'injectable-tool', config: 'healthy', logs: 'healthy', withSource: true, sourcePath: REPO_SOURCE_PATH },
  'leaked-secret': { mcp: 'leaked-secret', config: 'healthy', logs: 'healthy', withSource: true, sourcePath: REPO_SOURCE_PATH },
  'poisoned-description': { mcp: 'poisoned-description', config: 'healthy', logs: 'healthy', withSource: true, sourcePath: REPO_SOURCE_PATH },
};

const REPORT_CLOCK = () => new Date('2026-10-01T00:00:00.000Z');

export const reportFixturePath = (name: ReportFixture): string => fixturePath(`reports/${name}.json`);

export async function runAdaptOnReportFixture(name: ReportFixture): Promise<AdaptReport> {
  const ctx = await loadAdaptContextFixture(REPORT_CONTEXTS[name]);
  const settings = await loadAdaptSettingsFixture();
  return runAdapt(ctx, { analysers: defaultAnalysers(settings), settings, clock: REPORT_CLOCK, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() });
}

export async function loadReportFixture(name: ReportFixture): Promise<AdaptReport> {
  return parseAdaptInput(AdaptReportSchema, JSON.parse(await readFile(reportFixturePath(name), 'utf8')), `reports/${name}.json`);
}

// One spec report per api/v2-* fixture and api/v1-drifted, each against api/v1 with the mcp/healthy tools.
export const SPEC_REPORT_FIXTURES = [
  'v1-drifted',
  'v2-changelog-only',
  'v2-added-endpoint',
  'v2-auth-changed',
  'v2-changed-type',
  'v2-deprecated-endpoint',
  'v2-enum-changes',
  'v2-new-field',
  'v2-removed-endpoint',
  'v2-removed-response-field',
  'v2-renamed-operation',
  'v2-required-field',
  'v2-unbound-change',
] as const;

export type SpecReportFixture = (typeof SPEC_REPORT_FIXTURES)[number];

export const specReportFixturePath = (name: SpecReportFixture): string => fixturePath(`reports/api-${name}.json`);

// What a phase 2 fixture shows beyond its spec: the probes that saw the drift, or the changelog and the model's answer to it.
async function phase2Inputs(name: SpecReportFixture): Promise<{ readonly observations: SpecContext['observations']; readonly changelog?: string; readonly model: FakeModel }> {
  if (name === 'v1-drifted') return { observations: await collectFixtureObservations(name), model: createFakeModel() };
  if (name === 'v2-changelog-only') {
    return { observations: [], changelog: await loadChangelogFixture(name), model: createFakeModel({ 'changelog-review': await loadLlmFixture('changelog-review', 'valid') }) };
  }
  return { observations: [], model: createFakeModel() };
}

export async function runSpecAgentOnReportFixture(name: SpecReportFixture): Promise<SpecReport> {
  const [before, after, bindings, { model, ...inputs }] = await Promise.all([
    loadApiFixture('v1').then(loadSpec),
    loadApiFixture(name).then(loadSpec),
    loadBindingsFixture(name === 'v2-unbound-change' ? name : 'v1'),
    phase2Inputs(name),
  ]);
  const settings = await loadSpecSettingsFixture();
  return runSpecAgent(
    { server: 'orders', before, after, bindings, tools: healthyTools.tools, ...inputs },
    { settings, analysers: phase2SpecAnalysers(settings), clock: REPORT_CLOCK, model, deadLetters: createMemoryDeadLetterSink() },
  );
}

export async function loadSpecReportFixture(name: SpecReportFixture): Promise<SpecReport> {
  return parseApiInput(SpecReportSchema, JSON.parse(await readFile(specReportFixturePath(name), 'utf8')), `reports/api-${name}.json`);
}

const runFile = promisify(execFile);

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

export type { RepoFixture };

export const createRepoFixture = (input: RepoFixtureInput): Promise<RepoFixture> => createRepoFixtureIn(input, { root: REPO_ROOT, run: runFile });

// A git repo holding the fixtures/memory tree as memory/, for the learning loop. files: paths under memory/ to overwrite.
export async function createMemoryRepoFixture(files: Readonly<Record<string, string>> = {}): Promise<RepoFixture> {
  const path = await mkdtemp(join(tmpdir(), 'memory-repo-'));
  const cleanup = () => removeFixtureDir(path);
  try {
    await cp(fixturePath('memory'), join(path, 'memory'), { recursive: true });
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(path, 'memory', file)), { recursive: true });
      await writeFile(join(path, 'memory', file), text, 'utf8');
    }
    await commitFixtureRepo(path, runFile);
    return { path, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// Copies fixtures/servers/<name> to a temp dir, points its pipeline.yaml at repo and adds logs/healthy as usage.jsonl.
export async function createServerFolderFixture(name: string, repo: string): Promise<RepoFixture> {
  const path = await mkdtemp(join(tmpdir(), 'server-folder-'));
  const cleanup = () => removeFixtureDir(path);
  try {
    await cp(fixturePath(`servers/${name}`), path, { recursive: true });
    const pipelinePath = join(path, 'pipeline.yaml');
    const pipeline = parseDocument(await readFile(pipelinePath, 'utf8'));
    pipeline.set('repo', repo);
    await writeFile(pipelinePath, pipeline.toString(), 'utf8');
    await cp(fixturePath('logs/healthy.jsonl'), join(path, 'usage.jsonl'));
    return { path, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export type FactoryRunFixture = { readonly traces: readonly Trace[]; readonly run: CodeFactoryRun };

export async function loadFactoryRunFixture(name: 'loose-schema' | 'required-field'): Promise<FactoryRunFixture> {
  const [traces, run] = await Promise.all([readFile(fixturePath(`factory-runs/${name}/traces.jsonl`), 'utf8'), readFile(fixturePath(`factory-runs/${name}/run.json`), 'utf8')]);
  return { traces: parseTraceLog(traces), run: JSON.parse(run) as CodeFactoryRun };
}
