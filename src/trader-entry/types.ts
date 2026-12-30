export type TraderEntryInterval = "1m" | "5m";
export type TraderEntrySetup = "orb" | "level";
export type TraderEntrySide = "buy";

/** Original Python contract statuses, preserved in trader/entry.json. */
export type TraderEntryContractStatus = "waiting" | "triggered" | "expired" | "no-data";

/** Explicit dashboard statuses required by Phase 37. */
export type TraderEntryDisplayStatus =
  | "NOT_OPEN_YET"
  | "RANGE_FORMING"
  | "WAITING"
  | "TRIGGERED"
  | "EXPIRED"
  | "NO_DATA"
  | "DATA_UNAVAILABLE"
  | "MARKET_CLOSED";

export type TraderEntryPhase =
  | "pre-open"
  | "forming"
  | "open"
  | "closed"
  | "after-cutoff"
  | "after-close"
  | "";

export type TraderEntryBar = {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number | null;
};

export type TraderEntryChart = {
  readonly symbol: string;
  readonly bars: readonly TraderEntryBar[];
  readonly prevClose: number | null;
  readonly dataTime: number | null;
  readonly source: string;
  readonly feed: string;
  readonly unofficial: boolean;
  readonly granularity: TraderEntryInterval | null;
};

export type TraderEntryConfig = {
  readonly noEntriesBefore: string;
  readonly noEntriesAfter: string;
};

export type TraderEntryOpeningRange = {
  readonly high: number;
  readonly low: number;
  readonly minutes: number;
  readonly bars: number;
  readonly of: number;
  readonly complete: boolean;
  readonly avgVolume: number | null;
};

export type TraderEntryTrigger = {
  readonly time: string;
  readonly closeTime: string;
  readonly barStart: string;
  readonly barIndex: number;
  readonly price: number;
  readonly close: number;
  readonly volume: number | null;
  readonly volumeX: number | null;
  readonly pctOver: number;
  readonly late: boolean;
};

export type TraderEntryLast = {
  readonly barStart: string;
  readonly close: number;
  readonly vsLevelPct: number;
  readonly dollarDistance: number;
};

export type TraderEntryForming = {
  readonly barStart: string;
  readonly closes: string;
  readonly price: number;
};

export type TraderEntryOptions = {
  readonly setup: TraderEntrySetup;
  readonly orMinutes: number;
  readonly interval: TraderEntryInterval;
  readonly level: number | null;
  readonly minVolumeX: number | null;
  readonly cfg: TraderEntryConfig;
};

export type TraderEntryResult = {
  readonly symbol: string;
  readonly setup: TraderEntrySetup;
  readonly side: TraderEntrySide;
  readonly date: string;
  readonly interval: TraderEntryInterval;
  readonly orMinutes: number;
  readonly now: string;
  readonly status: TraderEntryContractStatus;
  readonly displayStatus: TraderEntryDisplayStatus;
  readonly phase: TraderEntryPhase;
  readonly reason: string;
  readonly openingRange: TraderEntryOpeningRange | null;
  readonly level: number | null;
  readonly trigger: TraderEntryTrigger | null;
  readonly last: TraderEntryLast | null;
  readonly forming: TraderEntryForming | null;
  readonly minVolumeX: number | null;
  readonly prevClose: number | null;
  readonly calendarKnown: boolean;
  readonly dataTime: string | null;
  readonly barsClosed: number;
  readonly source: string;
  readonly feed: string;
  readonly unofficial: boolean;
  readonly lagNote: string | null;
  readonly dataNote: string | null;
  readonly minutesSince: number | null;
  readonly nextOpen: string | null;
  readonly opens: string | null;
  readonly closes: string | null;
  readonly earlyClose: string | null;
  readonly noEntriesBefore: string | null;
  readonly noEntriesAfter: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
};

export type TraderEntryDocument = {
  readonly created_by: "trader-entry";
  readonly symbol: string;
  readonly setup: TraderEntrySetup;
  readonly side: "buy";
  readonly date: string;
  readonly status: TraderEntryContractStatus;
  readonly time: string | null;
  readonly bar_start: string | null;
  readonly bar_index: number | null;
  readonly price: number | null;
  readonly level: number | null;
  readonly interval: TraderEntryInterval;
  readonly opening_range: { readonly high: number; readonly low: number; readonly minutes: number } | null;
  readonly source: string;
  readonly feed: string;
  readonly checked_at: string;
  readonly reason: string;
};

export const INTERVAL_SECONDS: Record<TraderEntryInterval, number> = {
  "1m": 60,
  "5m": 300,
};

export const DEFAULT_ENTRY_CONFIG: TraderEntryConfig = {
  noEntriesBefore: "09:45",
  noEntriesAfter: "15:30",
};

export const SETTLE_SECONDS = 60;
export const WATCH_GRACE_SECONDS = 2;
export const WATCH_POLL_SECONDS = 30;
