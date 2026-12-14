import { describe, expect, it } from 'vitest';
import { errorReason } from '../shared/index.js';
import {
  createGitHubClient,
  GitHubAuthFailed,
  GitHubNotFound,
  GitHubRateLimited,
  GitHubRequestFailed,
  type PullRequestRequest,
} from './github-client.js';

const TOKEN = 'fake-github-token-0000';
const PR_URL = 'https://github.com/acme/orders-mcp/pull/7';

type Call = { readonly url: string; readonly init: RequestInit };

const aResponse = (status: number, body: unknown = {}, headers: Record<string, string> = {}): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const aPullRequest = (): PullRequestRequest => ({
  repo: 'acme/orders-mcp',
  base: 'main',
  branch: 'code-factory/orders-2026-10-01',
  title: 'code-factory: 1 fix for orders',
  body: 'Fixes the get_order schema.',
});

const COMMENTS_URL = 'https://api.github.com/repos/acme/orders-mcp/pulls/7/comments?per_page=100';

const aReviewComment = (id: number, body: string) => ({ id, body, commit_id: `c${id}`, path: 'src/server.ts', line: 3 });

const created = () => aResponse(201, { number: 7, html_url: PR_URL, state: 'open', draft: true });

function aClient(...responses: Response[]) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetch = (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    const response = responses.shift();
    return response === undefined ? Promise.reject(new Error('no response left')) : Promise.resolve(response);
  };
  const sleep = (ms: number): Promise<void> => {
    sleeps.push(ms);
    return Promise.resolve();
  };
  return { client: createGitHubClient({ token: TOKEN, fetch, sleep }), calls, sleeps };
}

const failureOf = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => expect.unreachable(), (error: unknown) => error);

describe('createGitHubClient', () => {
  it('openPullRequest_validRequest_postsDraftPullRequestAndReturnsUrl', async () => {
    const { client, calls } = aClient(created());

    const url = await client.openPullRequest(aPullRequest());

    expect({ url, calls: calls.map(({ url, init }) => ({ url, method: init.method, body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : init.body })) }).toEqual({
      url: PR_URL,
      calls: [
        {
          url: 'https://api.github.com/repos/acme/orders-mcp/pulls',
          method: 'POST',
          body: { title: 'code-factory: 1 fix for orders', head: 'code-factory/orders-2026-10-01', base: 'main', body: 'Fixes the get_order schema.', draft: true },
        },
      ],
    });
  });

  it('openPullRequest_validRequest_authenticatesWithTokenAndTimesOut', async () => {
    const { client, calls } = aClient(created());

    await client.openPullRequest(aPullRequest());

    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['open', { state: 'open', merged: false }, 'open'],
    ['merged', { state: 'closed', merged: true }, 'merged'],
    ['closedUnmerged', { state: 'closed', merged: false }, 'closed'],
  ] as const)('getPullRequest_%s_returnsStateAndReviewComments', async (_, pull, state) => {
    const { client, calls } = aClient(aResponse(200, { number: 7, html_url: PR_URL, ...pull }), aResponse(200, [aReviewComment(1, 'Rename this tool'), aReviewComment(2, 'Looks good')]));

    const status = await client.getPullRequest(PR_URL);

    expect({ status, urls: calls.map((call) => call.url) }).toEqual({
      status: {
        state,
        comments: [
          { body: 'Rename this tool', commitId: 'c1', path: 'src/server.ts' },
          { body: 'Looks good', commitId: 'c2', path: 'src/server.ts' },
        ],
      },
      urls: ['https://api.github.com/repos/acme/orders-mcp/pulls/7', COMMENTS_URL],
    });
  });

  it.each([
    ['onePage', 1],
    ['threePages', 3],
  ] as const)('getPullRequest_%s_returnsReviewCommentsFromEveryPage', async (_, pages) => {
    const pageUrl = (page: number) => (page === 1 ? COMMENTS_URL : `${COMMENTS_URL}&page=${page}`);
    const commentPages = Array.from({ length: pages }, (__, i) => {
      const page = i + 1;
      const next = page < pages ? { link: `<${pageUrl(page + 1)}>; rel="next", <${pageUrl(pages)}>; rel="last"` } : {};
      return aResponse(200, [aReviewComment(page, `comment ${page}`)], next);
    });
    const { client, calls } = aClient(aResponse(200, { state: 'closed', merged: true }), ...commentPages);

    const status = await client.getPullRequest(PR_URL);

    expect({ bodies: status.comments.map((comment) => comment.body), urls: calls.slice(1).map((call) => call.url) }).toEqual({
      bodies: Array.from({ length: pages }, (__, i) => `comment ${i + 1}`),
      urls: Array.from({ length: pages }, (__, i) => pageUrl(i + 1)),
    });
  });

  it('getPullRequest_nextPageRateLimited_retriesThatPage', async () => {
    const { client, sleeps } = aClient(
      aResponse(200, { state: 'closed', merged: true }),
      aResponse(200, [aReviewComment(1, 'first')], { link: `<${COMMENTS_URL}&page=2>; rel="next"` }),
      aResponse(429, { message: 'rate limited' }, { 'retry-after': '1' }),
      aResponse(200, [aReviewComment(2, 'second')]),
    );

    const status = await client.getPullRequest(PR_URL);

    expect({ bodies: status.comments.map((comment) => comment.body), sleeps }).toEqual({ bodies: ['first', 'second'], sleeps: [1_000] });
  });

  it('getPullRequest_nextPageOffGitHub_throwsGitHubRequestFailedWithoutSendingTheToken', async () => {
    const { client, calls } = aClient(
      aResponse(200, { state: 'closed', merged: true }),
      aResponse(200, [aReviewComment(1, 'first')], { link: '<https://attacker.example/comments?page=2>; rel="next"' }),
    );

    await expect(client.getPullRequest(PR_URL)).rejects.toThrow(GitHubRequestFailed);
    expect(calls).toHaveLength(2);
  });

  it('listReviewComments_twoPages_returnsEveryCommentWithItsAuthorAndThread', async () => {
    const withAuthor = (id: number, body: string, association: string, inReplyTo?: number) => ({
      ...aReviewComment(id, body),
      user: { login: `user-${id}` },
      author_association: association,
      ...(inReplyTo === undefined ? {} : { in_reply_to_id: inReplyTo }),
    });
    const { client, calls } = aClient(
      aResponse(200, [withAuthor(1, 'Name the statuses.', 'MEMBER')], { link: `<${COMMENTS_URL}&page=2>; rel="next"` }),
      aResponse(200, [withAuthor(2, 'Done.', 'NONE', 1)]),
    );

    const comments = await client.listReviewComments(PR_URL);

    expect(comments).toEqual([
      { id: 1, author: 'user-1', authorAssociation: 'MEMBER', path: 'src/server.ts', commitId: 'c1', body: 'Name the statuses.' },
      { id: 2, author: 'user-2', authorAssociation: 'NONE', inReplyTo: 1, path: 'src/server.ts', commitId: 'c2', body: 'Done.' },
    ]);
    expect(calls.map((call) => call.url)).toEqual([COMMENTS_URL, `${COMMENTS_URL}&page=2`]);
  });

  it('replyToReviewComment_validReply_postsToTheCommentsRepliesAndReturnsTheReplyId', async () => {
    const { client, calls } = aClient(aResponse(201, { id: 9 }));

    const id = await client.replyToReviewComment(PR_URL, 1, 'Done in 0123456.');

    expect(id).toBe(9);
    expect(calls).toEqual([expect.objectContaining({ url: 'https://api.github.com/repos/acme/orders-mcp/pulls/7/comments/1/replies', init: expect.objectContaining({ method: 'POST', body: JSON.stringify({ body: 'Done in 0123456.' }) }) })]);
  });

  it.each(['listReviewComments', 'replyToReviewComment'] as const)('%s_notAPullRequestUrl_throwsGitHubNotFoundWithoutCallingGitHub', async (method) => {
    const { client, calls } = aClient();
    const url = 'https://github.com/acme/orders-mcp/issues/7';

    await expect(method === 'listReviewComments' ? client.listReviewComments(url) : client.replyToReviewComment(url, 1, 'reply')).rejects.toThrow(GitHubNotFound);
    expect(calls).toEqual([]);
  });

  it('getPullRequest_notAPullRequestUrl_throwsGitHubNotFoundWithoutCallingGitHub', async () => {
    const { client, calls } = aClient();

    await expect(client.getPullRequest('https://github.com/acme/orders-mcp/issues/7')).rejects.toThrow(GitHubNotFound);
    expect(calls).toEqual([]);
  });

  it.each([
    ['429WithRetryAfter', () => aResponse(429, { message: 'rate limited' }, { 'retry-after': '3' }), [3_000]],
    ['secondaryLimit403WithRetryAfter', () => aResponse(403, { message: 'secondary rate limit' }, { 'retry-after': '2' }), [2_000]],
    ['500', () => aResponse(500), [1_000]],
    ['502', () => aResponse(502), [1_000]],
    ['503', () => aResponse(503), [1_000]],
  ])('openPullRequest_%s_retriesAndReturnsUrl', async (_, first, sleeps) => {
    const { client, sleeps: slept } = aClient(first(), created());

    expect(await client.openPullRequest(aPullRequest())).toBe(PR_URL);
    expect(slept).toEqual(sleeps);
  });

  it.each([
    ['5xx', () => aResponse(503), GitHubRequestFailed],
    ['429WithoutRetryAfter', () => aResponse(429), GitHubRateLimited],
    ['exhaustedPrimaryLimit', () => aResponse(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }), GitHubRateLimited],
  ])('openPullRequest_%s_backsOffUpToTheLimitThenThrows', async (_, failing, error) => {
    const { client, calls, sleeps } = aClient(failing(), failing(), failing(), failing());

    await expect(client.openPullRequest(aPullRequest())).rejects.toThrow(error);
    expect({ attempts: calls.length, sleeps }).toEqual({ attempts: 4, sleeps: [1_000, 2_000, 4_000] });
  });

  it('openPullRequest_retryAfterBeyondMaxWait_throwsGitHubRateLimitedWithoutWaiting', async () => {
    const { client, sleeps } = aClient(aResponse(429, { message: 'rate limited' }, { 'retry-after': '3600' }));

    await expect(client.openPullRequest(aPullRequest())).rejects.toThrow(GitHubRateLimited);
    expect(sleeps).toEqual([]);
  });

  it.each([
    [401, GitHubAuthFailed],
    [403, GitHubAuthFailed],
    [404, GitHubNotFound],
  ])('openPullRequest_%i_throwsNamedErrorWithoutRetrying', async (status, error) => {
    const { client, calls } = aClient(aResponse(status, { message: 'Bad credentials' }));

    await expect(client.openPullRequest(aPullRequest())).rejects.toThrow(error);
    expect(calls).toHaveLength(1);
  });

  it('openPullRequest_422_throwsGitHubRequestFailedWithGitHubsMessage', async () => {
    const { client } = aClient(aResponse(422, { message: 'Validation Failed: A pull request already exists' }));

    await expect(client.openPullRequest(aPullRequest())).rejects.toThrow(/422.*A pull request already exists/);
  });

  it.each([
    ['NotJson', '<html>oops</html>'],
    ['WithoutHtmlUrl', { number: 7 }],
  ])('openPullRequest_body%s_throwsGitHubRequestFailed', async (_, body) => {
    const { client } = aClient(aResponse(201, body));

    await expect(client.openPullRequest(aPullRequest())).rejects.toThrow(GitHubRequestFailed);
  });

  it.each([
    ['401', () => [aResponse(401, { message: 'Bad credentials' })]],
    ['404', () => [aResponse(404, { message: 'Not Found' })]],
    ['422EchoingTheToken', () => [aResponse(422, { message: `token ${TOKEN} cannot open this pull request` })]],
    ['rateLimited', () => [aResponse(429), aResponse(429), aResponse(429), aResponse(429)]],
    ['malformedBody', () => [aResponse(201, `{"html_url": "${TOKEN}"`)]],
  ])('openPullRequest_%s_keepsTheTokenOutOfTheError', async (_, responses) => {
    const { client } = aClient(...responses());

    const error = await failureOf(client.openPullRequest(aPullRequest()));

    expect(`${errorReason(error)} ${JSON.stringify(error)}`).not.toContain(TOKEN);
  });
});
