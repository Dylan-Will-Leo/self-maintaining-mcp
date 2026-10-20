import { z } from 'zod';

export class InvalidAdaptInput extends Error {
  override readonly name = 'InvalidAdaptInput';

  constructor(
    readonly source: string,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${source}: ${detail}`, options);
  }
}

export function parseAdaptInput<S extends z.ZodType>(schema: S, input: unknown, source: string): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new InvalidAdaptInput(source, z.prettifyError(result.error), { cause: result.error });
  }
  return result.data;
}
