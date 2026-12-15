import type { GitHubClient, PullRequestRequest, PullRequestStatus, ThreadedReviewComment } from '../src/code-factory/index.js';

export type FakePullRequest = PullRequestRequest & { readonly url: string };

export type FakeGitHub = GitHubClient & {
  readonly pullRequests: readonly FakePullRequest[];
  readonly setStatus: (url: string, status: PullRequestStatus) => void;  // what a person did to the PR: merged, closed, commented
  readonly addReviewComment: (url: string, comment: Omit<ThreadedReviewComment, 'id'>) => number;  // a person's comment on the diff; returns its id
  readonly reviewComments: (url: string) => readonly ThreadedReviewComment[];  // people's and the code factory's replies, in order
};

const OPEN: PullRequestStatus = { state: 'open', comments: [] };

export function createFakeGitHub(): FakeGitHub {
  const pullRequests: FakePullRequest[] = [];
  const statuses = new Map<string, PullRequestStatus>();
  const comments = new Map<string, ThreadedReviewComment[]>();
  let nextId = 1;
  const threadOf = (url: string): ThreadedReviewComment[] => {
    if (!statuses.has(url)) throw new Error(`no pull request at ${url}`);
    const thread = comments.get(url) ?? [];
    comments.set(url, thread);
    return thread;
  };
  const add = (url: string, comment: Omit<ThreadedReviewComment, 'id'>): number => {
    const id = nextId++;
    threadOf(url).push({ id, ...comment });
    return id;
  };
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
    addReviewComment: add,
    reviewComments: (url) => [...threadOf(url)],
    listReviewComments: (url) => Promise.resolve([...threadOf(url)]),
    replyToReviewComment: (url, comment, body) => {
      const parent = threadOf(url).find((c) => c.id === comment);
      if (parent === undefined) return Promise.reject(new Error(`no review comment ${comment} on ${url}`));
      return Promise.resolve(add(url, { author: 'code-factory[bot]', authorAssociation: 'NONE', inReplyTo: comment, path: parent.path, commitId: parent.commitId, body }));
    },
  };
}
