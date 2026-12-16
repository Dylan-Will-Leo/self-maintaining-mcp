import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture, createServerFolderFixture, type RepoFixture } from '../../test/fixtures.js';
import { aRegistryDeps } from '../../test/registry-deps.js';
import { type CommandIo, createCommands, type RegisteredCommand } from './registry.js';

const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];

type Captured = { readonly io: CommandIo; readonly stdout: string[]; readonly stderr: string[] };

const captured = (): Captured => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { io: { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) }, stdout, stderr };
};

// The required flags, filled, plus one more: a string option gets a value, a boolean none.
function argvWith(command: RegisteredCommand, option: string): string[] {
  const flag = (name: string): string[] => (command.info.options[name]?.type === 'boolean' ? [`--${name}`] : [`--${name}`, 'value']);
  return [...command.info.required.filter((name) => name !== option).flatMap(flag), ...flag(option)];
}

describe('createCommands', () => {
  const cleanups: RepoFixture[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function anOrdersFolder(): Promise<string> {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(server);
    return server.path;
  }

  it('createCommands_adaptRulesOnly_writesToTheGivenIo', async () => {
    const commands = createCommands(aRegistryDeps());
    const output = captured();

    const exitCode = await commands.adapt?.run(['--server', await anOrdersFolder(), ...WINDOW, '--rules-only'], output.io);

    expect(exitCode).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(JSON.parse(output.stdout.join('\n'))).toMatchObject({ findings: { critical: 0, high: 0, medium: 0, low: 0 } });
  });

  it('createCommands_twoRunsWithDifferentIo_keepTheirOutputApart', async () => {
    const commands = createCommands(aRegistryDeps());
    const [first, second] = [captured(), captured()];
    const [orders, other] = await Promise.all([anOrdersFolder(), anOrdersFolder()]);

    await Promise.all([commands.adapt?.run(['--server', orders, ...WINDOW, '--rules-only'], first.io), commands.adapt?.run(['--server', other, '--until', 'not-a-time'], second.io)]);

    const written = JSON.parse(first.stdout.join('\n')) as { readonly reports: { readonly json: string } };
    expect(written.reports.json).toBe(join(orders, 'reports', '2026-09-30-adapt.json'));
    expect(first.stdout.join('\n')).not.toContain(basename(other));
    expect(first.stderr).toEqual([]);
    expect(second.stdout).toEqual([]);
    expect(second.stderr).toEqual([commands.adapt?.info.usage]);
  });

  it('createCommands_terminalInTheIo_overridesTheRegistrys', async () => {
    const commands = createCommands(aRegistryDeps({ isTty: true, stdoutIsTty: true }));
    const output = captured();

    await commands.adapt?.run(['--server', await anOrdersFolder(), ...WINDOW, '--rules-only'], { ...output.io, terminal: { isTty: false, stdoutIsTty: false, columns: 80, stdoutColumns: 80, colour: false } });

    expect(() => JSON.parse(output.stdout.join('\n')) as unknown).not.toThrow();
  });

  describe('parity', () => {
    const commands = Object.values(createCommands(aRegistryDeps()));

    it.each(commands.map((command) => [command.info.name, command] as const))('%s_hasASummaryAndUsageNamingIt', (name, { info }) => {
      expect(info.summary).toMatch(/^[A-Z].{10,}[^.]$/);
      expect(info.usage.startsWith(`Usage: self-maintaining-mcp ${name} `)).toBe(true);
    });

    it.each(commands.flatMap((command) => Object.keys(command.info.options).map((option) => [command.info.name, option, command] as const)))('%s_option%s_isAcceptedByItsParser', (_, option, command) => {
      expect(command.parses(argvWith(command, option))).toBe(true);
    });

    it.each(commands.map((command) => [command.info.name, command] as const))('%s_unknownFlag_isRefusedByItsParser', (_, command) => {
      expect(command.parses([...command.info.required.flatMap((name) => [`--${name}`, 'value']), '--not-an-option'])).toBe(false);
    });
  });

  it('createCommands_commandsThatLeaveTheMachine_askForConfirmation', () => {
    const commands = createCommands(aRegistryDeps());
    const confirms = Object.fromEntries(Object.entries(commands).flatMap(([name, { info }]) => (info.confirm === undefined ? [] : [[name, info.confirm]])));
    const cliOnly = Object.entries(commands).flatMap(([name, { info }]) => (info.cliOnly === true ? [name] : []));

    expect(confirms).toEqual({ factory: { unless: 'dry-run' }, revise: 'always', learn: 'always' });
    expect(cliOnly).toEqual(['collect-spec', 'ui']);
  });
});
