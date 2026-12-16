import { describe, expect, it } from 'vitest';
import { type FactoryRunFixture, loadFactoryRunFixture } from '../../../../test/fixtures.js';
import { applyTrace, type FactoryProgress, finishFactoryProgress, startFactoryProgress } from '../../ui/factory-progress.js';
import { renderFactoryProgressHtml } from './factory-progress-html.js';

const ELAPSED_MS = 41_000;

const looseSchema = await loadFactoryRunFixture('loose-schema');

const after = ({ run, traces }: FactoryRunFixture, count: number): FactoryProgress =>
  traces.slice(0, count).reduce(applyTrace, startFactoryProgress({ server: run.server, workItems: run.workItems, dryRun: true }));

const changeIndex = looseSchema.traces.findIndex((trace) => trace.step === 'change');

describe('renderFactoryProgressHtml', () => {
  it('renderFactoryProgressHtml_looseSchemaAfterIntake_showsTheTesterRunning', () => {
    expect(renderFactoryProgressHtml(after(looseSchema, 1)).html).toMatchInlineSnapshot(`
      "<h3>factory · orders · 1 work item · dry run</h3>
      <table class="factory-progress"><tbody>
      <tr><td><strong>list_orders</strong></td><td class="dim">tool-design</td><td>tester <span class="mark-running">◌</span></td><td><span class="status-running">running</span></td></tr>
      </tbody></table>
      "
    `);
  });

  it('renderFactoryProgressHtml_looseSchemaAfterTheChange_showsTheChecksRunning', () => {
    expect(renderFactoryProgressHtml(after(looseSchema, changeIndex + 1)).html).toMatchInlineSnapshot(`
      "<h3>factory · orders · 1 work item · dry run</h3>
      <table class="factory-progress"><tbody>
      <tr><td><strong>list_orders</strong></td><td class="dim">tool-design</td><td>tester <span class="mark-passed">✓</span>  specialist <span class="mark-passed">✓</span>  checks <span class="mark-running">◌</span></td><td><span class="status-running">running</span></td></tr>
      </tbody></table>
      "
    `);
  });

  it('renderFactoryProgressHtml_looseSchemaFinished_showsTheCommitTotalsAndPullRequest', () => {
    const finished = finishFactoryProgress(after(looseSchema, looseSchema.traces.length), looseSchema.run, ELAPSED_MS);

    expect(renderFactoryProgressHtml(finished).html).toMatchInlineSnapshot(`
      "<h3>factory · orders · 1 work item · dry run</h3>
      <table class="factory-progress"><tbody>
      <tr><td><strong>list_orders</strong></td><td class="dim">tool-design</td><td>tester <span class="mark-passed">✓</span>  specialist <span class="mark-passed">✓</span>  checks <span class="mark-passed">✓</span>  review <span class="mark-passed">✓</span></td><td><span class="status-committed">committed 6199c1f</span></td></tr>
      </tbody></table>
      <p class="totals">1 committed · 0 for a person · $0.000 · 41 s</p>
      <p class="dim">→ <a href="https://github.example/fake-org/orders-mcp/pull/1" rel="noreferrer">https://github.example/fake-org/orders-mcp/pull/1</a></p>"
    `);
  });

  it('renderFactoryProgressHtml_reasonFromTheRun_isEscaped', () => {
    const state = after(looseSchema, 1);
    const [item] = state.workItems;
    if (item === undefined) throw new Error('no work item');

    const markup = renderFactoryProgressHtml({ ...state, workItems: [{ ...item, status: 'needs-person', reason: '<img src=x onerror=alert(1)>' }] }).html;

    expect(markup).toContain('↳ &lt;img src=x onerror=alert(1)&gt;');
  });
});
