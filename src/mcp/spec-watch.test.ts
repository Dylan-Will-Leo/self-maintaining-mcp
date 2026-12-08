import { describe, expect, it, vi } from 'vitest';
import { loadAdaptSettingsFixture, readMcpSpecVersionsFixture } from '../../test/fixtures.js';
import { checkMcpSpecVersions, MCP_SPEC_VERSIONS_URL } from './spec-watch.js';

const settings = await loadAdaptSettingsFixture();
const recorded = await readMcpSpecVersionsFixture();

const serving = (body: string, status = 200) => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(body, { status })));

const withoutVersionsAfter = (version: string): string =>
  JSON.stringify((JSON.parse(recorded) as { name: string }[]).filter((entry) => !/^\d{4}-\d{2}-\d{2}$/.test(entry.name) || entry.name <= version));

const citing = (...bases: string[][]) => ({ analysers: Object.fromEntries(bases.map((basis, i) => [`analyser-${i}`, { provenance: { basis, reviewed: '2026-10-27' } }])) });

describe('checkMcpSpecVersions', () => {
  it('checkMcpSpecVersions_newerVersionPublished_listsTheAnalysersCitingAnOlderOne', async () => {
    const result = await checkMcpSpecVersions(settings, { fetch: serving(recorded), timeoutMs: 1000 });

    expect(result).toEqual({ newest: '2026-07-28', cited: '2026-07-28', stale: ['mcp-oauth', 'middleware-audit', 'tool-naming', 'transport-exposure'] });
  });

  it('checkMcpSpecVersions_citedVersionIsTheNewest_listsNone', async () => {
    const result = await checkMcpSpecVersions(citing(['MCP spec 2025-11-25, tools'], ['MCP spec 2025-06-18, authorization', 'MCP spec 2025-11-25, authorization']), { fetch: serving(withoutVersionsAfter('2025-11-25')), timeoutMs: 1000 });

    expect(result).toEqual({ newest: '2025-11-25', cited: '2025-11-25', stale: [] });
  });

  it('checkMcpSpecVersions_analyserCitingTwoVersions_isJudgedByItsNewest', async () => {
    const result = await checkMcpSpecVersions(citing(['MCP spec 2024-11-05, tools', 'MCP spec 2026-07-28, tools'], ['MCP spec 2025-06-18, authorization']), { fetch: serving(recorded), timeoutMs: 1000 });

    expect(result).toEqual({ newest: '2026-07-28', cited: '2026-07-28', stale: ['analyser-1'] });
  });

  it('checkMcpSpecVersions_fetch_sendsNoCredentialsAndATimeout', async () => {
    const fetch = serving(recorded);

    await checkMcpSpecVersions(settings, { fetch, timeoutMs: 1000 });

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(MCP_SPEC_VERSIONS_URL);
    expect(init?.credentials).toBe('omit');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['FetchRejects', vi.fn(() => Promise.reject(new Error('getaddrinfo ENOTFOUND api.github.com'))), 'could not fetch the MCP spec versions: getaddrinfo ENOTFOUND api.github.com'],
    ['RateLimited', serving('{"message":"API rate limit exceeded"}', 403), 'could not fetch the MCP spec versions: HTTP 403'],
    ['BodyIsNotJson', serving('<html>'), 'the MCP spec versions response is not JSON'],
    ['BodyIsTheWrongShape', serving('{"message":"Not Found"}'), 'the MCP spec versions response is not a list of folders'],
    ['NoDatedVersions', serving('[{"name":"draft","type":"dir"}]'), 'the MCP spec versions response lists no dated versions'],
  ])('checkMcpSpecVersions_%s_returnsAnErrorResult', async (_, fetch, error) => {
    expect(await checkMcpSpecVersions(settings, { fetch, timeoutMs: 1000 })).toEqual({ error });
  });

  it('checkMcpSpecVersions_noAnalyserCitesAVersion_returnsAnErrorResult', async () => {
    expect(await checkMcpSpecVersions(citing(['RFC 9700']), { fetch: serving(recorded), timeoutMs: 1000 })).toEqual({ error: 'no analyser provenance cites an MCP spec version' });
  });
});
