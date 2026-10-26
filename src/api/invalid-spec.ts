export class InvalidSpec extends Error {
  override readonly name = 'InvalidSpec';

  constructor(
    readonly reason: string,
    options?: ErrorOptions,
  ) {
    super(`Invalid API spec: ${reason}`, options);
  }
}
