import { z } from 'zod';
import { type ApiSpec, findOperation } from './api-spec.js';
import { InvalidBindings } from './invalid-bindings.js';

const duplicates = (values: readonly string[]): string[] => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

const noDuplicates =
  <T>(what: string, nameOf: (item: T) => string) =>
  (ctx: z.core.ParsePayload<readonly T[]>) => {
    const repeated = duplicates(ctx.value.map(nameOf));
    if (repeated.length > 0) ctx.issues.push({ code: 'custom', message: `${what}: ${repeated.join(', ')}`, input: ctx.value });
  };

const ToolBindingSchema = z
  .strictObject({
    tool: z.string().min(1),
    operations: z
      .array(z.string().min(1))
      .min(1)
      .readonly()
      .check(noDuplicates('operations listed twice', (operation: string) => operation)),
  })
  .readonly();

export const ToolBindingsSchema = z
  .strictObject({
    bindings: z
      .array(ToolBindingSchema)
      .readonly()
      .check(noDuplicates('tools bound twice', (binding: { readonly tool: string }) => binding.tool)),
  })
  .readonly();

export type ToolBinding = z.infer<typeof ToolBindingSchema>;
export type ToolBindings = z.infer<typeof ToolBindingsSchema>;

// Returns each bound operation's key with the tools bound to it, sorted. Tools with no binding are allowed.
export function checkBindings(
  { bindings }: ToolBindings,
  spec: ApiSpec,
  tools: readonly { readonly name: string }[],
): ReadonlyMap<string, readonly string[]> {
  const toolNames = new Set(tools.map((t) => t.name));
  const pairs = bindings.flatMap(({ tool, operations }) => {
    if (!toolNames.has(tool)) throw new InvalidBindings(`tool ${tool} is not in the server's tools`);
    return operations.map((name) => {
      const operation = findOperation(spec, name);
      if (operation === undefined) throw new InvalidBindings(`tool ${tool} calls ${name}, which is not in the spec snapshot`);
      return [operation.key, tool] as const;
    });
  });
  return new Map(
    spec.operations.flatMap(({ key }) => {
      const bound = [...new Set(pairs.filter(([k]) => k === key).map(([, tool]) => tool))].sort();
      return bound.length === 0 ? [] : [[key, bound] as const];
    }),
  );
}
