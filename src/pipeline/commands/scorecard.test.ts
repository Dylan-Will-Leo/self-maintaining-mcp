import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createRepoFixture, createServerFolderFixture, type RepoFixture } from '../../../test/fixtures.js';
import { tracesOf } from '../../../test/trace-fixtures.js';
import type { Trace } from '../../code-factory/index.js';
import { scorecard, type ScorecardDeps } from './scorecard.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const ENV = { OPENROUTER_API_KEY: 'fake-openrouter-key', ADAPT_MODEL_ANALYSER: 'fake/analyser' };

describe('scorecard', () => {
  const cleanups: RepoFixture[] = [];
  let stdout: string[];
  let stderr: string[];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function aServerWithTraces(traces: readonly Trace[]): Promise<string> {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(repo, server);
    await writeFile(join(server.path, 'traces.jsonl'), traces.map((trace) => `${JSON.stringify(trace)}\n`).join(''));
    return server.path;
  }

  function deps(): ScorecardDeps {
    stdout = [];
    stderr = [];
    return {
      ...NO_TERMINAL,
      clock: () => new Date('2026-12-01T00:00:00.000Z'),
      env: ENV,
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: (path, text) => writeFile(path, text, 'utf8'),
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      createEmbeddings: () => createFakeEmbeddings(),
    };
  }

  const toolDesign = () => (JSON.parse(stdout.join('\n')) as { scores: { agent: string; workItems: number; merged: number }[] }).scores.filter((score) => score.agent === 'tool-design');

  it('scorecard_twoServerFolders_scoresTheirTracesTogether', async () => {
    const servers = [await aServerWithTraces(tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged' })), await aServerWithTraces(tracesOf({ run: 'run-b', lessons: 1, outcome: 'closed' }))];

    const exitCode = await scorecard(servers.flatMap((dir) => ['--server', dir]), deps());

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(toolDesign()).toEqual([expect.objectContaining({ workItems: 2, merged: 1 })]);
  });

  it('scorecard_sinceAfterEveryWorkItem_printsNoRows', async () => {
    const server = await aServerWithTraces(tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged', ts: '2026-11-01T00:00:00.000Z' }));

    const exitCode = await scorecard(['--server', server, '--since', '2026-11-15T00:00:00.000Z'], deps());

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout.join('\n'))).toEqual({ window: { from: '2026-11-15T00:00:00.000Z' }, scores: [] });
  });

  it('scorecard_untilNotATime_exits2WithUsage', async () => {
    const server = await aServerWithTraces([]);

    const exitCode = await scorecard(['--server', server, '--until', 'last week'], deps());

    expect(exitCode).toBe(2);
    expect(stderr.join('\n')).toContain('Usage: self-maintaining-mcp scorecard');
  });
});
