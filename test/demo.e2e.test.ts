import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createJsonlObservationSink } from '../src/api/index.js';
import { createProcessToolLister } from '../src/code-factory/index.js';
import { createJsonlDeadLetterSink } from '../src/mcp/index.js';
import { adapt, collectSpec, type CommandDeps, factory, globFiles, spec } from '../src/pipeline/index.js';
import type { SecretRules } from '../src/shared/index.js';
import { setUpDemo, type Demo } from './demo-setup.js';
import { createFakeEmbeddings } from './fake-embeddings.js';
import { createFakeModel, unusedModel } from './fake-model.js';
import { loadAgentLlmFixture, reportFixturePath } from './fixtures.js';
import { NO_TERMINAL } from './terminal.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: readonly string[]) => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../memory');
const TIMEOUT_MS = 180_000;
const MODEL_ENV = {
  OPENROUTER_API_KEY: 'fake-openrouter-key',
  ADAPT_MODEL_ANALYSER: 'fake/analyser',
  ADAPT_MODEL_CODER: 'fake/coder',
  ADAPT_MODEL_TESTER: 'fake/tester',
  ADAPT_MODEL_REVIEWER: 'fake/reviewer',
  ADAPT_MODEL_PRICES: JSON.stringify({ 'fake/coder': { input: 1, output: 1 }, 'fake/tester': { input: 1, output: 1 }, 'fake/reviewer': { input: 1, output: 1 } }),
};

const createToolLister = (command: readonly string[], rules: SecretRules) => createProcessToolLister({ command, rules });

type Output = { readonly stdout: string[]; readonly stderr: string[] };

// Runs one demo step in process, as bin.ts wires it, and keeps what it printed.
function commandDeps(): { deps: CommandDeps; output: Output } {
  const output: Output = { stdout: [], stderr: [] };
  return {
    output,
    deps: {
      ...NO_TERMINAL,
      clock: () => new Date('2026-10-01T09:30:00.000Z'),
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: async (path, text) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text, 'utf8');
      },
      stdout: (line) => output.stdout.push(line),
      stderr: (line) => output.stderr.push(line),
    },
  };
}

type Summary = { readonly reports: { readonly json: string }; readonly branch: string; readonly outcomes: readonly { readonly status: string }[] };

const summaryOf = (output: Output): Summary => JSON.parse(output.stdout.join('\n')) as Summary;

describe('the demo, with the fake model', () => {
  let parent: string;
  let demo: Demo;

  beforeAll(async () => {
    parent = await mkdtemp(join(tmpdir(), 'demo-e2e-'));
    demo = await setUpDemo(join(parent, 'demo'));
  }, TIMEOUT_MS);

  afterAll(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('demo_collectSpecThenSpec_reportsCreateRefundBreaking', async () => {
    const recorded = commandDeps();
    const spec2 = resolve(import.meta.dirname, '../fixtures/api/v2-required-field/openapi.yaml');
    expect(await collectSpec(['--spec', spec2, '--ref', 'demo-v2', '--out', join(demo.server, 'observations.jsonl')], { ...recorded.deps, createSink: createJsonlObservationSink })).toBe(0);

    const { deps, output } = commandDeps();
    const exitCode = await spec(['--server', demo.server, '--rules-only'], { ...deps, env: {}, createToolLister, createModel: () => unusedModel(), createDeadLetterSink: createJsonlDeadLetterSink });

    expect(output.stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const report = JSON.parse(await readFile(summaryOf(output).reports.json, 'utf8')) as { findings: { analyser: string; title: string }[] };
    expect(report.findings).toEqual([expect.objectContaining({ analyser: 'breaking-requests', title: expect.stringContaining('create_refund') })]);
  }, TIMEOUT_MS);

  it('demo_adaptRulesOnly_reportsTheLooseSchemaAndTheChangedTool', async () => {
    const { deps, output } = commandDeps();

    const exitCode = await adapt(['--server', demo.server, '--rules-only'], {
      ...deps,
      env: {},
      glob: globFiles,
      realpath,
      createToolLister,
      createModel: () => unusedModel(),
      createDeadLetterSink: createJsonlDeadLetterSink,
    });

    expect(output.stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const report = JSON.parse(await readFile(summaryOf(output).reports.json, 'utf8')) as { findings: { analyser: string }[] };
    expect(report.findings.map((finding) => finding.analyser)).toEqual(expect.arrayContaining(['tool-schema', 'rug-pull']));
  }, TIMEOUT_MS);

  it('demo_factoryDryRun_commitsOnACodeFactoryBranchAndLeavesMain', async () => {
    const model = createFakeModel({
      'tester-write': await loadAgentLlmFixture('tester-write'),
      'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
      'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
    });
    const mainBefore = await git(demo.repo, 'rev-parse', 'main');
    const { deps, output } = commandDeps();

    const exitCode = await factory(['--server', demo.server, '--report', reportFixturePath('loose-schema'), '--dry-run'], {
      ...deps,
      env: MODEL_ENV,
      run,
      fetch: () => Promise.reject(new Error('no network in tests')),
      sleep: () => Promise.resolve(),
      glob: globFiles,
      memoryDir: MEMORY,
      createToolLister,
      createModel: (_config, role) => (role === 'analyser' ? createFakeModel() : model),
      createEmbeddings: () => createFakeEmbeddings(),
      createGitHubClient: () => {
        throw new Error('--dry-run never builds a GitHub client');
      },
    });

    expect(output.stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const { branch, outcomes } = summaryOf(output);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['committed']);
    expect((await git(demo.repo, 'log', '--format=%H', `main..${branch}`)).split('\n')).toHaveLength(1);
    expect(await git(demo.repo, 'rev-parse', 'main')).toBe(mainBefore);
  }, TIMEOUT_MS);
});
