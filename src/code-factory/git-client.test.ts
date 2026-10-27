import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture } from '../../test/fixtures.js';
import { createGitClient } from './git-client.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const BRANCH = 'code-factory/healthy-2026-10-01';

describe('createGitClient', () => {
  const client = createGitClient(run);
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const aRepo = async (): Promise<string> => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    cleanups.push(repo.cleanup);
    return repo.path;
  };

  const aWorktree = async (repo: string): Promise<string> => {
    const worktree = await client.addWorktree(repo, BRANCH);
    cleanups.push(() => rm(worktree, { recursive: true, force: true }));
    return worktree;
  };

  it('isClean_freshRepo_isTrue', async () => {
    expect(await client.isClean(await aRepo())).toBe(true);
  });

  it.each([
    ['EditedFile', (repo: string) => writeFile(join(repo, 'server.yaml'), 'edited\n')],
    ['UntrackedFile', (repo: string) => writeFile(join(repo, 'notes.txt'), 'new\n')],
  ])('isClean_%s_isFalse', async (_, change) => {
    const repo = await aRepo();
    await change(repo);

    expect(await client.isClean(repo)).toBe(false);
  });

  it('addWorktree_cleanRepo_checksOutNewBranchAndLeavesRepoUnchanged', async () => {
    const repo = await aRepo();

    const worktree = await aWorktree(repo);

    expect({
      worktreeBranch: await git(worktree, 'branch', '--show-current'),
      repoBranch: await git(repo, 'branch', '--show-current'),
      repoStatus: await git(repo, 'status', '--porcelain'),
    }).toEqual({ worktreeBranch: BRANCH, repoBranch: 'main', repoStatus: '' });
  });

  it('commit_changedWorktree_commitsEverythingAndReturnsHeadSha', async () => {
    const worktree = await aWorktree(await aRepo());
    await writeFile(join(worktree, 'notes.txt'), 'new\n');

    const sha = await client.commit(worktree, 'Add notes');

    expect({ sha, status: await git(worktree, 'status', '--porcelain'), message: await git(worktree, 'log', '-1', '--format=%s') }).toEqual({
      sha: await git(worktree, 'rev-parse', 'HEAD'),
      status: '',
      message: 'Add notes',
    });
  });

  it('push_committedBranch_updatesRemote', async () => {
    const repo = await aRepo();
    const remote = await mkdtemp(join(tmpdir(), 'remote-'));
    cleanups.push(() => rm(remote, { recursive: true, force: true }));
    await git(remote, 'init', '--quiet', '--bare');
    await git(repo, 'remote', 'add', 'origin', remote);
    const worktree = await aWorktree(repo);
    await writeFile(join(worktree, 'notes.txt'), 'new\n');
    const sha = await client.commit(worktree, 'Add notes');

    await client.push(worktree, BRANCH);

    expect(await git(remote, 'rev-parse', BRANCH)).toBe(sha);
  });

  it('reset_editedAddedAndUntrackedFiles_removesThemAndKeepsCommits', async () => {
    const worktree = await aWorktree(await aRepo());
    await writeFile(join(worktree, 'notes.txt'), 'committed\n');
    const sha = await client.commit(worktree, 'Add notes');
    await writeFile(join(worktree, 'notes.txt'), 'edited\n');
    await writeFile(join(worktree, 'added.txt'), 'added\n');
    await git(worktree, 'add', 'added.txt');
    await writeFile(join(worktree, 'untracked.txt'), 'untracked\n');

    await client.reset(worktree);

    expect({
      head: await git(worktree, 'rev-parse', 'HEAD'),
      status: await git(worktree, 'status', '--porcelain'),
      notes: await readFile(join(worktree, 'notes.txt'), 'utf8'),
    }).toEqual({ head: sha, status: '', notes: 'committed\n' });
  });
});
