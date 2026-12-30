export class TraderPaperReadinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderPaperReadinessError";
  }
}
