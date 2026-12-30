export class TraderPaperValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderPaperValidationError";
  }
}
