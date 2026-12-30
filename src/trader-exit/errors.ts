export class TraderExitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderExitError";
  }
}
