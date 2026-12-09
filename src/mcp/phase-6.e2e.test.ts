import { describe, expect, it, vi } from 'vitest';
import { createFakeModel } from '../../test/fake-model.js';
import { type AdaptContextFixture, loadAdaptContextFixture, loadAdaptSettingsFixture, readMcpSpecVersionsFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink, defaultAnalysers, runAdapt } from './index.js';
import { checkMcpSpecVersions } from './spec-watch.js';

const settings = await loadAdaptSettingsFixture();
const clock = () => new Date('2026-12-09T00:00:00Z');
const healthy = { mcp: 'healthy', config: 'healthy', logs: 'healthy' } as const;

async function findingsOn(fixture: AdaptContextFixture) {
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(await loadAdaptContextFixture(fixture), { settings, analysers: defaultAnalysers(settings), clock, model: createFakeModel(), deadLetters });
  return { findings: report.findings.map((finding) => [finding.analyser, finding.target.name, finding.evidence.map((e) => e.detail)] as const), deadLetters: deadLetters.deadLetters };
}

describe('adapt phase 6', () => {
  it('phase6_specWatchOnTheRecordedVersions_findsNoAnalyserStale', async () => {
    const recorded = await readMcpSpecVersionsFixture();
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(recorded)));

    expect(await checkMcpSpecVersions(settings, { fetch, timeoutMs: 1000 })).toEqual({ newest: '2026-07-28', cited: '2026-07-28', stale: [] });
  });

  it.each([
    ['healthy', healthy],
    ['oauthHealthy', { ...healthy, config: 'oauth-healthy' }],
  ])('phase6_%s_givesNoFindingsWithEveryAnalyserOn', async (_, fixture) => {
    expect(await findingsOn(fixture)).toEqual({ findings: [], deadLetters: [] });
  });

  // schema-refs lists other tools than healthy's snapshot and grants, so rug-pull and the permission analysers flag those too.
  it('phase6_schemaRefs_givesOnlyTheBrokenRefAndTheLoopFromToolSchema', async () => {
    const { findings } = await findingsOn({ ...healthy, mcp: 'schema-refs' });

    expect(findings.filter(([analyser]) => analyser === 'tool-schema')).toEqual([
      ['tool-schema', 'update_order', ["update_order.address's $ref #/$defs/Address doesn't resolve in the schema", `update_order.parent's $ref chain is longer than ${settings.analysers['tool-schema'].maxRefDepth} or loops`]],
    ]);
  });

  it('phase6_oauthLegacyRegistration_givesOnlyTheIssAndRegistrationFindings', async () => {
    const { findings } = await findingsOn({ ...healthy, config: 'oauth-legacy-registration' });

    expect(findings).toEqual([
      ['mcp-oauth', 'auth.oauth.issuerParameter', ['no iss parameter in authorization responses']],
      ['mcp-oauth', 'auth.oauth.clientRegistration', ['clients register dynamically']],
    ]);
  });
});
