import { type Urgency, UrgencySchema } from '../../../shared/index.js';
import { type ReportFile, type RunFile, type ServerFolderView, isFailed } from '../server-folders.js';
import { type Html, html, page } from './html.js';

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

export const serverHref = (name: string): string => `/servers/${encodeURIComponent(name)}`;

export function urgencyCounts(findings: readonly { readonly urgency: Urgency }[]): Html {
  if (findings.length === 0) return html`<span class="ok">no findings</span>`;
  const counts = UrgencySchema.options.flatMap((urgency) => {
    const count = findings.filter((finding) => finding.urgency === urgency).length;
    return count === 0 ? [] : [html`<span class="urgency-${urgency}">${count} ${urgency}</span>`];
  });
  return html`${plural(findings.length, 'finding')}: ${counts.map((count, index) => html`${index === 0 ? '' : ' · '}${count}`)}`;
}

function newestReport(folder: ServerFolderView, kind: 'adapt' | 'spec'): Html {
  const newest = folder.reports.find((file): file is Extract<ReportFile, { kind: typeof kind }> => !isFailed(file) && file.kind === kind);
  if (newest === undefined) return html`<span class="none">none</span>`;
  return html`<a href="${serverHref(folder.name)}/reports/${encodeURIComponent(newest.file)}">${newest.file}</a><br>${urgencyCounts(newest.report.findings)}`;
}

function lastRun(folder: ServerFolderView): Html {
  const newest = folder.runs.find((file): file is Exclude<RunFile, { error: string }> => !isFailed(file));
  if (newest === undefined) return html`<span class="none">none</span>`;
  const committed = newest.run.outcomes.filter((outcome) => outcome.status === 'committed').length;
  const id = newest.file.replace(/\.json$/, '');
  return html`<a href="${serverHref(folder.name)}/runs/${encodeURIComponent(id)}">${newest.run.branch}</a><br>${committed} of ${plural(newest.run.workItems.length, 'work item')} committed`;
}

function row(folder: ServerFolderView): Html {
  const name = html`<a href="${serverHref(folder.name)}">${folder.name}</a>${folder.server !== undefined && folder.server !== folder.name ? html` <span class="dim">(${folder.server})</span>` : ''}`;
  const error = folder.error === undefined ? '' : html`<div class="error">failed to load: ${folder.error}</div>`;
  return html`<tr>
<td>${name}${error}</td>
<td>${newestReport(folder, 'adapt')}</td>
<td>${newestReport(folder, 'spec')}</td>
<td>${lastRun(folder)}</td>
<td>${folder.deadLetters === 0 ? html`<span class="none">0</span>` : html`<span class="error">${folder.deadLetters}</span>`}</td>
</tr>
`;
}

export function renderHomePage(folders: readonly ServerFolderView[]): string {
  return page(
    'Server folders',
    html`<h1>Server folders</h1>
<table>
<thead><tr><th>Server folder</th><th>Newest adapt report</th><th>Newest spec report</th><th>Last code factory run</th><th>Dead letters</th></tr></thead>
<tbody>
${folders.map(row)}</tbody>
</table>`,
  );
}
