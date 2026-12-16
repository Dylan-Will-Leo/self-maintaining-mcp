import type { FactoryEnd, FactoryProgress, Mark, WorkItemProgress } from '../../ui/factory-progress.js';
import { count, SHORT_SHA, STATUS_TEXT, SYMBOLS } from '../../ui/render-factory-progress.js';
import { type Html, html } from './html.js';
import { externalLink, plural } from './parts.js';

const mark = (value: Mark): Html => html`<span class="mark-${value}">${SYMBOLS[value]}</span>`;

function steps({ steps: done }: WorkItemProgress): Html {
  const step = (name: string, marks: readonly Mark[]): Html[] => (marks.length === 0 ? [] : [html`${name} ${marks.map((value, index) => html`${index === 0 ? '' : ' → '}${mark(value)}`)}`]);
  const one = (value: Mark | undefined): Mark[] => (value === undefined ? [] : [value]);
  const parts = [...step('tester', one(done.tester)), ...step('specialist', one(done.specialist)), ...step('checks', one(done.checks)), ...step('review', done.review)];
  return html`${parts.map((part, index) => html`${index === 0 ? '' : '  '}${part}`)}`;
}

function status(item: WorkItemProgress): Html {
  const text = item.commit === undefined || item.status !== 'committed' ? STATUS_TEXT[item.status] : `${STATUS_TEXT.committed} ${item.commit.slice(0, SHORT_SHA)}`;
  return html`<span class="status-${item.status}">${text}</span>`;
}

function end(items: readonly WorkItemProgress[], { costUsd, elapsedMs, branch, pullRequest }: FactoryEnd): Html {
  const [failed, notAttempted] = [count(items, 'failed'), count(items, 'not-attempted')];
  const totals = [
    `${count(items, 'committed')} committed`,
    `${count(items, 'needs-person')} for a person`,
    ...(failed === 0 ? [] : [`${failed} failed`]),
    ...(notAttempted === 0 ? [] : [`${notAttempted} not attempted`]),
    `$${costUsd.toFixed(3)}`,
    `${Math.round(elapsedMs / 1000)} s`,
  ];
  const where = pullRequest !== undefined && /^https?:\/\//.test(pullRequest) ? externalLink(pullRequest) : html`<code>${branch}</code>`;
  return html`<p class="totals">${totals.join(' · ')}</p>
<p class="dim">→ ${where}</p>`;
}

/** The rows the terminal draws for a factory run in progress, from the same state. */
export function renderFactoryProgressHtml(progress: FactoryProgress): Html {
  const rows = progress.workItems.map(
    (item) => html`<tr><td><strong>${item.target}</strong></td><td class="dim">${item.specialist}</td><td>${steps(item)}</td><td>${status(item)}</td></tr>
${item.reason === undefined ? '' : html`<tr><td colspan="4" class="reason">↳ ${item.reason}</td></tr>
`}`,
  );
  return html`<h3>factory · ${progress.server} · ${plural(progress.workItems.length, 'work item')}${progress.dryRun ? ' · dry run' : ''}</h3>
<table class="factory-progress"><tbody>
${rows}</tbody></table>
${progress.end === undefined ? '' : end(progress.workItems, progress.end)}`;
}
