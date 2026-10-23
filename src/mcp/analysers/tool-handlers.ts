import type { SourceFile } from '../source-file.js';

export type ToolHandler = {
  readonly tool: string;
  readonly path: string;
  readonly startLine: number;
  readonly call: string;
  readonly schema: ReadonlyMap<string, string>;
  readonly params: ReadonlyMap<string, string>;
  readonly body: string;
  readonly bodyOffset: number;
};

const OPEN_TO_CLOSE: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const REGISTER_TOOL = /\bregisterTool\(\s*(['"])([\w.-]+)\1/g;
const HANDLER_PARAMS = /^\s*,\s*(?:async\s*)?\(\s*\{([^}]*)\}[^)]*\)\s*(?::[^=]*)?=>\s*\{/;

// A text scan, not a parser: enough for the registerTool(name, { inputSchema }, ({ args }) => { ... }) shape the SDK documents.
export function findToolHandlers(file: SourceFile): ToolHandler[] {
  return [...file.content.matchAll(REGISTER_TOOL)].flatMap((match): ToolHandler[] => {
    const callStart = match.index + match[0].indexOf('(');
    const callEnd = closingIndex(file.content, callStart);
    const configStart = file.content.indexOf('{', match.index + match[0].length);
    if (callEnd === undefined || configStart === -1 || configStart > callEnd) return [];
    const configEnd = closingIndex(file.content, configStart);
    if (configEnd === undefined) return [];
    const handler = HANDLER_PARAMS.exec(file.content.slice(configEnd + 1, callEnd));
    if (handler === null) return [];
    const bodyStart = configEnd + 1 + handler.index + handler[0].length - 1;
    const bodyEnd = closingIndex(file.content, bodyStart);
    if (bodyEnd === undefined) return [];
    return [
      {
        tool: match[2] ?? '',
        path: file.path,
        startLine: lineAt(file.content, match.index),
        call: file.content.slice(match.index, callEnd + 1),
        schema: inputSchema(file.content.slice(configStart, configEnd + 1)),
        params: destructured(handler[1] ?? ''),
        body: file.content.slice(bodyStart, bodyEnd + 1),
        bodyOffset: bodyStart,
      },
    ];
  });
}

export const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

function inputSchema(config: string): Map<string, string> {
  const at = /\binputSchema\s*:\s*\{/.exec(config);
  if (at === null) return new Map();
  const start = at.index + at[0].length - 1;
  const end = closingIndex(config, start);
  if (end === undefined) return new Map();
  return new Map(
    topLevelParts(config.slice(start + 1, end)).flatMap((part): [string, string][] => {
      const entry = /^\s*['"]?([\w$]+)['"]?\s*:\s*([\s\S]+?)\s*$/.exec(part);
      return entry === null ? [] : [[entry[1] ?? '', entry[2] ?? '']];
    }),
  );
}

// Maps each local name to the input property it came from: ({ a, b: c = 1 }) gives a → a and c → b.
function destructured(params: string): Map<string, string> {
  return new Map(
    params.split(',').flatMap((part): [string, string][] => {
      const [key = '', local = key] = part.split('=')[0]?.split(':').map((s) => s.trim()) ?? [];
      return key === '' ? [] : [[local, key]];
    }),
  );
}

function topLevelParts(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i = skipString(text, i) + 1) {
    const char = text[i] ?? '';
    if (char in OPEN_TO_CLOSE) depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, text.slice(start)].filter((part) => part.trim() !== '');
}

function closingIndex(text: string, open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < text.length; i = skipString(text, i) + 1) {
    const char = text[i] ?? '';
    if (char in OPEN_TO_CLOSE) depth += 1;
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return undefined;
}

// Returns the index of the closing quote when i starts a string, so brackets inside strings don't count.
function skipString(text: string, i: number): number {
  const quote = text[i];
  if (quote !== "'" && quote !== '"' && quote !== '`') return i;
  for (let j = i + 1; j < text.length; j += 1) {
    if (text[j] === '\\') j += 1;
    else if (quote === '`' && text.startsWith('${', j)) j = closingIndex(text, j + 1) ?? text.length;
    else if (text[j] === quote) return j;
  }
  return text.length;
}
