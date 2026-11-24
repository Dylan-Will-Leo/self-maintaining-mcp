import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { SpecContext } from '../spec-context.js';
import { type FieldChange, type OperationDelta, securityRequirements } from '../spec-delta.js';

const NAME = 'auth-changes';

const requirementSet = (requirements: readonly string[]) => `[${requirements.join(',')}]`;

export function createAuthChangesAnalyser(settings: SpecAnalyserSettings<'auth-changes'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (ctx, delta) =>
      Promise.resolve([
        ...delta.matched.filter((d) => d.security.length > 0).map((d) => operationFinding(ctx, d, settings.confidence)),
        ...delta.servers.filter((c) => c.change === 'removed').map((c) => serverFinding(c, settings.serverConfidence)),
      ]),
  };
}

function securityEvidence(ctx: SpecContext, delta: OperationDelta): RuleFinding['evidence'] {
  const requirementChange = delta.security.find((c) => c.change === 'removed' || c.change === 'added');
  const before = securityRequirements(ctx.before, delta.previous);
  const after = securityRequirements(ctx.after, delta.operation);
  return [
    ...(requirementChange === undefined ? [] : [{ source: 'spec' as const, ref: requirementChange.location, detail: `${requirementSet(before)} → ${requirementSet(after)}` }]),
    ...delta.security.filter((c) => c.change === 'type-changed').map((c) => ({ source: 'spec' as const, ref: c.location, detail: `${c.before ?? ''} → ${c.after ?? ''}` })),
  ];
}

function operationFinding(ctx: SpecContext, delta: OperationDelta, confidence: number): RuleFinding {
  const name = delta.operation.operationId ?? delta.operation.key;
  const target = { kind: 'operation', name } as const;
  const tools = delta.tools.map((tool) => `\`${tool}\``).join(', ');
  const isBound = delta.tools.length > 0;
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: isBound ? 'critical' : 'medium',
    confidence,
    target,
    title: isBound
      ? `Operation \`${name}\` changed how it authenticates. ${tools} ${delta.tools.length === 1 ? 'calls' : 'call'} it.`
      : `Operation \`${name}\` changed how it authenticates. No tool calls it.`,
    evidence: [
      ...securityEvidence(ctx, delta),
      ...delta.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: isBound ? `Change how ${tools} authenticate to \`${name}\`: every call fails until they do.` : 'Nothing to change: no tool calls it.',
    related: [],
  };
}

function serverFinding(change: FieldChange, confidence: number): RuleFinding {
  const parsed: unknown = JSON.parse(change.before ?? '""');
  const url = typeof parsed === 'string' ? parsed : (change.before ?? '');
  const target = { kind: 'server', name: url } as const;
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: 'critical',
    confidence,
    target,
    title: `Server URL \`${url}\` was removed from the spec.`,
    evidence: [{ source: 'spec', ref: change.location, detail: 'removed' }],
    suggestion: `If the MCP server calls \`${url}\`, point it at a URL the spec still lists.`,
    related: [],
  };
}
