import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '../../../../test/fixtures.js';
import { AdaptReportSchema } from '../../../mcp/index.js';
import { SpecReportSchema } from '../../../api/index.js';
import { CodeFactoryRunSchema } from '../../../code-factory/index.js';
import { DeadLetterSchema } from '../../../shared/index.js';
import type { ReportFile, ServerFolderView } from '../server-folders.js';
import { renderReportPage } from './report-page.js';
import { renderRunPage } from './run-page.js';
import { renderServerPage } from './server-page.js';

const DIR = '/servers/orders';

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(fixturePath(path), 'utf8')) as unknown;

const mainOf = (page: string): string => page.slice(page.indexOf('<main>') + '<main>'.length, page.indexOf('</main>')).trim();

// The page joins the report's path with the platform's separator; the snapshots show it as on POSIX.
const withPosixPath = (page: string, file: string): string => {
  const [native, posixPath] = [join(DIR, 'reports', file), posix.join(DIR, 'reports', file)];
  return page.replaceAll(native, posixPath).replaceAll(encodeURIComponent(native), encodeURIComponent(posixPath));
};

const aFolder = (view: Partial<ServerFolderView> = {}): ServerFolderView => ({ name: 'orders', dir: DIR, server: 'orders', reports: [], runs: [], deadLetters: [], ...view });

const adaptReport = async (name: string): Promise<ReportFile> => ({ file: '2026-10-01-adapt.json', kind: 'adapt', report: AdaptReportSchema.parse(await readJson(`reports/${name}.json`)) });

describe('renderReportPage', () => {
  it('renderReportPage_adaptReport_groupsFindingsByUrgencyWithEvidenceAndSuggestion', async () => {
    expect(withPosixPath(mainOf(renderReportPage(aFolder(), await adaptReport('loose-schema'))), '2026-10-01-adapt.json')).toMatchInlineSnapshot(`
      "<p><a href="/servers/orders">← orders</a></p><h1><span class="command-name">adapt</span> · orders · 2026-09-01 → 2026-09-30</h1>
      <p class="totals"><strong>2 findings</strong> · <span class="urgency-critical">1 critical</span> · <span class="urgency-low">1 low</span> · <span class="cost">unpriced</span>   <span class="dim">(5 analysers skipped)</span></p>
      <p class="dim">→ /servers/orders/reports/2026-10-01-adapt.json</p>
      <p class="dim">generated 2026-10-01T00:00:00.000Z</p>
      <p><a class="button" href="/servers/orders?command=factory&amp;report=%2Fservers%2Forders%2Freports%2F2026-10-01-adapt.json&amp;dry-run=1#commands">send to factory</a></p>
      <h2 class="urgency-critical">critical · 1</h2>
      <article class="finding">
      <h3>list_orders changed since the tool snapshot approved 2026-08-15T00:00:00Z</h3>
      <p class="dim">rug-pull · rules · tool <code>list_orders</code> · confidence 1</p>
      <ul class="evidence"><li><span class="dim">tools</span> <code>list_orders.inputSchema</code>: changed since the snapshot</li><li><span class="dim">tools</span> <code>list_orders.annotations</code>: changed since the snapshot</li></ul>
      <p><strong>Suggestion:</strong> Review the change to list_orders, then re-approve the tool snapshot or roll the tool back.</p>
      </article>
      <h2 class="urgency-low">low · 1</h2>
      <article class="finding">
      <h3>list_orders has 2 schema problems</h3>
      <p class="dim">tool-schema · rules · tool <code>list_orders</code> · confidence 0.9</p>
      <ul class="evidence"><li><span class="dim">tools</span> <code>list_orders.inputSchema.properties.status</code>: list_orders.status has no type</li><li><span class="dim">tools</span> <code>list_orders.annotations</code>: list_orders has no readOnlyHint</li></ul>
      <p><strong>Suggestion:</strong> Give status a type. Mark list_orders readOnlyHint: true.</p>
      </article>

      <h2>Skipped analysers</h2>
      <table><thead><tr><th>Analyser</th><th>Reason</th></tr></thead><tbody><tr><td>expired-permissions</td><td>does not apply</td></tr><tr><td>secret-exposure</td><td>does not apply</td></tr><tr><td>input-injection</td><td>does not apply</td></tr><tr><td>mcp-oauth</td><td>does not apply</td></tr><tr><td>tool-shadowing</td><td>does not apply</td></tr></tbody></table>"
    `);
  });

  it('renderReportPage_noFindings_saysNoFindings', async () => {
    const main = mainOf(renderReportPage(aFolder(), await adaptReport('healthy')));

    expect(main).toContain('<p class="ok">✓ no findings</p>');
    expect(main).not.toContain('<article');
  });

  it('renderReportPage_specReport_namesTheSpecVersions', async () => {
    const report = SpecReportSchema.parse(await readJson('reports/api-v2-removed-endpoint.json'));

    const main = mainOf(renderReportPage(aFolder(), { file: '2026-10-01-spec.json', kind: 'spec', report }));

    expect(main).toContain(`<h1><span class="command-name">spec</span> · orders · ${report.spec.title} 1.0.0 → 2.0.0</h1>`);
    expect(main).toContain('<h2 class="urgency-critical">critical · 1</h2>');
  });

  it('renderReportPage_reportFailingItsSchema_showsTheError', () => {
    const main = mainOf(renderReportPage(aFolder(), { file: '2026-10-01-adapt.json', error: '✖ Invalid input: expected string\n  → at server' }));

    expect(main).toContain('<pre class="error">✖ Invalid input: expected string\n  → at server</pre>');
  });
});

describe('renderRunPage', () => {
  it('renderRunPage_committedRun_showsEachWorkItemWithItsOutcomeBranchPullRequestAndCost', async () => {
    const run = CodeFactoryRunSchema.parse(await readJson('factory-runs/required-field/run.json'));

    expect(mainOf(renderRunPage(aFolder(), { file: `${run.id}.json`, run }))).toMatchInlineSnapshot(`
      "<p><a href="/servers/orders">← orders</a></p><h1>factory · orders · run 00ea9a7c51d03baa</h1>
      <ul class="facts">
      <li>Branch: <code>code-factory/orders-2026-10-01</code></li>
      <li>Pull request: <a href="https://github.example/fake-org/orders-mcp/pull/1" rel="noreferrer">https://github.example/fake-org/orders-mcp/pull/1</a></li>
      <li>Cost: $0.0000 · 0 input and 0 output tokens</li>
      <li>API snapshot: 1.0.0 → 2.0.0</li>
      </ul>
      <h2>Work items</h2>
      <table><thead><tr><th>Work item</th><th>Specialist</th><th>Target</th><th>Findings</th><th>Outcome</th></tr></thead><tbody><tr>
      <td><code>a48aa7077280413c</code></td>
      <td>api-compatibility</td>
      <td>operation <code>createRefund</code><br><span class="urgency-critical">critical</span></td>
      <td><ul><li>Body field \`reason\` is now required. \`create_refund\` doesn&#39;t send it.</li></ul></td>
      <td><span class="ok">committed</span> <code>5b5e098ccf4a</code><br><span class="dim">2 review rounds · ✓ npm test · ✓ npm run lint · ✓ npm run typecheck</span></td>
      </tr>
      </tbody></table>"
    `);
  });

  it('renderRunPage_pullRequestThatIsNotAWebUrl_isNotALink', async () => {
    const run = CodeFactoryRunSchema.parse({ ...((await readJson('factory-runs/required-field/run.json')) as object), pullRequest: 'javascript:alert(1)' });

    const main = mainOf(renderRunPage(aFolder(), { file: `${run.id}.json`, run }));

    expect(main).toContain('Pull request: <code>javascript:alert(1)</code>');
    expect(main).not.toContain('href="javascript:');
  });
});

describe('renderServerPage', () => {
  it('renderServerPage_deadLetters_showsReplayForAdaptOnesAndTheErrorForABadLine', async () => {
    const lines = (await readFile(fixturePath('dead-letters/mixed.jsonl'), 'utf8')).trim().split('\n');
    const deadLetters = lines.map((line, index) => {
      const parsed = DeadLetterSchema.safeParse(JSON.parse(line));
      return parsed.success ? { line: index + 1, deadLetter: parsed.data } : { line: index + 1, error: 'id: Too small' };
    });

    const main = mainOf(renderServerPage(aFolder({ deadLetters })));

    expect(main).toContain('$ self-maintaining-mcp replay --server /servers/orders --dead-letter 3f1c9a7e5b2d4c60');
    expect(main).toContain('$ self-maintaining-mcp replay --server /servers/orders --dead-letter 8b04d2e6a1f37c95');
    expect(main).not.toContain('--dead-letter c2e7f05b9d4a1386');
    expect(main).toContain('<td>tool-design · change</td>');
    expect(main).toContain('<tr><td>line 4</td><td colspan="3" class="error">id: Too small</td></tr>');
  });

  it('renderServerPage_emptyFolder_saysNoneForEachSection', () => {
    expect(mainOf(renderServerPage(aFolder())).match(/<p><span class="none">none<\/span><\/p>/g)).toHaveLength(3);
  });

  it('renderServerPage_folderPathWithSpaces_quotesItInTheReplayLine', async () => {
    const [line = ''] = (await readFile(fixturePath('dead-letters/mixed.jsonl'), 'utf8')).split('\n');
    const deadLetter = DeadLetterSchema.parse(JSON.parse(line));

    const main = mainOf(renderServerPage(aFolder({ dir: "/my servers/it's orders", deadLetters: [{ line: 1, deadLetter }] })));

    expect(main).toContain("$ self-maintaining-mcp replay --server &#39;/my servers/it&#39;\\&#39;&#39;s orders&#39; --dead-letter 3f1c9a7e5b2d4c60");
  });
});
