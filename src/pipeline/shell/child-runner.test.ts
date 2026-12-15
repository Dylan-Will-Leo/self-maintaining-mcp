import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createChildRunner, type ChildRunnerDeps } from './child-runner.js';
import { INTERRUPTED_EXIT } from './shell.js';

type Recorded = { readonly rawMode: boolean[]; readonly listeners: string[] };

function aRunner(script: string): { readonly run: ReturnType<typeof createChildRunner>; readonly recorded: Recorded } {
  const recorded: Recorded = { rawMode: [], listeners: [] };
  const deps: ChildRunnerDeps = {
    spawn,
    command: [process.execPath, '-e', script],
    env: { PATH: process.env['PATH'] },
    setRawMode: (on) => recorded.rawMode.push(on),
    signals: { on: () => recorded.listeners.push('on'), off: () => recorded.listeners.push('off') },
  };
  return { run: createChildRunner(deps), recorded };
}

describe('createChildRunner', () => {
  it('createChildRunner_commandPrintsJsonAndFails_returnsItsStdoutLinesAndExitCode', async () => {
    const { run } = aRunner('process.stdout.write(JSON.stringify(process.argv.slice(1)) + "\\n"); process.exitCode = 3');

    expect(await run(['adapt', '--rules-only'])).toEqual({ exitCode: 3, stdout: ['["adapt","--rules-only"]'] });
  });

  it('createChildRunner_whileTheCommandRuns_turnsRawModeOffAndIgnoresCtrlCThenRestoresBoth', async () => {
    const { run, recorded } = aRunner('');

    await run([]);

    expect(recorded).toEqual({ rawMode: [false, true], listeners: ['on', 'off'] });
  });

  it.skipIf(process.platform === 'win32')('createChildRunner_commandStoppedByCtrlC_exits130', async () => {
    const { run } = aRunner('process.kill(process.pid, "SIGINT"); setTimeout(() => undefined, 5000)');

    expect((await run([])).exitCode).toBe(INTERRUPTED_EXIT);
  });

  it('createChildRunner_binaryMissing_rejectsAndStillRestoresTheTerminal', async () => {
    const recorded: Recorded = { rawMode: [], listeners: [] };
    const run = createChildRunner({
      spawn,
      command: ['/no/such/node-binary'],
      env: {},
      setRawMode: (on) => recorded.rawMode.push(on),
      signals: { on: () => recorded.listeners.push('on'), off: () => recorded.listeners.push('off') },
    });

    await expect(run([])).rejects.toThrow(/ENOENT/);
    expect(recorded).toEqual({ rawMode: [false, true], listeners: ['on', 'off'] });
  });
});
