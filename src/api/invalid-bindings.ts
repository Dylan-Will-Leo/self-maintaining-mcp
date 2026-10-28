export class InvalidBindings extends Error {
  override readonly name = 'InvalidBindings';

  constructor(
    readonly reason: string,
    options?: ErrorOptions,
  ) {
    super(`Invalid tool bindings: ${reason}`, options);
  }
}
