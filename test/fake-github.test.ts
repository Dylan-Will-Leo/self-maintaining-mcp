import { describe, expect, it } from 'vitest';
import { createFakeGitHub } from './fake-github.js';

const aPullRequest = (title: string) => ({ repo: 'fake-org/orders-mcp', base: 'main', branch: 'code-factory/orders-2026-10-01', title, body: `Fixes ${title}.` });

describe('createFakeGitHub', () => {
  it('openPullRequest_twoPullRequests_recordsEachAndReturnsItsUrl', async () => {
    const github = createFakeGitHub();

    const urls = [await github.openPullRequest(aPullRequest('first')), await github.openPullRequest(aPullRequest('second'))];

    expect(github.pullRequests).toEqual([
      { url: urls[0], ...aPullRequest('first') },
      { url: urls[1], ...aPullRequest('second') },
    ]);
    expect(urls).toEqual(['https://github.example/fake-org/orders-mcp/pull/1', 'https://github.example/fake-org/orders-mcp/pull/2']);
  });

  it('getPullRequest_openedPullRequest_isOpenWithNoComments', async () => {
    const github = createFakeGitHub();
    const url = await github.openPullRequest(aPullRequest('first'));

    expect(await github.getPullRequest(url)).toEqual({ state: 'open', comments: [] });
  });

  it('getPullRequest_afterSetStatus_returnsThatStatus', async () => {
    const github = createFakeGitHub();
    const url = await github.openPullRequest(aPullRequest('first'));
    const merged = { state: 'merged', comments: [{ body: 'Looks good', commitId: 'c1', path: 'src/server.ts' }] } as const;

    github.setStatus(url, merged);

    expect(await github.getPullRequest(url)).toEqual(merged);
  });

  it('getPullRequest_unknownUrl_throws', async () => {
    await expect(createFakeGitHub().getPullRequest('https://github.example/fake-org/orders-mcp/pull/9')).rejects.toThrow('pull/9');
  });
});
