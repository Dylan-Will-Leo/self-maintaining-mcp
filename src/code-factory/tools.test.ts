import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ToolInputParsingException } from '@langchain/core/tools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createRepoFixture, loadAgentLlmFixture, type RepoFixture } from '../../test/fixtures.js';
import { ALLOWED_CHILD_ENV } from './child-env.js';
import type { Run } from './git-client.js';
import { createWorkspaceTools, ToolRejected, type WorkspaceTools } from './tools.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const newFilePatch = (path: string, lines = ['hello']): string =>
  [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`), ''].join('\n');

const serverYamlPatch = (from: string, to: string): string =>
  ['--- a/server.yaml', '+++ b/server.yaml', '@@ -1 +1 @@', `-${from}`, `+${to}`, ''].join('\n');

const UNSAFE_PATHS = [
  ['ParentDirectory', '../outside.txt', 'outside the worktree'],
  ['AbsolutePath', join(tmpdir(), 'not-in-worktree.txt'), 'relative to the worktree'],
  ['SymlinkOutOfWorktree', 'escape/secret.txt', 'symlink leads outside'],
  ['GitDirectory', '.git/config', '.git is off limits'],
] as const;

const CHECK_TIMEOUT = 60_000;
const PRINT_ENV_NAMES = "process.stdout.write('ENV ' + JSON.stringify(Object.keys(process.env)) + '\\n');\n";

const stubParentSecrets = (): void => {
  vi.stubEnv('OPENROUTER_API_KEY', 'fake-openrouter-key-0000');
  vi.stubEnv('GITHUB_TOKEN', 'fake-github-token-0000');
  vi.stubEnv('PARENT_ONLY_SETTING', 'fake-parent-value');
};

const rejectionOf = (call: Promise<unknown>): Promise<unknown> => call.then(() => expect.fail('the call was not rejected'), (error: unknown) => error);

describe('createWorkspaceTools', () => {
  let repo: RepoFixture;
  let outside: string;
  let tools: WorkspaceTools;
  let statusBefore: string;

  beforeEach(async () => {
    repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    outside = await mkdtemp(join(tmpdir(), 'outside-'));
    await writeFile(join(outside, 'secret.txt'), 'fake-secret\n');
    await symlink(outside, join(repo.path, 'escape'), 'junction');
    tools = await createWorkspaceTools(repo.path, run);
    statusBefore = await git(repo.path, 'status', '--porcelain');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await repo.cleanup();
    await rm(outside, { recursive: true, force: true });
  });

  const firstLine = async (): Promise<string> => (await readFile(join(repo.path, 'server.yaml'), 'utf8')).split('\n')[0] ?? '';


  it('readFile_fileInWorktree_returnsContent', async () => {
    expect(await tools.readFile.invoke({ path: 'server.yaml' })).toBe(await readFile(join(repo.path, 'server.yaml'), 'utf8'));
  });

  it.each(UNSAFE_PATHS)('readFile_%s_isRejected', async (_, path, reason) => {
    const error = await rejectionOf(tools.readFile.invoke({ path }));

    expect(error).toBeInstanceOf(ToolRejected);
    expect(error).toHaveProperty('message', expect.stringContaining(reason));
  });

  it('search_matchingText_returnsFileAndLine', async () => {
    const line = await firstLine();

    expect(await tools.search.invoke({ query: line })).toContain(`server.yaml:1:${line}`);
  });

  it('search_noMatch_saysSo', async () => {
    expect(await tools.search.invoke({ query: 'text-that-appears-nowhere-0000' })).toBe('No matches');
  });

  it('search_pathOutsideWorktree_isRejected', async () => {
    await expect(tools.search.invoke({ query: 'fake-secret', path: 'escape' })).rejects.toThrow(ToolRejected);
  });

  it('applyPatch_patchFromGitDiff_changesWorktree', async () => {
    const original = await readFile(join(repo.path, 'server.yaml'), 'utf8');
    const changed = original.replace(await firstLine(), `${await firstLine()} # patched`);
    await writeFile(join(repo.path, 'server.yaml'), changed);
    const patch = `${await git(repo.path, 'diff')}\n`;
    await git(repo.path, 'checkout', '--', 'server.yaml');

    await tools.applyPatch.invoke({ patch });

    expect(await readFile(join(repo.path, 'server.yaml'), 'utf8')).toBe(changed);
  });

  it.each(UNSAFE_PATHS)('applyPatch_%s_isRejectedAndWorktreeUnchanged', async (_, path, reason) => {
    const error = await rejectionOf(tools.applyPatch.invoke({ patch: newFilePatch(path) }));

    expect(error).toBeInstanceOf(ToolRejected);
    expect(error).toHaveProperty('message', expect.stringContaining(reason));

    expect(await git(repo.path, 'status', '--porcelain')).toBe(statusBefore);
  });

  it('applyPatch_overLineLimit_isRejectedAndWorktreeUnchanged', async () => {
    const lines = Array.from({ length: 401 }, (_, i) => `line ${i}`);

    await expect(tools.applyPatch.invoke({ patch: newFilePatch('big.txt', lines) })).rejects.toThrow(ToolRejected);

    expect(await git(repo.path, 'status', '--porcelain')).toBe(statusBefore);
  });

  it.each([
    ['tester-write-real-hunk-count-short', 'test/server.test.ts', 'listTools_createRefund_requiresReason'],
    ['tester-write-real-hunk-count-long', 'test/tool-schema.test.ts', 'listTools_listOrders_statusIsTypedAndReadOnly'],
  ] as const)('applyPatch_%s_appliesEveryLineDespiteTheMiscountedHunk', async (fixture, path, testName) => {
    const { patch } = (await loadAgentLlmFixture(fixture)) as { patch: string };

    await tools.applyPatch.invoke({ patch });

    const written = await readFile(join(repo.path, path), 'utf8');
    expect(written).toContain(testName);
    expect(written.trimEnd().endsWith('});')).toBe(true);
    expect(written.split('\n').filter((line) => line.startsWith('it(')).length).toBe(written.split('\n').filter((line) => line === '});').length);
  });

  it('applyPatch_patchThatDoesNotApply_isRejectedAndWorktreeUnchanged', async () => {
    const patch = [serverYamlPatch('no such line', 'replaced'), newFilePatch('also-new.txt')].join('');

    await expect(tools.applyPatch.invoke({ patch })).rejects.toThrow(ToolRejected);

    expect(await git(repo.path, 'status', '--porcelain')).toBe(statusBefore);
  });

  it('applyPatch_newSymlink_isRejected', async () => {
    const patch = ['diff --git a/link b/link', 'new file mode 120000', '--- /dev/null', '+++ b/link', '@@ -0,0 +1 @@', `+${outside}`, '\\ No newline at end of file', ''].join('\n');

    await expect(tools.applyPatch.invoke({ patch })).rejects.toThrow(ToolRejected);
  });

  it.each(['npm test; rm -rf ~', 'npm install', 'rm -rf /', 'npm run build'])('runCommand_%s_isRejected', async (command) => {
    const fromModel: { invoke(input: unknown): Promise<unknown> } = tools.runCommand;

    await expect(fromModel.invoke({ command })).rejects.toThrow(ToolInputParsingException);
  });

  it('runCommand_allowedCommand_runsNpmInWorktreeAndKeepsLast200Lines', async () => {
    const output = Array.from({ length: 250 }, (_, i) => `line ${i}`).join('\n');
    const fakeRun = vi.fn<Run>().mockResolvedValue({ stdout: output, stderr: '' });
    const fakeTools = await createWorkspaceTools(repo.path, fakeRun);

    const result = await fakeTools.runCommand.invoke({ command: 'npm run lint' });

    expect(fakeRun).toHaveBeenCalledWith('npm', ['run', 'lint'], expect.objectContaining({ timeout: 300_000 }));
    expect(result.split('\n')).toEqual(['exit code 0', ...Array.from({ length: 200 }, (_, i) => `line ${i + 50}`)]);
  });

  it('runCommand_secretsInParentEnv_passesOnlyAllowedNames', async () => {
    stubParentSecrets();
    const fakeRun = vi.fn<Run>().mockResolvedValue({ stdout: '', stderr: '' });
    const fakeTools = await createWorkspaceTools(repo.path, fakeRun);

    await fakeTools.runCommand.invoke({ command: 'npm test' });

    const env = fakeRun.mock.calls[0]?.[2].env ?? {};
    expect(env).toMatchObject({ NODE_ENV: 'test' });
    expect(Object.keys(env).filter((name) => !ALLOWED_CHILD_ENV.includes(name))).toEqual([]);
  });

  it('runCommand_realNpmTestWithSecretsInParentEnv_checkPassesWithoutThem', { timeout: CHECK_TIMEOUT }, async () => {
    stubParentSecrets();
    await writeFile(join(repo.path, 'package.json'), JSON.stringify({ name: 'env-check', private: true, scripts: { test: 'node print-env.mjs' } }));
    await writeFile(join(repo.path, 'print-env.mjs'), PRINT_ENV_NAMES);

    const result = await tools.runCommand.invoke({ command: 'npm test' });

    const names = z.array(z.string()).parse(JSON.parse(/^ENV (.*)$/m.exec(result)?.[1] ?? 'null'));
    expect(result.split('\n')[0]).toBe('exit code 0');
    expect(names).toContain('NODE_ENV');
    expect(names.filter((name) => ['OPENROUTER_API_KEY', 'GITHUB_TOKEN', 'PARENT_ONLY_SETTING'].includes(name))).toEqual([]);
  });

  it('runCommand_timedOut_saysSoWithOutput', async () => {
    const timeout = Object.assign(new Error('Command failed'), { code: null, killed: true, signal: 'SIGTERM', stdout: 'RUN server.test.ts', stderr: '' });
    const fakeTools = await createWorkspaceTools(repo.path, vi.fn<Run>().mockRejectedValue(timeout));

    expect(await fakeTools.runCommand.invoke({ command: 'npm test' })).toBe('timed out after 5 minutes\nRUN server.test.ts');
  });

  it('runCommand_failingCommand_returnsExitCodeAndOutput', async () => {
    const failure = Object.assign(new Error('Command failed'), { code: 1, stdout: 'FAIL server.test.ts', stderr: '' });
    const fakeTools = await createWorkspaceTools(repo.path, vi.fn<Run>().mockRejectedValue(failure));

    expect(await fakeTools.runCommand.invoke({ command: 'npm test' })).toBe('exit code 1\nFAIL server.test.ts');
  });
});
