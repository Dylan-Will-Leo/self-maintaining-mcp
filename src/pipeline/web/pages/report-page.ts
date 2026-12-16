import { join } from 'node:path';
import type { Finding } from '../../../shared/index.js';
import type { FindingsSummary } from '../../ui/findings-summary.js';
import { adaptSummary } from '../../ui/adapt-summary.js';
import { specSummary } from '../../ui/spec-summary.js';
import type { ReportFile, ServerFolderView } from '../server-folders.js';
import { type Html, html, page } from './html.js';
import { renderFindingsSummaryHtml } from './findings-summary-html.js';
import { command, errorBlock, findingsByUrgency, serverHref } from './parts.js';

type Report = Exclude<ReportFile, { error: string }>;

function details(folder: ServerFolderView, file: Report): Html {
  const { skipped, deadLetters } = file.report;
  return html`${skipped.length === 0 ? '' : html`<h2>Skipped analysers</h2>
<table><thead><tr><th>Analyser</th><th>Reason</th></tr></thead><tbody>${skipped.map((entry) => html`<tr><td>${entry.analyser}</td><td>${entry.reason}</td></tr>`)}</tbody></table>`}
${deadLetters.length === 0 ? '' : html`<h2>Dead letters</h2>
<table><thead><tr><th>Dead letter</th><th>From</th><th>Reason</th>${file.kind === 'adapt' ? html`<th>Replay</th>` : ''}</tr></thead><tbody>${deadLetters.map(
    (entry) => html`<tr><td><code>${entry.id}</code></td><td>${entry.analyser} · ${entry.method}</td><td>${entry.reason}</td>${file.kind === 'adapt' ? html`<td>${command(['replay', '--server', folder.dir, '--dead-letter', entry.id])}</td>` : ''}</tr>`,
  )}</tbody></table>`}`;
}

// Fills the server folder page's factory form, as a dry run: the person unticks it to push.
const factoryHref = (folder: ServerFolderView, file: string): string =>
  `${serverHref(folder.name)}?${new URLSearchParams({ command: 'factory', report: join(folder.dir, 'reports', file), 'dry-run': '1' }).toString()}#commands`;

function summaryOf(folder: ServerFolderView, file: Report): FindingsSummary<Finding> {
  const reportPath = join(folder.dir, 'reports', file.file);
  if (file.kind === 'spec') return specSummary(file.report, { reportPath });
  // A report doesn't record --rules-only. One that made no model call reads the same, as the terminal showed it.
  return adaptSummary(file.report, { command: 'adapt', rulesOnly: (file.report.cost?.calls ?? 0) === 0, reportPath });
}

export function renderReportPage(folder: ServerFolderView, file: ReportFile): string {
  const back = html`<p><a href="${serverHref(folder.name)}">← ${folder.name}</a></p>`;
  if ('error' in file) return page(file.file, html`${back}${errorBlock(file.file, file.error)}`);
  const summary = summaryOf(folder, file);
  return page(
    file.file,
    html`${back}${renderFindingsSummaryHtml(summary)}
<p class="dim">generated ${file.report.generatedAt}</p>
${summary.findings.length === 0 ? '' : html`<p><a class="button" href="${factoryHref(folder, file.file)}">send to factory</a></p>`}
${findingsByUrgency(summary.findings)}
${details(folder, file)}`,
  );
}
