export class TraderPaperBrokerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderPaperBrokerError";
  }
}
