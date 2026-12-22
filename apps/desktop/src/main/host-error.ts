/** A host-side failure whose message is an English phrase for the employee (or, when `translated`, already in their language). */
export class HostError extends Error {
  constructor(
    message: string,
    readonly translated = false,
  ) {
    super(message);
    this.name = 'HostError';
  }
}
