import type { GitClient, GitHubClient } from '../code-factory/index.js';

// --dry-run: commits stay on the local branch for a maintainer to read. Nothing leaves the machine.
export const dryRunGit = (git: GitClient): GitClient => ({ ...git, push: () => Promise.resolve() });

export const dryRunGitHub = (): GitHubClient => ({
  openPullRequest: ({ branch }) => Promise.resolve(`dry-run:${branch}`),
  getPullRequest: (url) => Promise.reject(new Error(`${url} is from a dry run, so there is no pull request to read`)),
  listReviewComments: (url) => Promise.reject(new Error(`${url} is from a dry run, so there is no pull request to read`)),
  replyToReviewComment: (url) => Promise.reject(new Error(`${url} is from a dry run, so there is no pull request to reply on`)),
});
