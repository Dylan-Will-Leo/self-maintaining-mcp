import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { keyShapeOf, redact, secretNamePattern } from '../redact.js';
import type { SourceFile } from '../source-file.js';

const QUOTED_LITERAL = /(['"`])([^'"`]+)\1/g;

export function createSecretExposureAnalyser(settings: AnalyserSettings<'secret-exposure'>): Analyser {
  const secretName = secretNamePattern(settings);
  const namedLiteral = new RegExp(`([A-Za-z_$][\\w$]*)\\s*[:=]\\s*(['"\`])([^'"\`]{${settings.minSecretLength},})\\2`, 'g');

  // The report is read by people and passed to the pipeline, so evidence never repeats the secret.
  const secretIn = (line: string): string | undefined => {
    for (const [, name = '', , value = ''] of line.matchAll(namedLiteral)) {
      if (secretName.test(name)) return `${name} = ${redact(value)}`;
    }
    for (const [, , value = ''] of line.matchAll(QUOTED_LITERAL)) {
      const shape = keyShapeOf(value, settings);
      if (shape !== undefined) return `${redact(value)} looks like ${shape.label}`;
    }
    return undefined;
  };

  return {
    name: 'secret-exposure',
    category: 'security',
    appliesTo: (ctx) => ctx.source !== undefined && ctx.source.length > 0,
    analyse: (ctx) =>
      Promise.resolve(
        (ctx.source ?? []).flatMap((file) => {
          const finding = check(file, secretIn, settings);
          return finding === undefined ? [] : [finding];
        }),
      ),
  };
}

function check(
  file: SourceFile,
  secretIn: (line: string) => string | undefined,
  { urgency, confidence }: AnalyserSettings<'secret-exposure'>,
): RuleFinding | undefined {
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
    urgency,
    confidence,
    target,
    title: `${evidence.length} hard-coded secret${evidence.length === 1 ? '' : 's'} in ${file.path}`,
    evidence,
    suggestion: 'Move the secret to config passed in at startup, rotate it, and remove it from git history.',
    related: [],
  };
}
