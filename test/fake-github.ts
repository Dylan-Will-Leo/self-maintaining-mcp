import type { GitHubClient, PullRequestRequest, PullRequestStatus } from '../src/code-factory/index.js';

export type FakePullRequest = PullRequestRequest & { readonly url: string };

export type FakeGitHub = GitHubClient & {
  readonly pullRequests: readonly FakePullRequest[];
  readonly setStatus: (url: string, status: PullRequestStatus) => void;  // what a person did to the PR: merged, closed, commented
};

const OPEN: PullRequestStatus = { state: 'open', comments: [] };

export function createFakeGitHub(): FakeGitHub {
  const pullRequests: FakePullRequest[] = [];
  const statuses = new Map<string, PullRequestStatus>();
  return {
    pullRequests,
    openPullRequest: (pr) => {
      const url = `https://github.example/${pr.repo}/pull/${pullRequests.length + 1}`;
      pullRequests.push({ url, ...pr });
      statuses.set(url, OPEN);
      return Promise.resolve(url);
    },
    getPullRequest: (url) => {
      const status = statuses.get(url);
      return status === undefined ? Promise.reject(new Error(`no pull request at ${url}`)) : Promise.resolve(status);
    },
    setStatus: (url, status) => {
      if (!statuses.has(url)) throw new Error(`no pull request at ${url}`);
      statuses.set(url, status);
    },
  };
}
