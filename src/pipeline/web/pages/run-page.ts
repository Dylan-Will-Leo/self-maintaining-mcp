import type { RunFile, ServerFolderView } from '../server-folders.js';
import { type Html, html, page } from './html.js';
import { errorBlock, externalLink, none, plural, serverHref } from './parts.js';

type Run = Exclude<RunFile, { error: string }>['run'];
type Outcome = Run['outcomes'][number];

function outcomeCell(outcome: Outcome | undefined): Html {
  if (outcome === undefined) return none('no outcome');
  switch (outcome.status) {
    case 'committed':
      return html`<span class="ok">committed</span> <code>${outcome.commit.slice(0, 12)}</code><br><span class="dim">${plural(outcome.reviewRounds, 'review round')} · ${outcome.checks.map((check) => `${check.passed ? '✓' : '✗'} ${check.command}`).join(' · ')}</span>`;
    case 'dead-lettered':
      return html`<span class="error">dead-lettered</span> at ${outcome.agent} · ${outcome.step}<br>${outcome.reason}`;
    case 'needs-person':
    case 'not-attempted':
      return html`<span class="urgency-medium">${outcome.status}</span><br>${outcome.reason}`;
  }
}

function workItems(run: Run): Html {
  const rows = run.workItems.map((item) => {
    const outcome = run.outcomes.find((entry) => entry.workItem === item.id);
    return html`<tr>
<td><code>${item.id}</code></td>
<td>${item.specialist}</td>
<td>${item.target.kind} <code>${item.target.name}</code><br><span class="urgency-${item.urgency}">${item.urgency}</span></td>
<td><ul>${item.findings.map((finding) => html`<li>${finding.title}</li>`)}</ul></td>
<td>${outcomeCell(outcome)}</td>
</tr>
`;
  });
  return html`<table><thead><tr><th>Work item</th><th>Specialist</th><th>Target</th><th>Findings</th><th>Outcome</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function extras(run: Run): Html {
  return html`${run.skipped.length === 0 ? '' : html`<h2>Skipped findings</h2>
<table><thead><tr><th>Finding</th><th>Reason</th><th>Pull request</th></tr></thead><tbody>${run.skipped.map((entry) => html`<tr><td>${entry.finding.title}</td><td>${entry.reason}</td><td>${externalLink(entry.pullRequest)}</td></tr>`)}</tbody></table>`}
${run.needsPerson.length === 0 ? '' : html`<h2>Left for a person</h2>
<ul>${run.needsPerson.map((finding) => html`<li>${finding.title}</li>`)}</ul>`}
${run.deadLetters.length === 0 ? '' : html`<h2>Report dead letters</h2>
<table><thead><tr><th>Dead letter</th><th>From</th><th>Reason</th></tr></thead><tbody>${run.deadLetters.map((entry) => html`<tr><td><code>${entry.id}</code></td><td>${entry.analyser} · ${entry.method}</td><td>${entry.reason}</td></tr>`)}</tbody></table>`}`;
}

export function renderRunPage(folder: ServerFolderView, file: RunFile): string {
  const back = html`<p><a href="${serverHref(folder.name)}">← ${folder.name}</a></p>`;
  if ('error' in file) return page(file.file, html`${back}${errorBlock(file.file, file.error)}`);
  const { run } = file;
  const snapshot = run.apiSnapshot === undefined ? '' : html`<li>API snapshot: ${run.apiSnapshot.from} → ${run.apiSnapshot.to}${run.apiSnapshot.moved ? '' : ' (not moved)'}</li>`;
  return page(
    `run ${run.id}`,
    html`${back}<h1>factory · ${run.server} · run ${run.id}</h1>
<ul class="facts">
<li>Branch: <code>${run.branch}</code></li>
<li>Pull request: ${run.pullRequest === undefined ? none() : externalLink(run.pullRequest)}</li>
<li>Cost: $${run.cost.totalUsd.toFixed(4)} · ${run.cost.inputTokens} input and ${run.cost.outputTokens} output tokens</li>
${snapshot}
</ul>
<h2>Work items</h2>
${workItems(run)}
${extras(run)}`,
  );
}
