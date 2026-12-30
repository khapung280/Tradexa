export type VolumeCheck =
  | { readonly ok: true; readonly ratio: number | null }
  | { readonly ok: false; readonly ratio: number | null; readonly reason: string };

export function confirmBreakoutVolume(input: {
  readonly volume: number | null;
  readonly averageRangeVolume: number | null;
  readonly minVolumeX: number | null;
}): VolumeCheck {
  if (input.minVolumeX === null) {
    const ratio = input.averageRangeVolume && input.volume !== null && input.averageRangeVolume > 0
      ? input.volume / input.averageRangeVolume
      : null;
    return { ok: true, ratio };
  }
  if (input.volume === null || !Number.isFinite(input.volume)) {
    return { ok: false, ratio: null, reason: "Trigger candle volume is missing. Volume confirmation was not assumed." };
  }
  if (input.averageRangeVolume === null || !(input.averageRangeVolume > 0)) {
    return { ok: false, ratio: null, reason: "Opening-range volume is missing. Volume confirmation was not assumed." };
  }
  const ratio = input.volume / input.averageRangeVolume;
  if (ratio < input.minVolumeX) {
    return {
      ok: false,
      ratio,
      reason: `closed above but on ${ratio.toFixed(2)}x the range's volume, under ${input.minVolumeX.toFixed(2)}x`,
    };
  }
  return { ok: true, ratio };
}
