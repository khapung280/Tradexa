export class TraderMarketMonitorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderMarketMonitorError";
  }
}
