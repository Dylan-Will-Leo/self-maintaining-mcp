import { z } from 'zod';

const API = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 4;
const FIRST_BACKOFF_MS = 1_000;
const MAX_WAIT_MS = 60_000;
const PULL_REQUEST_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/;

export type PullRequestRequest = {
  readonly repo: string;  // owner/name
  readonly base: string;
  readonly branch: string;
  readonly title: string;
  readonly body: string;
};

export type ReviewComment = { readonly body: string; readonly commitId: string; readonly path: string };

export type PullRequestStatus = { readonly state: 'open' | 'merged' | 'closed'; readonly comments: readonly ReviewComment[] };

// authorAssociation: GitHub's word for the author's access to the repo, such as OWNER, MEMBER, COLLABORATOR or NONE.
// inReplyTo: the comment that starts the thread, unset on that first comment.
export type ThreadedReviewComment = ReviewComment & { readonly id: number; readonly author: string; readonly authorAssociation: string; readonly inReplyTo?: number };

// No merge, approve, resolve or delete: a person does those.
export type GitHubClient = {
  openPullRequest(pr: PullRequestRequest): Promise<string>;  // opens a draft PR and returns its URL
  getPullRequest(url: string): Promise<PullRequestStatus>;
  listReviewComments(url: string): Promise<ThreadedReviewComment[]>;
  replyToReviewComment(url: string, comment: number, body: string): Promise<number>;  // returns the reply's id
};

export type GitHubClientDeps = {
  readonly token: string;
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
};

export class GitHubAuthFailed extends Error {
  override readonly name = 'GitHubAuthFailed';

  constructor(readonly status: number) {
    super(`GitHub refused the token (${status}). Check that GITHUB_TOKEN is valid and can open pull requests on the repo`);
  }
}

export class GitHubNotFound extends Error {
  override readonly name = 'GitHubNotFound';

  constructor(readonly target: string) {
    super(`GitHub has no ${target}, or the token can't see it`);
  }
}

export class GitHubRateLimited extends Error {
  override readonly name = 'GitHubRateLimited';

  constructor() {
    super('GitHub is still rate limiting the token after retrying');
  }
}

export class GitHubRequestFailed extends Error {
  override readonly name = 'GitHubRequestFailed';

  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`GitHub request failed (${status}): ${detail}`);
  }
}

const CreatedSchema = z.object({ html_url: z.string() });
const PullSchema = z.object({ state: z.enum(['open', 'closed']), merged: z.boolean() });
const CommentsSchema = z.array(
  z.object({
    id: z.int(),
    body: z.string(),
    commit_id: z.string(),
    path: z.string(),
    user: z.object({ login: z.string() }).nullish(),
    author_association: z.string().optional(),
    in_reply_to_id: z.int().optional(),
  }),
);
const ReplySchema = z.object({ id: z.int() });
const ErrorBodySchema = z.object({ message: z.string() });

export function createGitHubClient({ token, fetch, sleep }: GitHubClientDeps): GitHubClient {
  const scrub = (text: string) => text.replaceAll(token, '[redacted]');

  async function send<T>(path: string, schema: z.ZodType<T>, init: { method: string; body?: unknown } = { method: 'GET' }): Promise<T> {
    return (await sendTo(`${API}${path}`, schema, init)).data;
  }

  // Returns the parsed body and the link header's rel="next" URL, if any.
  async function sendTo<T>(url: string, schema: z.ZodType<T>, init: { method: string; body?: unknown } = { method: 'GET' }): Promise<{ data: T; next: string | undefined }> {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, {
        method: init.method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'self-maintaining-mcp',
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await response.text();
      if (response.ok) return { data: parse(schema, response.status, text), next: nextPage(response) };

      const limited = isRateLimited(response);
      const wait = limited || response.status >= 500 ? waitBeforeRetry(response, attempt) : undefined;
      if (wait === undefined || attempt === MAX_ATTEMPTS) throw failure(response.status, limited, url.slice(API.length), text);
      await sleep(wait);
    }
  }

  const parse = <T>(schema: z.ZodType<T>, status: number, text: string): T => {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GitHubRequestFailed(status, 'the response is not JSON');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new GitHubRequestFailed(status, 'the response has an unexpected shape');
    return parsed.data;
  };

  const failure = (status: number, limited: boolean, path: string, text: string): Error => {
    if (limited) return new GitHubRateLimited();
    if (status === 401 || status === 403) return new GitHubAuthFailed(status);
    if (status === 404) return new GitHubNotFound(path);
    return new GitHubRequestFailed(status, scrub(messageOf(text)));
  };

  return {
    openPullRequest: async ({ repo, base, branch, title, body }) =>
      (await send(`/repos/${repo}/pulls`, CreatedSchema, { method: 'POST', body: { title, head: branch, base, body, draft: true } })).html_url,
    getPullRequest: async (url) => {
      const { repo, number } = pullRequestOf(url);
      const pull = await send(`/repos/${repo}/pulls/${number}`, PullSchema);
      const comments = (await reviewComments(repo, number)).map(({ body, commit_id, path }) => ({ body, commitId: commit_id, path }));
      return { state: pull.merged ? 'merged' : pull.state, comments };
    },
    listReviewComments: async (url) => {
      const { repo, number } = pullRequestOf(url);
      return (await reviewComments(repo, number)).map(({ id, body, commit_id, path, user, author_association, in_reply_to_id }) => ({
        id,
        author: user?.login ?? 'ghost',
        authorAssociation: author_association ?? 'NONE',
        ...(in_reply_to_id === undefined ? {} : { inReplyTo: in_reply_to_id }),
        path,
        commitId: commit_id,
        body,
      }));
    },
    replyToReviewComment: async (url, comment, body) => {
      const { repo, number } = pullRequestOf(url);
      return (await send(`/repos/${repo}/pulls/${number}/comments/${comment}/replies`, ReplySchema, { method: 'POST', body: { body } })).id;
    },
  };

  async function reviewComments(repo: string, number: string): Promise<z.infer<typeof CommentsSchema>> {
    const comments: z.infer<typeof CommentsSchema> = [];
    for (let page: string | undefined = `${API}/repos/${repo}/pulls/${number}/comments?per_page=100`; page !== undefined; ) {
      // The token goes with every request, so a next page must stay on the GitHub API.
      if (!page.startsWith(`${API}/`)) throw new GitHubRequestFailed(200, 'the next page of review comments is not on api.github.com');
      const { data, next }: { data: z.infer<typeof CommentsSchema>; next: string | undefined } = await sendTo(page, CommentsSchema);
      comments.push(...data);
      page = next;
    }
    return comments;
  }
}

function pullRequestOf(url: string): { readonly repo: string; readonly number: string } {
  const [, repo, number] = PULL_REQUEST_URL.exec(url) ?? [];
  if (repo === undefined || number === undefined) throw new GitHubNotFound(`pull request at ${url}`);
  return { repo, number };
}

const nextPage = ({ headers }: Response): string | undefined => /<([^>]+)>;\s*rel="next"/.exec(headers.get('link') ?? '')?.[1];

// GitHub sends secondary rate limits as 403 with retry-after, and an exhausted primary limit as 403 with no requests left.
const isRateLimited = ({ status, headers }: Response): boolean =>
  status === 429 || (status === 403 && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0'));

function waitBeforeRetry({ headers }: Response, attempt: number): number | undefined {
  const retryAfter = Number(headers.get('retry-after') ?? Number.NaN);
  const wait = Number.isFinite(retryAfter) ? retryAfter * 1_000 : FIRST_BACKOFF_MS * 2 ** (attempt - 1);
  return wait <= MAX_WAIT_MS ? wait : undefined;
}

function messageOf(text: string): string {
  try {
    const parsed = ErrorBodySchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.message : 'no error message';
  } catch {
    return 'no error message';
  }
}
