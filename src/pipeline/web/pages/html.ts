const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

// Markup already escaped. Only `html` and `raw` make one, so every other value is escaped on the way in.
export type Html = { readonly html: string };

type Value = Html | string | number | undefined | false | readonly Value[];

const isHtml = (value: Value): value is Html => typeof value === 'object' && 'html' in value;

const render = (value: Value): string => {
  if (value === undefined || value === false) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return escapeHtml(value);
  if (isHtml(value)) return value.html;
  return value.map(render).join('');
};

export const html = (strings: TemplateStringsArray, ...values: readonly Value[]): Html => ({
  html: strings.reduce((out, text, index) => out + text + (index < values.length ? render(values[index]) : ''), ''),
});

// For markup this module builds itself, never for text from a file.
export const raw = (markup: string): Html => ({ html: markup });

export const page = (title: string, body: Html): string =>
  html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · self-maintaining-mcp</title>
<link rel="stylesheet" href="/static/app.css">
<script src="/static/app.js" defer></script>
</head>
<body>
<header><a href="/">self-maintaining-mcp</a></header>
<main>
${body}
</main>
</body>
</html>
`.html;
