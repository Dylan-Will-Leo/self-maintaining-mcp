import { describe, expect, it } from 'vitest';
import { runCli } from './cli.js';
import type { CommandIo, RegisteredCommand } from './registry.js';

const aCommand = (name: string, run: RegisteredCommand['run'] = () => Promise.resolve(0)): RegisteredCommand => ({
  info: { name, summary: `The ${name} command`, usage: `Usage: self-maintaining-mcp ${name}`, options: {}, required: [] },
  parses: () => true,
  run,
});

describe('runCli', () => {
  it.each([
    ['no command', []],
    ['an unknown command', ['collect']],
  ])('runCli_%s_exits2ListingCommandsWithTheirSummaries', async (_, argv) => {
    const errors: string[] = [];

    const commands = { 'collect-spec': aCommand('collect-spec'), adapt: aCommand('adapt') };

    expect(await runCli(argv, { commands, io: { stdout: () => undefined, stderr: (line) => errors.push(line) } })).toBe(2);
    expect(errors.join('\n')).toBe(
      ['Usage: self-maintaining-mcp <command> [options]', 'Commands: collect-spec, adapt', '', '  collect-spec  The collect-spec command', '  adapt         The adapt command'].join('\n'),
    );
  });

  it('runCli_knownCommand_passesRemainingArgsAndIoAndReturnsItsExitCode', async () => {
    const calls: [readonly string[], CommandIo][] = [];
    const io: CommandIo = { stdout: () => undefined, stderr: () => undefined };

    const exitCode = await runCli(['collect-spec', '--ref', 'abc'], { commands: { 'collect-spec': aCommand('collect-spec', (args, given) => (calls.push([args, given]), Promise.resolve(1))) }, io });

    expect([exitCode, calls]).toEqual([1, [[['--ref', 'abc'], io]]]);
  });
});
