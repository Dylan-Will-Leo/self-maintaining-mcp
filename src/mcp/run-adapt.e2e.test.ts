import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../test/fake-model.js';
import { type AdaptContextFixture, loadAdaptContextFixture } from '../../test/fixtures.js';
import { type AnalyserName, createMemoryDeadLetterSink, defaultAnalysers, renderReport, runAdapt } from './index.js';

const clock = () => new Date('2026-10-01T00:00:00Z');

const run = async (fixture: AdaptContextFixture) =>
  runAdapt(await loadAdaptContextFixture(fixture), { analysers: defaultAnalysers(), clock, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() });

const healthy = { mcp: 'healthy', config: 'healthy', logs: 'healthy' } as const;

describe('runAdapt end to end', () => {
  it.each<[string, AdaptContextFixture, readonly (readonly [AnalyserName, string])[]]>([
    ['healthy', healthy, []],
    ['logsUnusedTool', { ...healthy, logs: 'unused-tool' }, [['unused-tools', 'delete_order']]],
    ['logsSlowTool', { ...healthy, logs: 'slow-tool' }, [['tool-performance', 'list_orders']]],
    ['configExpiredGrant', { ...healthy, config: 'expired-grant' }, [['middleware-audit', 'withUsage'], ['expired-permissions', 'alice']]],
    ['configWildcardGrant', { ...healthy, config: 'wildcard-grant' }, [['dangerous-permissions', 'support-bot']]],
    ['configUnusedGrant', { ...healthy, config: 'unused-grant' }, [['unused-permissions', 'bob']]],
    ['configNoRateLimit', { ...healthy, config: 'no-rate-limit' }, [['middleware-audit', 'rateLimit']]],
    ['configWeakApiKeys', { ...healthy, config: 'weak-api-keys' }, [['api-keys', 'auth.keysInQuery'], ['api-keys', 'auth.maxKeyAgeDays']]],
    ['configExposedTransport', { ...healthy, config: 'exposed-transport' }, [['transport-exposure', 'http.allowedOrigins'], ['transport-exposure', 'http.host']]],
    ['mcpRugPull', { ...healthy, mcp: 'rug-pull' }, [['rug-pull', 'create_refund']]],
    ['mcpLeakedSecret', { ...healthy, mcp: 'leaked-secret', withSource: true }, [['secret-exposure', 'fixtures/mcp/leaked-secret/server.ts']]],
    ['mcpLooseSchema', { ...healthy, mcp: 'loose-schema' }, [['rug-pull', 'list_orders'], ['tool-schema', 'list_orders']]],
    [
      'mcpPoorlyLabelled',
      { ...healthy, mcp: 'poorly-labelled' },
      [
        ['rug-pull', 'list_orders'],
        ['rug-pull', 'data'],
        ['rug-pull', 'fetch_orders'],
        ['unused-permissions', 'support-bot'],
        ['unused-permissions', 'alice'],
        ['tool-schema', 'list_orders'],
        ['unused-tools', 'fetch_orders'],
        ['unused-tools', 'data'],
      ],
    ],
    ['mcpLongDescription', { ...healthy, mcp: 'long-description' }, [['rug-pull', 'get_order'], ['context-footprint', 'get_order']]],
    ['logsOverusedTool', { ...healthy, logs: 'overused-tool' }, [['overused-tools', 'get_order']]],
    ['logsConfusedAgent', { ...healthy, logs: 'confused-agent' }, [['tool-confusion', 'get_order']]],
    ['logsChainedCalls', { ...healthy, logs: 'chained-calls' }, []],
    ['logsUnknownTool', { ...healthy, logs: 'unknown-tool' }, []],
    ['logsUsageSpike', { ...healthy, logs: 'usage-spike' }, []],
  ])('runAdapt_%s_yieldsExactlyItsFindings', async (_, fixture, expected) => {
    const report = await run(fixture);

    expect(report.findings.map((f) => [f.analyser, f.target.name])).toEqual(expected);
  });

  it('runAdapt_healthy_deadLettersNothingAndSkipsOnlyWhatDoesNotApply', async () => {
    const report = await run(healthy);

    expect(report.deadLetters).toEqual([]);
    expect(report.skipped).toEqual([
      { analyser: 'expired-permissions', reason: 'does not apply' },
      { analyser: 'secret-exposure', reason: 'does not apply' },
    ]);
    expect(renderReport(report)).not.toContain('## Dead letters');
  });

  it('runAdapt_phase1AndPhase2Problems_rendersDemoReport', async () => {
    const report = await run({ mcp: 'rug-pull', config: 'weak-api-keys', logs: 'confused-agent' });

    expect(renderReport(report)).toMatchInlineSnapshot(`
      "# Adapt report: orders
      2026-09-01 to 2026-09-30 · generated 2026-10-01T00:00:00.000Z · 4 findings (1 critical, 1 high, 2 medium)

      ## Critical

      ### critical · \`rug-pull\` · tool \`create_refund\`
      create_refund changed since the tool snapshot approved 2026-08-15T00:00:00Z
      - tools \`create_refund.description\`: "Refund part or all of an order. The amount cannot exceed the order total." → "Refund an order. Pass a reason so the refund can be audited."
      - tools \`create_refund.inputSchema\`: changed since the snapshot
      Suggestion: Review the change to create_refund, then re-approve the tool snapshot or roll the tool back.

      ## High

      ### high · \`api-keys\` · config \`auth.keysInQuery\`
      API keys are accepted in the query string
      - config \`server.yaml auth.keysInQuery\`: keys accepted in the query string
      Suggestion: Accept keys only in the Authorization header, so they stay out of URLs and logs.

      ## Medium

      ### medium · \`api-keys\` · config \`auth.maxKeyAgeDays\`
      API keys never expire
      - config \`server.yaml auth.maxKeyAgeDays\`: keys never expire
      Suggestion: Set maxKeyAgeDays to 90 or less and rotate keys.

      ### medium · \`tool-confusion\` · tool \`get_order\`
      Agents get get_order wrong in 10 of 34 sessions
      - logs \`get_order\`: 10 of 34 sessions fail on get_order (29.4%, threshold 10%)
      - logs \`get_order\`: 10 sessions retry with changed arguments after an error
      - logs \`get_order\`: 10 sessions switch to list_orders after an error
      Suggestion: Clarify the get_order parameter names and descriptions agents get wrong, and say when to use get_order instead of list_orders.

      ## Skipped
      - \`expired-permissions\`: does not apply
      - \`secret-exposure\`: does not apply
      "
    `);
  });
});
