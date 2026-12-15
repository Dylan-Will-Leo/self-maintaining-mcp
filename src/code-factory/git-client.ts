import { lstat, mkdtemp, realpath, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type RunOptions = {
  readonly cwd: string;
  readonly timeout?: number;
  readonly maxBuffer?: number;
  readonly shell?: boolean;
  readonly env?: Readonly<Record<string, string>>;  // replaces the parent environment when set
};

export type Run = (file: string, args: readonly string[], options: RunOptions) => Promise<{ readonly stdout: string; readonly stderr: string }>;

// The workspace links the repo's node_modules into each worktree. A `node_modules/` ignore rule matches only a directory, not
// that symlink, so every command that stages, cleans or lists files leaves it out itself.
export const LINKED_DEPENDENCIES = 'node_modules';

const WITHOUT_LINKED = `:(exclude)${LINKED_DEPENDENCIES}`;

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

export type GitClient = {
  isClean(repo: string): Promise<boolean>;
  currentBranch(repo: string): Promise<string | undefined>;  // undefined on a detached HEAD
  addWorktree(repo: string, branch: string): Promise<string>;  // returns the worktree path
  commit(worktree: string, message: string): Promise<string>;  // returns the commit sha
  diff(worktree: string): Promise<string>;  // every change since the last commit, new files included
  show(repo: string, commit: string): Promise<{ readonly message: string; readonly diff: string } | undefined>;  // one commit's message and the diff it made; undefined when the repo lacks it
  listFiles(worktree: string): Promise<string[]>;  // tracked and untracked files, without ignored ones
  reset(worktree: string): Promise<void>;  // discards every change since the last commit
  push(worktree: string, branch: string): Promise<void>;
  removeWorktree(repo: string, worktree: string): Promise<void>;  // discards its uncommitted changes, keeps its branch
  deleteBranch(repo: string, branch: string): Promise<void>;
  hasBranch(repo: string, branch: string): Promise<boolean>;
  openBranchWorktree(repo: string, branch: string): Promise<string>;  // a worktree on a pushed branch, at the remote's head; returns its path
};

export class BranchDiverged extends Error {
  override readonly name = 'BranchDiverged';

  constructor(readonly branch: string) {
    super(`the local ${branch} differs from origin/${branch}. Push or reset it so both hold the same commits`);
  }
}

// The branch comes from a run file, so it must never be read as an option.
const BRANCH_NAME = /^(?!-)[A-Za-z0-9._/-]+$/;

export function createGitClient(run: Run): GitClient {
  const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();
  // git add exits non-zero when an exclude pathspec names an ignored path, so stage everything, then unstage the link.
  const stage = async (worktree: string): Promise<void> => {
    await git(worktree, 'add', '--all');
    await git(worktree, 'rm', '--cached', '--quiet', '--ignore-unmatch', '--', LINKED_DEPENDENCIES);
  };

  // rev-parse --verify --quiet exits 1 for an unknown object and 128 for anything else, such as a folder that isn't a repo.
  const hasCommit = async (repo: string, commit: string): Promise<boolean> => {
    try {
      await git(repo, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`);
      return true;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 1) return false;
      throw error;
    }
  };

  return {
    isClean: async (repo) => (await git(repo, 'status', '--porcelain')) === '',
    currentBranch: async (repo) => (await git(repo, 'branch', '--show-current')) || undefined,
    addWorktree: async (repo, branch) => {
      const worktree = await realpath(await mkdtemp(join(tmpdir(), 'code-factory-')));
      await git(repo, 'worktree', 'add', '--quiet', '-b', branch, worktree);
      return worktree;
    },
    commit: async (worktree, message) => {
      await stage(worktree);
      await git(worktree, 'commit', '--quiet', '--message', message);
      return git(worktree, 'rev-parse', 'HEAD');
    },
    diff: async (worktree) => {
      await stage(worktree);
      return git(worktree, 'diff', '--cached');
    },
    show: async (repo, commit) => {
      // The sha comes from a trace, so it must never be read as an option.
      if (!/^[0-9a-f]{7,64}$/.test(commit)) throw new Error(`${JSON.stringify(commit)} is not a commit sha`);
      if (!(await hasCommit(repo, commit))) return undefined;
      return {
        message: await git(repo, 'show', '--no-patch', '--format=%B', commit),
        diff: await git(repo, 'show', '--format=', '--patch', '--no-color', '--no-ext-diff', commit),
      };
    },
    listFiles: async (worktree) => {
      const output = await git(worktree, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', WITHOUT_LINKED);
      return output.split('\0').filter((path) => path !== '');
    },
    reset: async (worktree) => {
      await git(worktree, 'reset', '--quiet', '--hard');
      await git(worktree, 'clean', '--quiet', '-fd', '-e', LINKED_DEPENDENCIES);
    },
    push: async (worktree, branch) => {
      await git(worktree, 'push', '--quiet', '--set-upstream', 'origin', branch);
    },
    removeWorktree: async (repo, worktree) => {
      // Git for Windows follows a junction and empties the folder it points to, so remove the link first.
      const link = join(worktree, LINKED_DEPENDENCIES);
      const stats = await lstat(link).catch((error: unknown) => {
        if (isNotFound(error)) return undefined;
        throw error;
      });
      if (stats?.isSymbolicLink()) await unlink(link);
      await git(repo, 'worktree', 'remove', '--force', worktree);
    },
    deleteBranch: async (repo, branch) => {
      await git(repo, 'branch', '--quiet', '-D', branch);
    },
    hasBranch: async (repo, branch) => (await git(repo, 'branch', '--list', branch)) !== '',
    openBranchWorktree: async (repo, branch) => {
      if (!BRANCH_NAME.test(branch)) throw new Error(`${JSON.stringify(branch)} is not a branch name`);
      const remoteRef = `refs/remotes/origin/${branch}`;
      await git(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${branch}:${remoteRef}`);
      const remote = await git(repo, 'rev-parse', remoteRef);
      const hasLocal = (await git(repo, 'branch', '--list', branch)) !== '';
      if (hasLocal && (await git(repo, 'rev-parse', `refs/heads/${branch}`)) !== remote) throw new BranchDiverged(branch);
      const worktree = await realpath(await mkdtemp(join(tmpdir(), 'code-factory-')));
      if (hasLocal) await git(repo, 'worktree', 'add', '--quiet', worktree, branch);
      else await git(repo, 'worktree', 'add', '--quiet', '-b', branch, worktree, remoteRef);
      return worktree;
    },
  };
}
