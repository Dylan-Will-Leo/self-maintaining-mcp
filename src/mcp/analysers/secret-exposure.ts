import type { Analyser } from '../analyser.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import type { SourceFile } from '../source-file.js';

const MIN_SECRET_LENGTH = 16;
const SECRET_NAME = /key|secret|token|password/i;
const NAMED_LITERAL = new RegExp(`([A-Za-z_$][\\w$]*)\\s*[:=]\\s*(['"\`])([^'"\`]{${MIN_SECRET_LENGTH},})\\2`, 'g');
const KEY_SHAPES = [
  { prefix: 'sk_live_', label: 'an sk_live_ key' },
  { prefix: 'sk-', label: 'an sk- key' },
  { prefix: 'ghp_', label: 'a ghp_ key' },
  { prefix: 'AKIA', label: 'an AKIA key' },
] as const;
const QUOTED_LITERAL = /(['"`])([^'"`]+)\1/g;

export function createSecretExposureAnalyser(): Analyser {
  return {
    name: 'secret-exposure',
    category: 'security',
    appliesTo: (ctx) => ctx.source !== undefined && ctx.source.length > 0,
    analyse: (ctx) =>
      Promise.resolve(
        (ctx.source ?? []).flatMap((file) => {
          const finding = check(file);
          return finding === undefined ? [] : [finding];
        }),
      ),
  };
}

function check(file: SourceFile): RuleFinding | undefined {
  const evidence = file.content.split(/\r?\n/).flatMap((line, i): Evidence[] => {
    const detail = secretIn(line);
    return detail === undefined ? [] : [{ source: 'source', ref: `${file.path}:${i + 1}`, detail }];
  });
  if (evidence.length === 0) return undefined;

  const target = { kind: 'server', name: file.path } as const;
  return {
    id: findingId('secret-exposure', target),
    analyser: 'secret-exposure',
    category: 'security',
    urgency: 'critical',
    confidence: 0.9,
    target,
    title: `${evidence.length} hard-coded secret${evidence.length === 1 ? '' : 's'} in ${file.path}`,
    evidence,
    suggestion: 'Move the secret to config passed in at startup, rotate it, and remove it from git history.',
    related: [],
  };
}

// The report is read by people and passed to the pipeline, so evidence never repeats the secret.
function secretIn(line: string): string | undefined {
  for (const [, name = '', , value = ''] of line.matchAll(NAMED_LITERAL)) {
    if (SECRET_NAME.test(name)) return `${name} = ${redact(value)}`;
  }
  for (const [, , value = ''] of line.matchAll(QUOTED_LITERAL)) {
    const shape = KEY_SHAPES.find(({ prefix }) => isKeyShaped(value, prefix));
    if (shape !== undefined) return `${redact(value)} looks like ${shape.label}`;
  }
  return undefined;
}

const isKeyShaped = (value: string, prefix: string): boolean =>
  value.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(value.slice(prefix.length)) && value.length - prefix.length >= MIN_SECRET_LENGTH;

const redact = (value: string): string => `'${value.slice(0, 2)}…${value.slice(-2)}' (${value.length} characters)`;
