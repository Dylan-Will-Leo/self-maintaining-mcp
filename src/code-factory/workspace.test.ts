import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture } from '../../test/fixtures.js';
import { createGitClient } from './git-client.js';
import { DirtyWorkingTree, openWorkspace } from './workspace.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const repoState = async (repo: string) => ({
  branch: await git(repo, 'branch', '--show-current'),
  branches: await git(repo, 'branch', '--list'),
  status: await git(repo, 'status', '--porcelain'),
  worktrees: (await git(repo, 'worktree', 'list')).split('\n').length,
});

const clock = () => new Date('2026-10-01T09:30:00.000Z');

describe('openWorkspace', () => {
  const deps = { git: createGitClient(run), clock };
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const aRepo = async (): Promise<string> => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    cleanups.push(repo.cleanup);
    return repo.path;
  };

  it('openWorkspace_uncommittedChange_throwsDirtyWorkingTreeAndLeavesRepoUnchanged', async () => {
    const repo = await aRepo();
    await writeFile(join(repo, 'server.yaml'), 'edited\n');
    const before = await repoState(repo);

    await expect(openWorkspace({ repo, server: 'orders' }, deps)).rejects.toThrow(DirtyWorkingTree);

    expect(await repoState(repo)).toEqual(before);
  });

  it('openWorkspace_cleanRepo_worksOnRunBranchAndLeavesRepoUnchanged', async () => {
    const repo = await aRepo();
    const main = await git(repo, 'rev-parse', 'main');

    const workspace = await openWorkspace({ repo, server: 'orders' }, deps);
    cleanups.push(() => rm(workspace.worktree, { recursive: true, force: true }));
    await writeFile(join(workspace.worktree, 'notes.txt'), 'new\n');
    await deps.git.commit(workspace.worktree, 'Add notes');

    expect({
      branch: workspace.branch,
      worktreeBranch: await git(workspace.worktree, 'branch', '--show-current'),
      repoBranch: await git(repo, 'branch', '--show-current'),
      repoStatus: await git(repo, 'status', '--porcelain'),
      main: await git(repo, 'rev-parse', 'main'),
    }).toEqual({ branch: 'code-factory/orders-2026-10-01', worktreeBranch: 'code-factory/orders-2026-10-01', repoBranch: 'main', repoStatus: '', main });
  });
});
