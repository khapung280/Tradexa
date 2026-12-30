export class TraderEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderEntryError";
  }
}
