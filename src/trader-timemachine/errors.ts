export class TraderTimemachineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraderTimemachineError";
  }
}
