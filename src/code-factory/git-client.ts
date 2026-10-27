import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type RunOptions = { readonly cwd: string; readonly timeout?: number; readonly maxBuffer?: number; readonly shell?: boolean };

export type Run = (file: string, args: readonly string[], options: RunOptions) => Promise<{ readonly stdout: string; readonly stderr: string }>;

export type GitClient = {
  isClean(repo: string): Promise<boolean>;
  addWorktree(repo: string, branch: string): Promise<string>;  // returns the worktree path
  commit(worktree: string, message: string): Promise<string>;  // returns the commit sha
  reset(worktree: string): Promise<void>;  // discards every change since the last commit
  push(worktree: string, branch: string): Promise<void>;
};

export function createGitClient(run: Run): GitClient {
  const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

  return {
    isClean: async (repo) => (await git(repo, 'status', '--porcelain')) === '',
    addWorktree: async (repo, branch) => {
      const worktree = await realpath(await mkdtemp(join(tmpdir(), 'code-factory-')));
      await git(repo, 'worktree', 'add', '--quiet', '-b', branch, worktree);
      return worktree;
    },
    commit: async (worktree, message) => {
      await git(worktree, 'add', '--all');
      await git(worktree, 'commit', '--quiet', '--message', message);
      return git(worktree, 'rev-parse', 'HEAD');
    },
    reset: async (worktree) => {
      await git(worktree, 'reset', '--quiet', '--hard');
      await git(worktree, 'clean', '--quiet', '-fd');
    },
    push: async (worktree, branch) => {
      await git(worktree, 'push', '--quiet', '--set-upstream', 'origin', branch);
    },
  };
}
