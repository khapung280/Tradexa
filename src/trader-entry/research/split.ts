export type ChronologicalSplit = {
  readonly dates: readonly string[];
  readonly train: readonly string[];
  readonly validation: readonly string[];
  readonly outOfSample: readonly string[];
  readonly trainStart: string | null;
  readonly trainEnd: string | null;
  readonly validationStart: string | null;
  readonly validationEnd: string | null;
  readonly outOfSampleStart: string | null;
  readonly outOfSampleEnd: string | null;
};

export function chronologicalSplit(dates: readonly string[]): ChronologicalSplit {
  const ordered = [...dates].sort();
  const trainCount = Math.floor(ordered.length * 0.6);
  const validationEndIndex = Math.floor(ordered.length * 0.8);
  const train = ordered.slice(0, trainCount);
  const validation = ordered.slice(trainCount, validationEndIndex);
  const outOfSample = ordered.slice(validationEndIndex);
  return {
    dates: ordered,
    train,
    validation,
    outOfSample,
    trainStart: train[0] ?? null,
    trainEnd: train[train.length - 1] ?? null,
    validationStart: validation[0] ?? null,
    validationEnd: validation[validation.length - 1] ?? null,
    outOfSampleStart: outOfSample[0] ?? null,
    outOfSampleEnd: outOfSample[outOfSample.length - 1] ?? null,
  };
}

export function splitNameForDate(split: ChronologicalSplit, date: string): "train" | "validation" | "outOfSample" | null {
  if (split.train.includes(date)) return "train";
  if (split.validation.includes(date)) return "validation";
  if (split.outOfSample.includes(date)) return "outOfSample";
  return null;
}
