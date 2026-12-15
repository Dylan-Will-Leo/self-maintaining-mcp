export class InvalidServerFolder extends Error {
  override readonly name = 'InvalidServerFolder';

  constructor(
    readonly file: string,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${file}: ${detail}`, options);
  }
}
