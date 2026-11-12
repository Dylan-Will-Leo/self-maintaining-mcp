import type { GitHubClient, PullRequestRequest, PullRequestStatus } from '../src/code-factory/index.js';

export type FakePullRequest = PullRequestRequest & { readonly url: string };

export type FakeGitHub = GitHubClient & { readonly pullRequests: readonly FakePullRequest[] };

const OPEN: PullRequestStatus = { state: 'open', comments: [] };

export function createFakeGitHub(): FakeGitHub {
  const pullRequests: FakePullRequest[] = [];
  return {
    pullRequests,
    openPullRequest: (pr) => {
      const url = `https://github.example/${pr.repo}/pull/${pullRequests.length + 1}`;
      pullRequests.push({ url, ...pr });
      return Promise.resolve(url);
    },
    getPullRequest: (url) =>
      pullRequests.some((pr) => pr.url === url) ? Promise.resolve(OPEN) : Promise.reject(new Error(`no pull request at ${url}`)),
  };
}
