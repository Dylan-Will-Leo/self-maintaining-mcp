import { isFailed, type ReportFile, type RunFile, type ServerFolderView } from '../server-folders.js';
import { type Html, html, page } from './html.js';
import { none, plural, reportHref, runHref, serverHref, urgencyCounts } from './parts.js';

type Report = Exclude<ReportFile, { error: string }>;
type Run = Exclude<RunFile, { error: string }>;

function newestReport(folder: ServerFolderView, kind: Report['kind']): Html {
  const newest = folder.reports.find((file): file is Report => !isFailed(file) && file.kind === kind);
  if (newest === undefined) return none();
  return html`<a href="${reportHref(folder.name, newest.file)}">${newest.file}</a><br>${urgencyCounts(newest.report.findings)}`;
}

export function runOutcomes(run: Run['run']): string {
  const committed = run.outcomes.filter((outcome) => outcome.status === 'committed').length;
  return `${committed} of ${plural(run.workItems.length, 'work item')} committed`;
}

function lastRun(folder: ServerFolderView): Html {
  const newest = folder.runs.find((file): file is Run => !isFailed(file));
  if (newest === undefined) return none();
  return html`<a href="${runHref(folder.name, newest.file)}">${newest.run.branch}</a><br>${runOutcomes(newest.run)}`;
}

export const deadLetterCount = (count: number): Html => (count === 0 ? none('0') : html`<span class="error">${count}</span>`);

function row(folder: ServerFolderView): Html {
  const name = html`<a href="${serverHref(folder.name)}">${folder.name}</a>${folder.server !== undefined && folder.server !== folder.name ? html` <span class="dim">(${folder.server})</span>` : ''}`;
  const error = folder.error === undefined ? '' : html`<div class="error">failed to load: ${folder.error}</div>`;
  return html`<tr>
<td>${name}${error}</td>
<td>${newestReport(folder, 'adapt')}</td>
<td>${newestReport(folder, 'spec')}</td>
<td>${lastRun(folder)}</td>
<td>${deadLetterCount(folder.deadLetters.length)}</td>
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
