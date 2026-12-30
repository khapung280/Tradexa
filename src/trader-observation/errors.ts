export class TraderObservationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderObservationError";
  }
}
