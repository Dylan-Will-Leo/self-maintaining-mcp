import { realpath, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock } from '../shared/index.js';
import { type GitClient, LINKED_DEPENDENCIES } from './git-client.js';

export class DirtyWorkingTree extends Error {
  override readonly name = 'DirtyWorkingTree';

  constructor(readonly repo: string) {
    super(`${repo} has uncommitted changes. Commit or stash them before running the code factory`);
  }
}

export class DetachedHead extends Error {
  override readonly name = 'DetachedHead';

  constructor(readonly repo: string) {
    super(`${repo} is not on a branch. Check out the branch the pull request should target before running the code factory`);
  }
}

export type Workspace = { readonly worktree: string; readonly branch: string; readonly base: string };  // base: the branch the run started from

export const runBranch = (server: string, now: Date): string => `code-factory/${server}-${now.toISOString().slice(0, 10)}`;

export async function openWorkspace(
  { repo, server }: { readonly repo: string; readonly server: string },
  deps: { readonly git: GitClient; readonly clock: Clock },
): Promise<Workspace> {
  if (!(await deps.git.isClean(repo))) throw new DirtyWorkingTree(repo);
  const base = await deps.git.currentBranch(repo);
  if (base === undefined) throw new DetachedHead(repo);
  const branch = await freeBranch(repo, runBranch(server, deps.clock()), deps.git);
  const worktree = await deps.git.addWorktree(repo, branch);
  try {
    await linkNodeModules(repo, worktree);
  } catch (error) {
    await deps.git.removeWorktree(repo, worktree);
    await deps.git.deleteBranch(repo, branch);
    throw error;
  }
  return { worktree, branch, base };
}

// A run that opened a PR keeps its branch, so a second run on the same day takes the next free name.
async function freeBranch(repo: string, base: string, git: GitClient): Promise<string> {
  let branch = base;
  for (let n = 2; await git.hasBranch(repo, branch); n++) branch = `${base}-${n}`;
  return branch;
}

// A worktree has no untracked files, so it shares the repo's installed dependencies to run npm without a network.
async function linkNodeModules(repo: string, worktree: string): Promise<void> {
  let installed: string;
  try {
    installed = await realpath(join(repo, LINKED_DEPENDENCIES));
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  await symlink(installed, join(worktree, LINKED_DEPENDENCIES), 'junction');
}

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';
