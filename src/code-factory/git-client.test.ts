import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture } from '../../test/fixtures.js';
import { BranchDiverged, createGitClient } from './git-client.js';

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

  it('show_commitFromAnotherBranch_returnsItsMessageAndOnlyItsDiff', async () => {
    const repo = await aRepo();
    const worktree = await aWorktree(repo);
    await writeFile(join(worktree, 'notes.txt'), 'first\n');
    await client.commit(worktree, 'Add notes');
    await writeFile(join(worktree, 'notes.txt'), 'second\n');
    const sha = await client.commit(worktree, 'Edit notes\n\nFindings: none');

    const shown = await client.show(repo, sha);

    expect(shown?.message).toBe('Edit notes\n\nFindings: none');
    expect(shown?.diff).toMatch(/^diff --git a\/notes\.txt b\/notes\.txt\n[\s\S]*-first\n\+second$/);
  });

  it('show_unknownCommit_returnsUndefined', async () => {
    expect(await client.show(await aRepo(), '0123456789abcdef0123456789abcdef01234567')).toBeUndefined();
  });

  it('show_notARepo_throws', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'not-a-repo-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    await expect(client.show(dir, '0123456789abcdef0123456789abcdef01234567')).rejects.toThrow();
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

  describe('openBranchWorktree', () => {
    // A repo whose pushed run branch holds one commit, with the run's worktree removed as runCodeFactory leaves it.
    const aRepoWithPushedBranch = async () => {
      const repo = await aRepo();
      const remote = await mkdtemp(join(tmpdir(), 'remote-'));
      cleanups.push(() => rm(remote, { recursive: true, force: true }));
      await git(remote, 'init', '--quiet', '--bare');
      await git(repo, 'remote', 'add', 'origin', remote);
      const worktree = await client.addWorktree(repo, BRANCH);
      await writeFile(join(worktree, 'notes.txt'), 'new\n');
      const sha = await client.commit(worktree, 'Add notes');
      await client.push(worktree, BRANCH);
      await client.removeWorktree(repo, worktree);
      return { repo, remote, sha };
    };

    const opened = async (repo: string) => {
      const worktree = await client.openBranchWorktree(repo, BRANCH);
      cleanups.push(() => rm(worktree, { recursive: true, force: true }));
      return worktree;
    };

    it('openBranchWorktree_branchMatchingTheRemote_checksItOutAtItsHead', async () => {
      const { repo, sha } = await aRepoWithPushedBranch();

      const worktree = await opened(repo);

      expect({ branch: await git(worktree, 'branch', '--show-current'), head: await git(worktree, 'rev-parse', 'HEAD') }).toEqual({ branch: BRANCH, head: sha });
    });

    it('openBranchWorktree_branchOnlyOnTheRemote_checksItOutFromThere', async () => {
      const { repo, sha } = await aRepoWithPushedBranch();
      await git(repo, 'branch', '--quiet', '-D', BRANCH);

      const worktree = await opened(repo);

      expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(sha);
    });

    it('openBranchWorktree_localBranchAheadOfTheRemote_throwsBranchDiverged', async () => {
      const { repo } = await aRepoWithPushedBranch();
      const worktree = await client.openBranchWorktree(repo, BRANCH);
      await writeFile(join(worktree, 'notes.txt'), 'local only\n');
      await client.commit(worktree, 'Local only');
      await client.removeWorktree(repo, worktree);

      await expect(client.openBranchWorktree(repo, BRANCH)).rejects.toThrow(BranchDiverged);
    });

    it('openBranchWorktree_branchNameStartingWithADash_throwsWithoutRunningGit', async () => {
      await expect(client.openBranchWorktree(await aRepo(), '--upload-pack=touch')).rejects.toThrow('is not a branch name');
    });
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

  it('diff_editedAndNewFiles_showsBothAgainstLastCommit', async () => {
    const worktree = await aWorktree(await aRepo());
    await writeFile(join(worktree, 'server.yaml'), 'edited\n');
    await writeFile(join(worktree, 'notes.txt'), 'new\n');

    const diff = await client.diff(worktree);

    expect(diff).toContain('+++ b/server.yaml');
    expect(diff).toContain('+++ b/notes.txt');
  });

  it('diff_unchangedWorktree_isEmpty', async () => {
    expect(await client.diff(await aWorktree(await aRepo()))).toBe('');
  });

  it('removeWorktree_thenDeleteBranch_leavesOnlyMain', async () => {
    const repo = await aRepo();
    const worktree = await aWorktree(repo);
    await writeFile(join(worktree, 'notes.txt'), 'uncommitted\n');

    await client.removeWorktree(repo, worktree);
    await client.deleteBranch(repo, BRANCH);

    expect({
      branches: await git(repo, 'branch', '--list', '--format=%(refname:short)'),
      worktrees: await git(repo, 'worktree', 'list', '--porcelain'),
    }).toEqual({ branches: 'main', worktrees: expect.not.stringContaining(worktree) });
  });

  describe('linkedNodeModules', () => {
    const aWorktreeWithLinkedNodeModules = async () => {
      const repo = await aRepo();
      await writeFile(join(repo, '.gitignore'), 'node_modules/\n');
      await client.commit(repo, 'Ignore node_modules as a directory');
      const worktree = await aWorktree(repo);
      await symlink(join(repo, 'node_modules'), join(worktree, 'node_modules'), 'junction');
      return worktree;
    };

    it('commit_nodeModulesSymlinkNotMatchedByGitignore_leavesItOut', async () => {
      const worktree = await aWorktreeWithLinkedNodeModules();
      await writeFile(join(worktree, 'notes.txt'), 'new\n');

      await client.commit(worktree, 'Add notes');

      expect(await git(worktree, 'show', '--name-only', '--format=', 'HEAD')).toBe('notes.txt');
    });

    it('diffAndListFiles_nodeModulesSymlink_leaveItOut', async () => {
      const worktree = await aWorktreeWithLinkedNodeModules();

      expect({ diff: await client.diff(worktree), files: await client.listFiles(worktree) }).toEqual({ diff: '', files: expect.not.arrayContaining(['node_modules']) });
    });

    it('reset_nodeModulesSymlink_keepsIt', async () => {
      const worktree = await aWorktreeWithLinkedNodeModules();

      await client.reset(worktree);

      expect((await lstat(join(worktree, 'node_modules'))).isSymbolicLink()).toBe(true);
    });

    it('removeWorktree_nodeModulesJunction_leavesTheLinkedFolderIntact', async () => {
      const repo = await aRepo();
      const linked = await mkdtemp(join(tmpdir(), 'linked-node-modules-'));
      cleanups.push(() => rm(linked, { recursive: true, force: true }));
      await writeFile(join(linked, 'package.json'), '{}\n');
      const worktree = await aWorktree(repo);
      await symlink(linked, join(worktree, 'node_modules'), 'junction');

      await client.removeWorktree(repo, worktree);

      expect(await readdir(linked)).toEqual(['package.json']);
    });
  });

  it('listFiles_ignoredAndUntrackedFiles_listsTrackedAndUntrackedOnly', async () => {
    const worktree = await aWorktree(await aRepo());
    await writeFile(join(worktree, '.gitignore'), 'node_modules\n.env\n');
    await writeFile(join(worktree, '.env'), 'FAKE_KEY=fake-0000\n');
    await writeFile(join(worktree, 'notes.txt'), 'new\n');

    const files = await client.listFiles(worktree);

    expect(files).toContain('notes.txt');
    expect(files).toContain('src/server.ts');
    expect(files).not.toContain('.env');
  });

  it.each([
    ['ExistingBranch', true, BRANCH],
    ['MissingBranch', false, 'code-factory/other-2026-10-01'],
  ])('hasBranch_%s_is%s', async (_, expected, branch) => {
    const repo = await aRepo();
    await aWorktree(repo);

    expect(await client.hasBranch(repo, branch)).toBe(expected);
  });

  it('currentBranch_repoOnBranch_returnsItsName', async () => {
    expect(await client.currentBranch(await aRepo())).toBe('main');
  });

  it('currentBranch_detachedHead_returnsUndefined', async () => {
    const repo = await aRepo();
    await git(repo, 'checkout', '--quiet', '--detach');

    expect(await client.currentBranch(repo)).toBeUndefined();
  });
});
