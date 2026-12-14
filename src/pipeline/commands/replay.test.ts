import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeModel, inTurn, unusedModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServerFolderFixture, fixtureToolLister, type RepoFixture } from '../../../test/fixtures.js';
import { type AdaptReport, AdaptReportSchema, createJsonlDeadLetterSink } from '../../mcp/index.js';
import { globFiles } from '../source-files.js';
import { adapt, type AdaptDeps } from './adapt.js';
import { replay } from './replay.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const CLOCK = new Date('2026-10-01T00:00:00.000Z');
const LATER = new Date('2026-10-02T00:00:00.000Z');
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const MODEL_ENV = { OPENROUTER_API_KEY: 'fake-openrouter-key', ADAPT_MODEL_ANALYSER: 'fake/analyser' };
const NAMING_FINDING = {
  target: 'list_orders',
  urgency: 'low',
  title: 'list_orders does not say what it filters on',
  evidence: [{ source: 'tools', ref: 'list_orders', detail: 'status is not described' }],
  suggestion: 'Say that status filters orders by their state.',
};

describe('replay', () => {
  const cleanups: RepoFixture[] = [];
  let stdout: string[];
  let stderr: string[];
  let modelCalls: number;

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function setUp(): Promise<string> {
    const repo = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const server = await createServerFolderFixture('loose-schema', repo.path);
    cleanups.push(server);
    return server.path;
  }

  function deps({ model = createFakeModel(), now = CLOCK }: { model?: BaseChatModel; now?: Date } = {}): AdaptDeps {
    stdout = [];
    stderr = [];
    modelCalls = 0;
    return {
      ...NO_TERMINAL,
      clock: () => now,
      env: MODEL_ENV,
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

  const readReport = async (path: string): Promise<AdaptReport> => AdaptReportSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const originalPath = (dir: string) => join(dir, 'reports', '2026-09-30-adapt.json');
  const replayedPath = (dir: string) => join(dir, 'reports', '2026-09-30-adapt-replayed.json');
  const deadLetterLines = async (dir: string) => (await readFile(join(dir, 'dead-letters.jsonl'), 'utf8')).trim().split('\n');

  async function failedRun(dir: string): Promise<AdaptReport> {
    await adapt(['--server', dir, ...WINDOW], deps({ model: unusedModel() }));
    return readReport(originalPath(dir));
  }

  const deadLetterId = (report: AdaptReport, analyser: string): string => {
    const deadLetter = report.deadLetters.find((d) => d.analyser === analyser);
    if (deadLetter === undefined) throw new Error(`no ${analyser} dead letter`);
    return deadLetter.id;
  };

  it('replay_modelDeadLetterWithMalformedThenValidOutput_writesReplayedReportWithTheFindings', async () => {
    const dir = await setUp();
    const original = await failedRun(dir);
    const id = deadLetterId(original, 'tool-naming');
    const model = createFakeModel({ 'tool-naming': inTurn({ findings: [{ target: 'list_orders' }] }, { findings: [NAMING_FINDING] }) });

    const exitCode = await replay(['--server', dir, '--dead-letter', id], deps({ model, now: LATER }));

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const replayed = await readReport(replayedPath(dir));
    expect(replayed.findings.filter((f) => f.analyser === 'tool-naming').map((f) => [f.method, f.title])).toEqual([['model', NAMING_FINDING.title]]);
    expect(replayed.deadLetters.map((d) => d.id)).toEqual(original.deadLetters.map((d) => d.id).filter((other) => other !== id));
    expect(replayed.generatedAt).toBe(LATER.toISOString());
    expect(await readFile(join(dir, 'reports', '2026-09-30-adapt-replayed.md'), 'utf8')).toContain(NAMING_FINDING.title);
    expect(JSON.parse(stdout.join('\n'))).toEqual(expect.objectContaining({ reports: { json: replayedPath(dir), markdown: join(dir, 'reports', '2026-09-30-adapt-replayed.md') } }));
  });

  it('replay_secondDeadLetter_buildsOnTheReplayedReport', async () => {
    const dir = await setUp();
    const original = await failedRun(dir);
    const model = createFakeModel({ 'tool-naming': { findings: [NAMING_FINDING] } });

    await replay(['--server', dir, '--dead-letter', deadLetterId(original, 'tool-naming')], deps({ model }));
    await replay(['--server', dir, '--dead-letter', deadLetterId(original, 'tool-overlap')], deps({ model }));

    const replayed = await readReport(replayedPath(dir));
    expect(replayed.deadLetters.map((d) => d.analyser)).not.toContain('tool-naming');
    expect(replayed.deadLetters.map((d) => d.analyser)).not.toContain('tool-overlap');
    expect(replayed.findings.map((f) => f.analyser)).toContain('tool-naming');
  });

  it('replay_rulesDeadLetter_rerunsTheRulesWithoutAModel', async () => {
    const dir = await setUp();
    await adapt(['--server', dir, ...WINDOW, '--rules-only'], deps());
    const original = await readReport(originalPath(dir));
    const deadLetter = { id: 'rules-dead-letter', server: 'orders', generatedAt: CLOCK.toISOString(), reason: 'boom', analyser: 'tool-schema', window: { from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T23:59:59.000Z' }, method: 'rules' };
    await writeFile(join(dir, 'dead-letters.jsonl'), `${JSON.stringify(deadLetter)}\n`);
    const withoutToolSchema = { ...original, findings: original.findings.filter((f) => f.analyser !== 'tool-schema'), deadLetters: [{ analyser: 'tool-schema', method: 'rules', id: deadLetter.id, reason: 'boom' }] };
    await writeFile(originalPath(dir), JSON.stringify(withoutToolSchema));

    const exitCode = await replay(['--server', dir, '--dead-letter', deadLetter.id], deps({ model: unusedModel() }));

    expect(exitCode).toBe(0);
    expect(modelCalls).toBe(0);
    const replayed = await readReport(replayedPath(dir));
    expect(replayed.findings.map((f) => f.analyser).sort()).toEqual(original.findings.map((f) => f.analyser).sort());
    expect(replayed.deadLetters).toEqual([]);
  });

  it('replay_unknownId_exits1NamingIt', async () => {
    const dir = await setUp();
    await failedRun(dir);

    const exitCode = await replay(['--server', dir, '--dead-letter', 'no-such-id'], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('no-such-id');
  });

  it('replay_stepFailsAgain_writesANewDeadLetterAndExits1', async () => {
    const dir = await setUp();
    const original = await failedRun(dir);
    const id = deadLetterId(original, 'tool-naming');
    const before = await deadLetterLines(dir);

    const exitCode = await replay(['--server', dir, '--dead-letter', id], deps({ model: unusedModel(), now: LATER }));

    expect(exitCode).toBe(1);
    expect(await deadLetterLines(dir)).toHaveLength(before.length + 1);
    const replayed = await readReport(replayedPath(dir));
    const naming = replayed.deadLetters.filter((d) => d.analyser === 'tool-naming');
    expect(naming).toHaveLength(1);
    expect(naming[0]?.id).not.toBe(id);
  });

  it('replay_missingArguments_printsUsageAndExits2', async () => {
    expect(await replay(['--server', 'servers/orders'], deps())).toBe(2);
    expect(stderr.join('\n')).toMatch(/^Usage: self-maintaining-mcp replay/);
  });
});
