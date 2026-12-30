export class TraderAlpacaAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderAlpacaAuthError";
  }
}
