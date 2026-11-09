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

export type PullRequestStatus = { readonly state: 'open' | 'merged' | 'closed'; readonly comments: readonly string[] };

// No merge, approve or delete: a person does those.
export type GitHubClient = {
  openPullRequest(pr: PullRequestRequest): Promise<string>;  // opens a draft PR and returns its URL
  getPullRequest(url: string): Promise<PullRequestStatus>;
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
const CommentsSchema = z.array(z.object({ body: z.string() }));
const ErrorBodySchema = z.object({ message: z.string() });

export function createGitHubClient({ token, fetch, sleep }: GitHubClientDeps): GitHubClient {
  const scrub = (text: string) => text.replaceAll(token, '[redacted]');

  async function send<T>(path: string, schema: z.ZodType<T>, init: { method: string; body?: unknown } = { method: 'GET' }): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${API}${path}`, {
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
      if (response.ok) return parse(schema, response.status, text);

      const limited = isRateLimited(response);
      const wait = limited || response.status >= 500 ? waitBeforeRetry(response, attempt) : undefined;
      if (wait === undefined || attempt === MAX_ATTEMPTS) throw failure(response.status, limited, path, text);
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
      const [, repo, number] = PULL_REQUEST_URL.exec(url) ?? [];
      if (repo === undefined || number === undefined) throw new GitHubNotFound(`pull request at ${url}`);
      const pull = await send(`/repos/${repo}/pulls/${number}`, PullSchema);
      const comments = await send(`/repos/${repo}/pulls/${number}/comments?per_page=100`, CommentsSchema);
      return { state: pull.merged ? 'merged' : pull.state, comments: comments.map((comment) => comment.body) };
    },
  };
}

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
