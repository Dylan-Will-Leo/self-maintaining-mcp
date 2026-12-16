import { findOperation, type Operation } from '../api-spec.js';
import { CHANGELOG_REVIEW_PROMPT } from '../prompts/changelog-review.js';
import type { SpecAnalyser, SpecModelStep, Target } from '../spec-analyser.js';
import type { SpecContext } from '../spec-context.js';
import type { SpecDelta } from '../spec-delta.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import { boundTools } from './bound-tools.js';

const NAME = 'changelog-review';

type Settings = SpecAnalyserSettings<'changelog-review'>;

const nameOf = (operation: Operation) => operation.operationId ?? operation.key;

const changed = (delta: SpecDelta) =>
  delta.matched.filter((d) => d.parameters.length + d.requestBody.length + d.responses.length + d.security.length > 0 || d.deprecated).map((d) => nameOf(d.operation));

const bound = (ctx: SpecContext) =>
  ctx.after.operations.flatMap((operation) => {
    const tools = boundTools(ctx, operation);
    return tools.length === 0 ? [] : [{ target: nameOf(operation), method: operation.method, path: operation.path, tools }];
  });

function modelStep({ changelogChars }: Settings): SpecModelStep {
  return {
    prompt: CHANGELOG_REVIEW_PROMPT,
    // The changelog is the company's text: it goes in a data block, never the instructions.
    input: (ctx, delta) => ({
      changelog: JSON.stringify((ctx.changelog ?? '').slice(0, changelogChars)),
      delta: JSON.stringify({ added: delta.added.map(nameOf), removed: delta.removed.map(nameOf), changed: changed(delta) }),
      bound: JSON.stringify(bound(ctx)),
      server: JSON.stringify(ctx.server),
    }),
    targets: (ctx) => new Set([ctx.server, ...ctx.after.operations.map(nameOf)]),
    target: (name, ctx): Target | undefined => {
      if (name === ctx.server) return { kind: 'server', name };
      return findOperation(ctx.after, name) === undefined ? undefined : { kind: 'operation', name };
    },
  };
}

// Model-only: no rule can read a changelog, so analyse finds nothing and the model step does the work.
export function createChangelogReviewAnalyser(settings: Settings): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: (ctx) => ctx.changelog !== undefined,
    analyse: () => Promise.resolve([]),
    modelStep: modelStep(settings),
  };
}
