import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createRepoFixture,
  createServerFolderFixture,
  fixtureToolLister,
  loadApiFixture,
  loadSpecReportFixture,
  type RepoFixture,
} from '../../../test/fixtures.js';
import { type Observation, type SpecReport, SpecReportSchema } from '../../api/index.js';
import type { ToolLister } from '../../code-factory/index.js';
import { createFakeModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import { spec, type SpecDeps } from './spec.js';
import { A_TERMINAL, NO_TERMINAL } from '../../../test/terminal.js';

const CLOCK = new Date('2026-10-01T00:00:00.000Z');
const MODEL_ENV = { OPENROUTER_API_KEY: 'fake-openrouter-key', ADAPT_MODEL_ANALYSER: 'fake/analyser' };

type Summary = {
  readonly reports: { readonly json: string; readonly markdown: string };
  readonly spec: { readonly title: string; readonly before: string; readonly after: string };
  readonly findings: Readonly<Record<string, number>>;
};

const specObservation = async (api: string, collectedAt: string): Promise<Observation> => ({
  kind: 'spec',
  collector: 'spec-source',
  collectedAt,
  origin: 'ci',
  ref: `ref-${api}`,
  spec: await loadApiFixture(api),
});

describe('spec', () => {
  const cleanups: RepoFixture[] = [];
  let stdout: string[];
  let stderr: string[];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function setUp(observations: readonly Observation[], { withApi = true } = {}): Promise<string> {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', ...(withApi ? { api: 'v1' } : {}) });
    cleanups.push(repo);
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(server);
    await writeFile(join(server.path, 'observations.jsonl'), observations.map((o) => `${JSON.stringify(o)}\n`).join(''));
    return server.path;
  }

  function deps(toolLister: ToolLister = fixtureToolLister, terminal = NO_TERMINAL, env: Record<string, string> = MODEL_ENV): SpecDeps {
    stdout = [];
    stderr = [];
    return {
      ...terminal,
      clock: () => CLOCK,
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: async (path, text) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text, 'utf8');
      },
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      env,
      createToolLister: () => toolLister,
      createModel: () => createFakeModel(),
      createDeadLetterSink: () => createMemoryDeadLetterSink(),
    };
  }

  const summary = (): Summary => JSON.parse(stdout.join('\n')) as Summary;
  const readReport = async (path: string): Promise<SpecReport> => SpecReportSchema.parse(JSON.parse(await readFile(path, 'utf8')));

  it('spec_ordersWithV1Observation_writesReportsWithZeroFindingsAndExits0', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')]);

    const exitCode = await spec(['--server', dir], deps());

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(summary().reports).toEqual({ json: join(dir, 'reports', '2026-10-01-spec.json'), markdown: join(dir, 'reports', '2026-10-01-spec.md') });
    expect(summary().findings).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
    expect((await readReport(summary().reports.json)).findings).toEqual([]);
    expect(await readFile(summary().reports.markdown, 'utf8')).toContain('orders');
  });

  it('spec_newestObservationIsRemovedEndpoint_reportEqualsTheFixtureApartFromGeneratedAt', async () => {
    const dir = await setUp([
      await specObservation('v2-removed-endpoint', '2026-09-30T00:00:00.000Z'),
      await specObservation('v1', '2026-09-01T00:00:00.000Z'),
    ]);

    const exitCode = await spec(['--server', dir], deps());

    expect(exitCode).toBe(0);
    const report = await readReport(summary().reports.json);
    const expected = await loadSpecReportFixture('v2-removed-endpoint');
    expect({ ...report, generatedAt: expected.generatedAt }).toEqual(expected);
    expect(summary().spec).toEqual(report.spec);
    expect(Object.values(summary().findings).reduce((a, b) => a + b, 0)).toBe(report.findings.length);
  });

  it('spec_rulesOnlyWithoutModelConfig_writesTheSameReport', async () => {
    const dir = await setUp([
      await specObservation('v2-removed-endpoint', '2026-09-30T00:00:00.000Z'),
      await specObservation('v1', '2026-09-01T00:00:00.000Z'),
    ]);

    const exitCode = await spec(['--server', dir, '--rules-only'], deps(fixtureToolLister, NO_TERMINAL, {}));

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const report = await readReport(summary().reports.json);
    const expected = await loadSpecReportFixture('v2-removed-endpoint');
    expect({ ...report, generatedAt: expected.generatedAt }).toEqual(expected);
  });

  it('spec_noModelConfig_exits1NamingTheVariable', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')]);

    const exitCode = await spec(['--server', dir], deps(fixtureToolLister, NO_TERMINAL, {}));

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('OPENROUTER_API_KEY');
    expect(stdout).toEqual([]);
  });

  it('spec_noSpecObservation_exits1NamingTheLog', async () => {
    const dir = await setUp([]);

    const exitCode = await spec(['--server', dir], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(join(dir, 'observations.jsonl'));
    expect(stderr.join('\n')).toContain('no spec observation');
    expect(stdout).toEqual([]);
  });

  it('spec_noObservationLog_exits1NamingTheFile', async () => {
    const dir = await setUp([]);
    await rm(join(dir, 'observations.jsonl'));

    const exitCode = await spec(['--server', dir], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(`${join(dir, 'observations.jsonl')}: missing`);
  });

  it('spec_repoWithoutApiSnapshot_exits1NamingTheFile', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')], { withApi: false });

    const exitCode = await spec(['--server', dir], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('api-snapshot.yaml: missing');
  });

  it('spec_staleBindings_exits1WithTheBindingsMessage', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')]);
    const withoutDeleteOrder: ToolLister = {
      listTools: async (worktree) => (await fixtureToolLister.listTools(worktree)).filter((tool) => tool.name !== 'delete_order'),
    };

    const exitCode = await spec(['--server', dir], deps(withoutDeleteOrder));

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('Invalid tool bindings');
    expect(stderr.join('\n')).toContain('delete_order');
  });

  it('spec_unreadableChangelog_exits1NamingTheFile', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')]);
    const changelog = join(dir, 'CHANGELOG.md');

    const exitCode = await spec(['--server', dir, '--changelog', changelog], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(changelog);
  });

  it('spec_inATerminal_printsTheSummaryToStderr', async () => {
    const dir = await setUp([await specObservation('v1', '2026-09-30T00:00:00.000Z')]);

    const exitCode = await spec(['--server', dir], deps(fixtureToolLister, A_TERMINAL));

    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(stderr).toEqual([`spec · orders · Orders API 1.0.0 → 1.0.0\n\n  ✓ no findings\n  → ${join(dir, 'reports', '2026-10-01-spec.md')}`]);
  });
});
