import { join } from 'node:path';
import type { AdaptCost } from '../../../mcp/index.js';
import type { ReportFile, ServerFolderView } from '../server-folders.js';
import { type Html, html, page } from './html.js';
import { command, errorBlock, findingsByUrgency, plural, serverHref, urgencyCounts } from './parts.js';

type Report = Exclude<ReportFile, { error: string }>;

const formatCost = (cost: AdaptCost): string =>
  cost.unpriced === true ? `unpriced · ${cost.inputTokens} input and ${cost.outputTokens} output tokens` : `$${cost.totalUsd.toFixed(4)} · ${plural(cost.calls, 'model call')}`;

function heading(file: Report): string {
  if (file.kind === 'spec') return `spec · ${file.report.server} · ${file.report.spec.title} ${file.report.spec.before} → ${file.report.spec.after}`;
  return `adapt · ${file.report.server} · ${file.report.window.from.slice(0, 10)} → ${file.report.window.to.slice(0, 10)}`;
}

function summary(file: Report): Html {
  const { findings, deadLetters, skipped } = file.report;
  const cost = file.kind === 'adapt' && file.report.cost !== undefined ? formatCost(file.report.cost) : undefined;
  const parts = [urgencyCounts(findings), deadLetters.length === 0 ? '' : html` · <span class="error">${plural(deadLetters.length, 'dead letter')}</span>`, cost === undefined ? '' : html` · ${cost}`];
  return html`<p class="summary">${parts}${skipped.length === 0 ? '' : html` <span class="dim">(${plural(skipped.length, 'analyser')} skipped)</span>`}</p>`;
}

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

export function renderReportPage(folder: ServerFolderView, file: ReportFile): string {
  const back = html`<p><a href="${serverHref(folder.name)}">← ${folder.name}</a></p>`;
  if ('error' in file) return page(file.file, html`${back}${errorBlock(file.file, file.error)}`);
  return page(
    file.file,
    html`${back}<h1>${heading(file)}</h1>
<p class="dim">${file.file} · generated ${file.report.generatedAt}</p>
${summary(file)}
${file.report.findings.length === 0 ? '' : html`<p><a class="button" href="${factoryHref(folder, file.file)}">send to factory</a></p>`}
${findingsByUrgency(file.report.findings)}
${details(folder, file)}`,
  );
}
