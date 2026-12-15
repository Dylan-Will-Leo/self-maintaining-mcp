import { findOperation, type Operation } from '../api-spec.js';
import type { SpecContext } from '../spec-context.js';

// Bindings name operations as the snapshot did; a tool counts when its name still finds this operation.
export const boundTools = (ctx: SpecContext, operation: Operation): string[] =>
  ctx.bindings.bindings.filter(({ operations }) => operations.some((name) => findOperation(ctx.after, name)?.key === operation.key)).map(({ tool }) => tool).sort();
