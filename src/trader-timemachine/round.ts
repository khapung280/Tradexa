/** Python 3 round(): half-even, matching the time-machine reference. */
export function pythonRound(value: number, digits = 0): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const scaled = value * factor;
  const sign = scaled < 0 ? -1 : 1;
  const abs = Math.abs(scaled);
  const floor = Math.floor(abs);
  const frac = abs - floor;
  let rounded = floor;
  if (frac > 0.5) rounded = floor + 1;
  else if (frac === 0.5) rounded = floor % 2 === 0 ? floor : floor + 1;
  const result = (sign * rounded) / factor;
  return result === 0 ? 0 : result;
}

export function centsAway(value: number, long: boolean): number {
  const cents = pythonRound(value * 100, 4);
  return (long ? Math.floor(cents) : Math.ceil(cents)) / 100;
}
