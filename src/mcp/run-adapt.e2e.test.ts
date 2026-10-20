import { describe, expect, it } from 'vitest';
import { type AdaptContextFixture, loadAdaptContextFixture } from '../../test/fixtures.js';
import { phase1Analysers } from './analysers/index.js';
import { type AnalyserName, renderReport, runAdapt } from './index.js';

const clock = () => new Date('2026-10-01T00:00:00Z');

const run = async (fixture: AdaptContextFixture) =>
  runAdapt(await loadAdaptContextFixture(fixture), { analysers: phase1Analysers(), clock });

const healthy = { mcp: 'healthy', config: 'healthy', logs: 'healthy' } as const;

describe('runAdapt end to end', () => {
  it.each<[string, AdaptContextFixture, readonly (readonly [AnalyserName, string])[]]>([
    ['healthy', healthy, []],
    ['logsUnusedTool', { ...healthy, logs: 'unused-tool' }, [['unused-tools', 'delete_order']]],
    ['logsSlowTool', { ...healthy, logs: 'slow-tool' }, [['tool-performance', 'list_orders']]],
    ['configExpiredGrant', { ...healthy, config: 'expired-grant' }, [['expired-permissions', 'alice']]],
    ['configWildcardGrant', { ...healthy, config: 'wildcard-grant' }, [['dangerous-permissions', 'support-bot']]],
    ['configUnusedGrant', { ...healthy, config: 'unused-grant' }, [['unused-permissions', 'bob']]],
    ['mcpRugPull', { ...healthy, mcp: 'rug-pull' }, [['rug-pull', 'create_refund']]],
    ['logsOverusedTool', { ...healthy, logs: 'overused-tool' }, []],
    ['logsConfusedAgent', { ...healthy, logs: 'confused-agent' }, []],
    ['logsChainedCalls', { ...healthy, logs: 'chained-calls' }, []],
    ['logsUnknownTool', { ...healthy, logs: 'unknown-tool' }, []],
    ['logsUsageSpike', { ...healthy, logs: 'usage-spike' }, []],
  ])('runAdapt_%s_yieldsExactlyItsFindings', async (_, fixture, expected) => {
    const report = await run(fixture);

    expect(report.findings.map((f) => [f.analyser, f.target.name])).toEqual(expected);
  });

  it('runAdapt_allPhase1Problems_rendersDemoReport', async () => {
    const report = await run({ mcp: 'rug-pull', config: 'wildcard-grant', logs: 'slow-tool' });

    expect(renderReport(report)).toMatchInlineSnapshot(`
      "# Adapt report: orders
      2026-09-01 to 2026-09-30 · generated 2026-10-01T00:00:00.000Z · 3 findings (1 critical, 1 high, 1 medium)

      ## Critical

      ### critical · \`rug-pull\` · tool \`create_refund\`
      create_refund changed since the tool snapshot approved 2026-08-15T00:00:00Z
      - tools \`create_refund.description\`: "Refund part or all of an order. The amount cannot exceed the order total." → "Refund an order. Pass a reason so the refund can be audited."
      - tools \`create_refund.inputSchema\`: changed since the snapshot
      Suggestion: Review the change to create_refund, then re-approve the tool snapshot or roll the tool back.

      ## High

      ### high · \`dangerous-permissions\` · grant \`support-bot\`
      support-bot has the wildcard scope tools:* but only reads
      - permissions \`grants[1].scopes\`: tools:* covers 4 tools, including destructive delete_order
      - logs \`support-bot\`: 0 of 60 calls to write tools
      Suggestion: Replace tools:* with tools:get_order and tools:list_orders.

      ## Medium

      ### medium · \`tool-performance\` · tool \`list_orders\`
      list_orders is slow and failing
      - logs \`list_orders\`: p95 8000 ms over 137 calls (threshold 2000 ms)
      - logs \`list_orders\`: 24 of 137 calls timed out (17.5%, threshold 5%)
      Suggestion: Add pagination or caching to list_orders to cut its latency. Make list_orders fail fast or raise the server timeout, so calls stop timing out.

      ## Skipped
      - \`expired-permissions\`: does not apply
      "
    `);
  });
});
