export const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
export const H1_DURATION_MS = 3_600_000;
export const H4_DURATION_MS = 14_400_000;
const COLLECTION_DELAY_MS = 120_000;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function mod(value, duration) {
  return ((value % duration) + duration) % duration;
}

/** The current candle on the grid established by a real stored open. */
export function candleSchedule(anchorMs, durationMs, nowMs) {
  if (!Number.isFinite(anchorMs) || !Number.isFinite(nowMs) || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  const phase = mod(anchorMs, durationMs);
  const into = mod(nowMs - phase, durationMs);
  const currentOpenMs = nowMs - into;
  const currentCloseMs = currentOpenMs + durationMs;
  return {
    currentOpenMs,
    currentCloseMs,
    nextOpenMs: currentCloseMs,
    closeInMs: currentCloseMs - nowMs,
    nextBeginsInMs: currentCloseMs - nowMs,
    completedOpenMs: currentOpenMs - durationMs,
    completedCloseMs: currentOpenMs,
  };
}

export function timeframeCollectionStatus(input) {
  const schedule = candleSchedule(input.anchorMs, input.durationMs, input.nowMs);
  if (schedule === null) {
    return { market: "TIME DATA UNAVAILABLE", collector: "TIME DATA UNAVAILABLE", schedule: null };
  }
  const market = "WAITING FOR CANDLE CLOSE";
  const disconnected = input.health === "DISCONNECTED"
    || input.health === "CONTINUITY_FAILURE"
    || input.collectorProcess === "stopped"
    || input.connection === "stopped";
  if (input.health === "DATA_UNAVAILABLE" || input.collectorProcess === "unknown") {
    return { market, collector: "TIME DATA UNAVAILABLE", schedule };
  }
  if (disconnected) {
    return { market, collector: "COLLECTOR DISCONNECTED", schedule };
  }
  if (!Number.isFinite(input.latestOpenMs)) {
    return { market, collector: "TIME DATA UNAVAILABLE", schedule };
  }
  if (input.latestOpenMs === schedule.completedOpenMs) {
    return { market, collector: "COLLECTOR RECEIVED CANDLE", schedule };
  }
  if (input.latestOpenMs < schedule.completedOpenMs) {
    const sinceClose = input.nowMs - schedule.completedCloseMs;
    if (input.health === "STALE_HEARTBEAT" || sinceClose > COLLECTION_DELAY_MS) {
      return { market, collector: "COLLECTION DELAYED", schedule };
    }
    return { market, collector: "WAITING FOR COLLECTOR", schedule };
  }
  return { market, collector: "WAITING FOR CANDLE CLOSE", schedule };
}

export function formatNptClock(nowMs) {
  if (!Number.isFinite(nowMs)) {
    return null;
  }
  const shifted = new Date(nowMs + NPT_OFFSET_MS);
  const hour24 = shifted.getUTCHours();
  const hour12 = hour24 % 12 || 12;
  return {
    time: `${pad(hour12)}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())} ${hour24 >= 12 ? "PM" : "AM"}`,
    date: `${WEEKDAYS[shifted.getUTCDay()]}, ${MONTHS[shifted.getUTCMonth()]} ${shifted.getUTCDate()}, ${shifted.getUTCFullYear()}`,
    zone: "NEPAL TIME (UTC+05:45)",
  };
}

export function formatNptStamp(timeMs) {
  if (!Number.isFinite(timeMs)) {
    return "TIME DATA UNAVAILABLE";
  }
  const shifted = new Date(timeMs + NPT_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())} NPT`;
}

export function formatCountdown(ms) {
  if (!Number.isFinite(ms)) {
    return "TIME DATA UNAVAILABLE";
  }
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatAgo(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    return "TIME DATA UNAVAILABLE";
  }
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ${seconds % 60}s ago`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m ago`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}
