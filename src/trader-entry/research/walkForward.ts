export type WalkForwardWindow = {
  readonly index: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly dates: readonly string[];
};

export function walkForwardWindows(dates: readonly string[], windowSize: number): WalkForwardWindow[] {
  if (!(windowSize > 0) || !Number.isInteger(windowSize)) {
    throw new Error("walk-forward window size must be a positive integer");
  }
  const ordered = [...dates].sort();
  const windows: WalkForwardWindow[] = [];
  for (let start = 0; start < ordered.length; start += windowSize) {
    const slice = ordered.slice(start, start + windowSize);
    const startDate = slice[0];
    const endDate = slice[slice.length - 1];
    if (startDate === undefined || endDate === undefined) continue;
    windows.push({
      index: windows.length,
      startDate,
      endDate,
      dates: slice,
    });
  }
  return windows;
}

export function windowsAreChronological(windows: readonly WalkForwardWindow[]): boolean {
  for (let i = 1; i < windows.length; i += 1) {
    const previous = windows[i - 1];
    const current = windows[i];
    if (previous === undefined || current === undefined) return false;
    if (previous.endDate >= current.startDate) return false;
  }
  return true;
}
