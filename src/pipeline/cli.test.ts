import { describe, expect, it } from 'vitest';
import { runCli } from './cli.js';

describe('runCli', () => {
  it.each([
    ['no command', []],
    ['an unknown command', ['collect']],
  ])('runCli_%s_exits2ListingCommands', async (_, argv) => {
    const errors: string[] = [];

    const commands = { 'collect-spec': () => Promise.resolve(0) };

    expect(await runCli(argv, { commands, stderr: (line) => errors.push(line) })).toBe(2);
    expect(errors.join('\n')).toMatch(/Commands: collect-spec/);
  });

  it('runCli_knownCommand_passesRemainingArgsAndReturnsItsExitCode', async () => {
    const calls: (readonly string[])[] = [];

    const exitCode = await runCli(['collect-spec', '--ref', 'abc'], {
      commands: { 'collect-spec': (args) => (calls.push(args), Promise.resolve(1)) },
      stderr: () => undefined,
    });

    expect([exitCode, calls]).toEqual([1, [['--ref', 'abc']]]);
  });
});
