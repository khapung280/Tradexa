export class TraderRiskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderRiskError";
  }
}
