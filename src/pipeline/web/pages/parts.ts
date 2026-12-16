import { type Finding, type Urgency, UrgencySchema } from '../../../shared/index.js';
import { commandLine } from '../command-line.js';
import { type Html, html } from './html.js';

export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

export const serverHref = (folder: string): string => `/servers/${encodeURIComponent(folder)}`;
export const reportHref = (folder: string, file: string): string => `${serverHref(folder)}/reports/${encodeURIComponent(file)}`;
export const runHref = (folder: string, file: string): string => `${serverHref(folder)}/runs/${encodeURIComponent(file.replace(/\.json$/, ''))}`;

export const none = (text = 'none'): Html => html`<span class="none">${text}</span>`;

export function urgencyCounts(findings: readonly { readonly urgency: Urgency }[]): Html {
  if (findings.length === 0) return html`<span class="ok">no findings</span>`;
  const counts = UrgencySchema.options.flatMap((urgency) => {
    const count = findings.filter((finding) => finding.urgency === urgency).length;
    return count === 0 ? [] : [html`<span class="urgency-${urgency}">${count} ${urgency}</span>`];
  });
  return html`${plural(findings.length, 'finding')}: ${counts.map((count, index) => html`${index === 0 ? '' : ' · '}${count}`)}`;
}

// Only a web URL becomes a link: a value from a file could be javascript:.
export const externalLink = (url: string): Html => (/^https?:\/\//.test(url) ? html`<a href="${url}" rel="noreferrer">${url}</a>` : html`<code>${url}</code>`);

export const command = (argv: readonly string[]): Html => html`<pre class="command"><code>$ ${commandLine(argv)}</code></pre>`;

export function findingArticle(finding: Finding): Html {
  return html`<article class="finding">
<h3>${finding.title}</h3>
<p class="dim">${finding.analyser} · ${finding.method} · ${finding.target.kind} <code>${finding.target.name}</code> · confidence ${finding.confidence}</p>
<ul class="evidence">${finding.evidence.map((evidence) => html`<li><span class="dim">${evidence.source}</span> <code>${evidence.ref}</code>: ${evidence.detail}</li>`)}</ul>
<p><strong>Suggestion:</strong> ${finding.suggestion}</p>
</article>
`;
}

/** Findings grouped by urgency, most urgent first, or "no findings". */
export function findingsByUrgency(findings: readonly Finding[]): Html {
  if (findings.length === 0) return html`<p class="ok">✓ no findings</p>`;
  return html`${UrgencySchema.options.map((urgency) => {
    const group = findings.filter((finding) => finding.urgency === urgency);
    return group.length === 0 ? '' : html`<h2 class="urgency-${urgency}">${urgency} · ${group.length}</h2>
${group.map(findingArticle)}`;
  })}`;
}

export const errorBlock = (title: string, error: string): Html => html`<h1>${title}</h1>
<p class="error">This file fails its schema:</p>
<pre class="error">${error}</pre>`;
