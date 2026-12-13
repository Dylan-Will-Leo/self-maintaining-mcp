import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeModel, unusedModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServerFolderFixture, fixtureToolLister, loadReportFixture, type RepoFixture } from '../../../test/fixtures.js';
import { type AdaptReport, AdaptReportSchema, createJsonlDeadLetterSink, createModel, type UsageEvent } from '../../mcp/index.js';
import { globFiles } from '../source-files.js';
import { eventsInWindow } from '../usage-log.js';
import { adapt, type AdaptDeps } from './adapt.js';
import { A_TERMINAL, INTERACTIVE, NO_TERMINAL } from '../../../test/terminal.js';

const CLOCK = new Date('2026-10-01T00:00:00.000Z');
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const MODEL_ENV = { OPENROUTER_API_KEY: 'fake-openrouter-key', ADAPT_MODEL_ANALYSER: 'fake/analyser' };

type Summary = {
  readonly reports: { readonly json: string; readonly markdown: string };
  readonly findings: Readonly<Record<string, number>>;
  readonly skipped: readonly unknown[];
  readonly deadLetters: readonly unknown[];
};

describe('adapt', () => {
  const cleanups: RepoFixture[] = [];
  let stdout: string[];
  let stderr: string[];
  let modelCalls: number;

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function setUp(mcp: string, folder: string): Promise<string> {
    const repo = await createRepoFixture({ mcp, config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const server = await createServerFolderFixture(folder, repo.path);
    cleanups.push(server);
    return server.path;
  }

  function deps({ env = MODEL_ENV, model = createFakeModel(), terminal = NO_TERMINAL }: { env?: Record<string, string>; model?: BaseChatModel; terminal?: typeof NO_TERMINAL } = {}): AdaptDeps {
    stdout = [];
    stderr = [];
    modelCalls = 0;
    return {
      ...terminal,
      clock: () => CLOCK,
      env,
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: async (path, text) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text, 'utf8');
      },
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      glob: globFiles,
      realpath,
      createToolLister: () => fixtureToolLister,
      createModel: () => {
        modelCalls += 1;
        return model;
      },
      createDeadLetterSink: createJsonlDeadLetterSink,
    };
  }

  const summary = (): Summary => JSON.parse(stdout.join('\n')) as Summary;
  const readReport = async (path: string): Promise<AdaptReport> => AdaptReportSchema.parse(JSON.parse(await readFile(path, 'utf8')));

  it('adapt_ordersRulesOnly_writesReportsWithZeroFindingsAndExits0', async () => {
    const dir = await setUp('healthy', 'orders');

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {} }));

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(summary().reports).toEqual({ json: join(dir, 'reports', '2026-09-30-adapt.json'), markdown: join(dir, 'reports', '2026-09-30-adapt.md') });
    expect(summary().findings).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
    expect(summary().deadLetters).toEqual([]);
    const report = await readReport(summary().reports.json);
    expect(report.findings).toEqual([]);
    expect(report.window).toEqual({ from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T23:59:59.000Z' });
    expect(await readFile(summary().reports.markdown, 'utf8')).toContain('orders');
  });

  it('adapt_rulesOnly_neverBuildsAModelOrReadsTheEnvironment', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {} }));

    expect(exitCode).toBe(0);
    expect(modelCalls).toBe(0);
  });

  it('adapt_looseSchema_yieldsTheSameFindingsAsTheReportFixture', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    const exitCode = await adapt(['--server', dir, ...WINDOW], deps());

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(modelCalls).toBe(1);
    const { findings } = await loadReportFixture('loose-schema');
    expect((await readReport(summary().reports.json)).findings).toEqual(findings);
    const count = (urgency: string) => findings.filter((finding) => finding.urgency === urgency).length;
    expect(summary().findings).toEqual({ critical: count('critical'), high: count('high'), medium: count('medium'), low: count('low') });
  });

  it('adapt_stdoutATerminal_printsTheSummaryToStdoutInsteadOfTheJson', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {}, terminal: INTERACTIVE }));

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toHaveLength(1);
    expect(stdout[0]).toMatch(/^adapt · orders · 2026-09-01 → 2026-09-30 · rules only\n/);
    expect(stdout[0]).toContain('● critical  rug-pull');
  });

  it('adapt_stdoutATerminalWithJsonFlag_printsOnlyTheSameJsonLine', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');
    await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {} }));
    const plainStdout = stdout;

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only', '--json'], deps({ env: {}, terminal: INTERACTIVE }));

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual(plainStdout);
  });

  it('adapt_stdoutAPipeStderrATerminal_printsTheSummaryToStderrAndTheSameJsonToStdout', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');
    await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {} }));
    const plainStdout = stdout;

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {}, terminal: A_TERMINAL }));

    expect(exitCode).toBe(0);
    expect(stdout).toEqual(plainStdout);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toMatch(/^adapt · orders · 2026-09-01 → 2026-09-30 · rules only\n/);
    expect(stderr[0]).toContain('● critical  rug-pull');
    expect(stderr[0]).toContain(`→ ${join(dir, 'reports', '2026-09-30-adapt.md')}`);
  });

  it('adapt_notATerminal_printsNothingToStderr', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {}, terminal: NO_TERMINAL }));

    expect(stderr).toEqual([]);
    expect(stdout).toHaveLength(1);
  });

  it('adapt_failingModelStep_writesDeadLettersKeepsRuleFindingsAndExits1', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    const exitCode = await adapt(['--server', dir, ...WINDOW], deps({ model: unusedModel() }));

    expect(exitCode).toBe(1);
    const report = await readReport(summary().reports.json);
    expect(report.deadLetters.length).toBeGreaterThan(0);
    expect(report.deadLetters.every((deadLetter) => deadLetter.method === 'model')).toBe(true);
    expect(report.findings.map((finding) => finding.analyser)).toEqual(['rug-pull', 'tool-schema']);
    const written = (await readFile(join(dir, 'dead-letters.jsonl'), 'utf8')).trim().split('\n');
    expect(written).toHaveLength(report.deadLetters.length);
  });

  it('adapt_analyserModelHasAPrice_reportsTheRunCost', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');
    const env = { ...MODEL_ENV, ADAPT_MODEL_PRICES: '{"fake/analyser":{"input":2,"output":10}}' };

    await adapt(['--server', dir, ...WINDOW], deps({ env, model: createFakeModel({}, { inputTokens: 1000, outputTokens: 100 }) }));

    const { cost } = await readReport(summary().reports.json);
    expect(cost?.calls).toBeGreaterThan(0);
    expect(cost?.totalUsd).toBeCloseTo((cost?.calls ?? 0) * 0.003, 10);
    expect(cost?.unpriced).toBeUndefined();
  });

  it('adapt_analyserModelHasNoPrice_countsTokensAndSaysTheCostIsUnpriced', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    const exitCode = await adapt(['--server', dir, ...WINDOW], deps({ model: createFakeModel({}, { inputTokens: 1000, outputTokens: 100 }) }));

    expect(exitCode).toBe(0);
    const { cost } = await readReport(summary().reports.json);
    expect(cost).toEqual(expect.objectContaining({ totalUsd: 0, unpriced: true }));
    expect(await readFile(summary().reports.markdown, 'utf8')).toMatch(/Model cost: unpriced, \d+ calls?, \d+ input and \d+ output tokens/);
  });

  it('adapt_rulesOnly_reportsZeroCost', async () => {
    const dir = await setUp('loose-schema', 'loose-schema');

    await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps({ env: {} }));

    expect((await readReport(summary().reports.json)).cost).toEqual({ totalUsd: 0, inputTokens: 0, outputTokens: 0, calls: 0, byAnalyser: {} });
  });

  describe('with the claude-code provider', () => {
    const CLAUDE_ENV = { ADAPT_MODEL_PROVIDER: 'claude-code', ADAPT_MODEL_ANALYSER: 'haiku', PATH: '/usr/bin:/bin', HOME: '/home/fake' };
    const envelope = (fields: Record<string, unknown>) =>
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', usage: { input_tokens: 10, output_tokens: 5 }, ...fields });
    const claudeDeps = (stdout: string): AdaptDeps => ({
      ...deps({ env: CLAUDE_ENV }),
      createModel: (config, role, settings) => createModel(config, role, settings, () => Promise.resolve({ stdout })),
    });

    it('adapt_claudeCodeProvider_yieldsTheSameFindingsAsTheFakeModel', async () => {
      const dir = await setUp('loose-schema', 'loose-schema');

      const exitCode = await adapt(['--server', dir, ...WINDOW], claudeDeps(envelope({ structured_output: { findings: [] } })));

      expect(stderr).toEqual([]);
      expect(exitCode).toBe(0);
      expect((await readReport(summary().reports.json)).findings).toEqual((await loadReportFixture('loose-schema')).findings);
    });

    it('adapt_claudeCodeCallFails_deadLettersTheModelStepAndExits1', async () => {
      const dir = await setUp('loose-schema', 'loose-schema');

      const exitCode = await adapt(['--server', dir, ...WINDOW], claudeDeps(envelope({ is_error: true, subtype: 'error_max_budget' })));

      expect(exitCode).toBe(1);
      const report = await readReport(summary().reports.json);
      expect(report.deadLetters.length).toBeGreaterThan(0);
      expect(report.findings.map((finding) => finding.analyser)).toEqual(['rug-pull', 'tool-schema']);
    });
  });

  it('adapt_noWindow_endsAtTheClockAndStartsConfidentWindowDaysBefore', async () => {
    const dir = await setUp('healthy', 'orders');

    await adapt(['--server', dir, '--rules-only'], deps());

    const report = await readReport(summary().reports.json);
    expect(report.window).toEqual({ from: '2026-09-03T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z' });
    expect(summary().reports.json).toBe(join(dir, 'reports', '2026-10-01-adapt.json'));
  });

  it('adapt_modelWithoutEnvironment_exits1NamingTheVariable', async () => {
    const dir = await setUp('healthy', 'orders');

    const exitCode = await adapt(['--server', dir, ...WINDOW], deps({ env: {} }));

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('OPENROUTER_API_KEY');
    expect(stdout).toEqual([]);
    expect(modelCalls).toBe(0);
  });

  it.each([
    ['an invalid --since', ['--since', 'yesterday']],
    ['an invalid --until', ['--until', '2026-13-45']],
  ])('adapt_%s_exits2WithUsage', async (_name, args) => {
    const dir = await setUp('healthy', 'orders');

    const exitCode = await adapt(['--server', dir, ...args, '--rules-only'], deps());

    expect(exitCode).toBe(2);
    expect(stderr.join('\n')).toContain('Usage: self-maintaining-mcp adapt');
  });

  it('adapt_sinceNotBeforeUntil_exits1', async () => {
    const dir = await setUp('healthy', 'orders');

    const exitCode = await adapt(['--server', dir, '--since', '2026-10-01T00:00:00Z', '--until', '2026-09-01T00:00:00Z', '--rules-only'], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('must be before');
  });

  it('adapt_missingUsageLog_exits1NamingTheFile', async () => {
    const dir = await setUp('healthy', 'orders');
    await rm(join(dir, 'usage.jsonl'));

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(join(dir, 'usage.jsonl'));
  });

  it('adapt_invalidUsageLogLine_exits1NamingTheFileAndLine', async () => {
    const dir = await setUp('healthy', 'orders');
    await writeFile(join(dir, 'usage.jsonl'), '{"ts":\n');

    const exitCode = await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toMatch(/usage\.jsonl.*line 1/);
  });

});

describe('eventsInWindow', () => {
  const at = (ts: string) => ({ ts }) as UsageEvent;

  it('eventsInWindow_keepsFromInclusiveAndUntilExclusive', () => {
    const events = [at('2026-08-31T23:59:59.999Z'), at('2026-09-01T00:00:00.000Z'), at('2026-09-15T12:00:00Z'), at('2026-09-30T00:00:00.000Z')];

    const kept = eventsInWindow(events, { from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T00:00:00.000Z' });

    expect(kept.map((event) => event.ts)).toEqual(['2026-09-01T00:00:00.000Z', '2026-09-15T12:00:00Z']);
  });
});
