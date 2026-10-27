import type { Clock } from '../shared/index.js';
import type { GitClient } from './git-client.js';

export class DirtyWorkingTree extends Error {
  override readonly name = 'DirtyWorkingTree';

  constructor(readonly repo: string) {
    super(`${repo} has uncommitted changes. Commit or stash them before running the code factory`);
  }
}

export type Workspace = { readonly worktree: string; readonly branch: string };

export const runBranch = (server: string, now: Date): string => `code-factory/${server}-${now.toISOString().slice(0, 10)}`;

export async function openWorkspace(
  { repo, server }: { readonly repo: string; readonly server: string },
  deps: { readonly git: GitClient; readonly clock: Clock },
): Promise<Workspace> {
  if (!(await deps.git.isClean(repo))) throw new DirtyWorkingTree(repo);
  const branch = runBranch(server, deps.clock());
  return { worktree: await deps.git.addWorktree(repo, branch), branch };
}
