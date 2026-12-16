import type { FindingsSummary } from '../../ui/findings-summary.js';
import { type Html, html } from './html.js';
import { plural } from './parts.js';

const separated = (parts: readonly Html[]): Html => html`${parts.map((part, index) => html`${index === 0 ? '' : ' · '}${part}`)}`;

/** The summary the terminal prints, as HTML: same header, totals, cost and report path. The findings follow on the page, all of them. */
export function renderFindingsSummaryHtml(summary: FindingsSummary): Html {
  const { header } = summary;
  const total = summary.findings.length === 0 ? html`<span class="ok">✓ no findings</span>` : html`<strong>${plural(summary.findings.length, 'finding')}</strong>`;
  const totals = [
    total,
    ...summary.counts.map(({ urgency, count }) => html`<span class="urgency-${urgency}">${count} ${urgency}</span>`),
    ...(summary.deadLetters.length === 0 ? [] : [html`<span class="error">${plural(summary.deadLetters.length, 'dead letter')}</span>`]),
    ...(summary.cost === undefined ? [] : [html`<span class="cost">${summary.cost}</span>`]),
  ];
  const skipped = summary.skipped === 0 ? '' : html`   <span class="dim">(${plural(summary.skipped, 'analyser')} skipped)</span>`;
  return html`<h1><span class="command-name">${header.command}</span>${header.parts.map((part) => html` · ${part}`)}${header.note === undefined ? '' : html` · <span class="note">${header.note}</span>`}</h1>
<p class="totals">${separated(totals)}${skipped}</p>
<p class="dim">→ ${summary.reportPath}</p>`;
}
