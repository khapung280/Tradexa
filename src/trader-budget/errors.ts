export class TraderBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderBudgetError";
  }
}
