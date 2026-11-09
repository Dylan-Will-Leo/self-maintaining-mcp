export type PullRequestRequest = { readonly repo: string; readonly branch: string; readonly title: string; readonly body: string };

export type PullRequestStatus = { readonly state: 'open' | 'merged' | 'closed'; readonly comments: readonly string[] };

// No merge, approve or delete: a person does those.
export type GitHubClient = {
  openPullRequest(pr: PullRequestRequest): Promise<string>;  // opens a draft PR and returns its URL
  getPullRequest(url: string): Promise<PullRequestStatus>;
};
