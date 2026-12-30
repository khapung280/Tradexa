export class TraderPaperSimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderPaperSimError";
  }
}
