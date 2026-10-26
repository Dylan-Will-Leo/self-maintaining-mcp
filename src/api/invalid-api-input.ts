import { z } from 'zod';

export class InvalidApiInput extends Error {
  override readonly name = 'InvalidApiInput';

  constructor(
    readonly source: string,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${source}: ${detail}`, options);
  }
}

export function parseApiInput<S extends z.ZodType>(schema: S, input: unknown, source: string): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new InvalidApiInput(source, z.prettifyError(result.error), { cause: result.error });
  }
  return result.data;
}
