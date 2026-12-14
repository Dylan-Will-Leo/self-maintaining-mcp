export type ParsedLine =
  | { readonly kind: 'empty' }
  | { readonly kind: 'command'; readonly argv: readonly string[] }
  | { readonly kind: 'slash'; readonly name: string; readonly args: readonly string[] }
  | { readonly kind: 'error'; readonly message: string };

type Tokens = { readonly tokens: readonly string[] } | { readonly error: string };

// A backslash escapes only a quote, a space or another backslash, so Windows paths like C:\Users\me need no doubling.
const ESCAPABLE = new Set(['"', "'", ' ', '\t', '\\']);

function tokenize(line: string): Tokens {
  const tokens: string[] = [];
  let current: string | undefined;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    const next = line.charAt(i + 1);
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else if (char === '\\' && quote === '"' && (next === '"' || next === '\\')) current = `${current ?? ''}${line.charAt((i += 1))}`;
      else current = `${current ?? ''}${char}`;
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= '';
    } else if (char === '\\' && ESCAPABLE.has(next)) {
      current = `${current ?? ''}${next}`;
      i += 1;
    } else if (char === ' ' || char === '\t') {
      if (current !== undefined) tokens.push(current);
      current = undefined;
    } else {
      current = `${current ?? ''}${char}`;
    }
  }
  if (quote !== undefined) return { error: 'unterminated quote' };
  return { tokens: current === undefined ? tokens : [...tokens, current] };
}

/** Splits a shell line into words, as a POSIX shell would for quotes, without expanding anything. */
export function parseLine(line: string): ParsedLine {
  const result = tokenize(line);
  if ('error' in result) return { kind: 'error', message: result.error };
  const [first, ...rest] = result.tokens;
  if (first === undefined) return { kind: 'empty' };
  if (first.startsWith('/') && first.length > 1 && !first.slice(1).includes('/')) return { kind: 'slash', name: first.slice(1), args: rest };
  return { kind: 'command', argv: result.tokens };
}
