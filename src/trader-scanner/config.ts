export type TraderScannerRules = {
  readonly minDailyBars: number;
  readonly breakoutLookback: number;
  readonly breakoutRelativeVolume: number;
  readonly flagPoleBars: number;
  readonly flagBars: number;
  readonly flagMinImpulsePct: number;
  readonly flagMaxRangePct: number;
  readonly flagMaxRetracePct: number;
  readonly rsiPeriod: number;
  readonly rsiOversold: number;
  readonly staleDailyMaxAgeMs: number;
  readonly staleQuoteMaxAgeMs: number;
  readonly includeEtfs: boolean;
};

export const DEFAULT_TRADER_SCANNER_RULES: TraderScannerRules = {
  minDailyBars: 30,
  breakoutLookback: 20,
  breakoutRelativeVolume: 1.5,
  flagPoleBars: 10,
  flagBars: 5,
  flagMinImpulsePct: 8,
  flagMaxRangePct: 6,
  flagMaxRetracePct: 50,
  rsiPeriod: 14,
  rsiOversold: 30,
  staleDailyMaxAgeMs: 4 * 24 * 60 * 60 * 1000,
  staleQuoteMaxAgeMs: 15_000,
  includeEtfs: false,
};
