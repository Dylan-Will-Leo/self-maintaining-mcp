import { describe, expect, it } from 'vitest';
import { InvalidSpec } from '../api/index.js';
import { InvalidReport } from '../code-factory/index.js';
import { defineCommand } from './command.js';
import { InvalidServerFolder } from './invalid-server-folder.js';

type Deps = { readonly stderr: (line: string) => void };

const USAGE = 'Usage: self-maintaining-mcp demo --server <dir> [--since <iso>] [--dry-run] [--report <file>...]';

function demo(run: (values: Readonly<Record<string, unknown>>, deps: Deps) => Promise<number> = () => Promise.resolve(0)) {
  return defineCommand({
    summary: 'A test command',
    usage: USAGE,
    options: { server: { type: 'string' }, since: { type: 'string' }, 'dry-run': { type: 'boolean' }, report: { type: 'string', multiple: true } },
    required: ['server'],
    run: (values, deps: Deps) => run(values, deps),
  });
}

describe('defineCommand', () => {
  const capture = () => {
    const errors: string[] = [];
    return { errors, deps: { stderr: (line: string) => errors.push(line) } };
  };

  it('command_validFlags_passesParsedValuesAndReturnsRunExitCode', async () => {
    const { errors, deps } = capture();
    const seen: Readonly<Record<string, unknown>>[] = [];

    const exitCode = await demo((values) => (seen.push(values), Promise.resolve(0)))(
      ['--server', 'servers/orders', '--dry-run', '--report', 'a.json', '--report', 'b.json'],
      deps,
    );

    expect(exitCode).toBe(0);
    expect(seen).toEqual([{ server: 'servers/orders', 'dry-run': true, report: ['a.json', 'b.json'], json: false }]);
    expect(errors).toEqual([]);
  });

  it.each([
    ['no flags', []],
    ['a missing required flag', ['--since', '2026-09-01T00:00:00Z']],
    ['an empty required flag', ['--server', '']],
    ['an unknown flag', ['--server', 'servers/orders', '--force']],
    ['a positional argument', ['--server', 'servers/orders', 'extra']],
    ['a string flag without a value', ['--server']],
  ])('command_%s_exits2WithUsageAndSkipsRun', async (_case, argv) => {
    const { errors, deps } = capture();
    let ran = false;

    const exitCode = await demo(() => ((ran = true), Promise.resolve(0)))(argv, deps);

    expect([exitCode, ran]).toEqual([2, false]);
    expect(errors.join('\n')).toContain(USAGE);
  });

  it.each([
    ['InvalidServerFolder', new InvalidServerFolder('servers/orders/pipeline.yaml', 'missing')],
    ['InvalidSpec', new InvalidSpec('spec is not YAML')],
    ['InvalidReport', new InvalidReport('reports/x.json', 'not JSON')],
  ])('command_runThrows%s_exits1WithTheMessage', async (_case, error) => {
    const { errors, deps } = capture();

    expect(await demo(() => Promise.reject(error))(['--server', 'servers/orders'], deps)).toBe(1);
    expect(errors).toEqual([error.message]);
  });

  it('command_runThrowsUnknownError_rethrowsSoTheStackReachesStderr', async () => {
    const { deps } = capture();
    const bug = new TypeError('cannot read properties of undefined');

    await expect(demo(() => Promise.reject(bug))(['--server', 'servers/orders'], deps)).rejects.toBe(bug);
  });

  it('command_jsonFlag_isAcceptedByEveryCommandAndPassedToRun', async () => {
    const { errors, deps } = capture();
    const seen: Readonly<Record<string, unknown>>[] = [];

    const exitCode = await demo((values) => (seen.push(values), Promise.resolve(0)))(['--server', 'servers/orders', '--json'], deps);

    expect([exitCode, errors]).toEqual([0, []]);
    expect(seen).toEqual([{ server: 'servers/orders', json: true }]);
  });

  it('command_options_listJsonForCompletion', () => {
    expect(Object.keys(demo().options)).toEqual(['server', 'since', 'dry-run', 'report', 'json']);
  });
});
