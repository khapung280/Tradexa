import { candleSchedule, formatAgo, formatCountdown, formatNptClock, formatNptStamp, H1_DURATION_MS, H4_DURATION_MS, timeframeCollectionStatus } from "./marketClock.js";

const main = document.querySelector("#main");
const pages = {
  overview: renderOverview,
  market: renderMarket,
  decisions: renderDecisions,
  performance: renderPerformance,
  risk: renderRisk,
  settings: renderSettings,
  "demo-signal": renderDemoSignal,
  "oanda-readiness": renderOandaReadiness,
  stocks: renderStocks,
  "trader-scanner": renderTraderScanner,
  "trader-market-monitor": renderTraderMarketMonitor,
  "trader-entry": renderTraderEntry,
  "trader-exit": renderTraderExit,
  "trader-timemachine": renderTraderTimemachine,
  "trader-risk": renderTraderRisk,
  "trader-integration": renderTraderIntegration,
  "trader-papersim": renderTraderPaperSim,
  "trader-paperbroker": renderTraderPaperBroker,
  "trader-papervalidation": renderTraderPaperValidation,
  "trader-paperreadiness": renderTraderPaperReadiness,
  "trader-paperbudget": renderTraderPaperBudget,
};

let overviewTimer = null;
let clockTimer = null;
let overviewAbort = null;
let overviewCache = null;
let monitorTimer = null;
let monitorClockTimer = null;
let monitorSelectedSymbol = "AAPL";
let monitorChartInterval = "5m";
let monitorSelectedCandidate = null;
let monitorLastData = null;
let monitorLastChart = null;
let monitorLastUiRefresh = null;
let monitorPaintSeq = 0;
let currentPage = "overview";

document.querySelectorAll("nav button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("nav button").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    show(button.dataset.page);
  });
});

show("overview");

async function show(page) {
  currentPage = page;
  stopOverviewPoll();
  main.innerHTML = "<p class='muted'>Loading recorded data…</p>";
  try {
    await pages[page]();
  } catch (error) {
    main.innerHTML = `<p class="error">${escapeText(error.message)}</p>`;
  }
}

function stopOverviewPoll() {
  if (window.tradexaEntryTimer) {
    clearInterval(window.tradexaEntryTimer);
    window.tradexaEntryTimer = null;
  }
  if (overviewTimer !== null) {
    clearInterval(overviewTimer);
    overviewTimer = null;
  }
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  if (overviewAbort !== null) {
    overviewAbort.abort();
    overviewAbort = null;
  }
  if (monitorTimer !== null) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  if (monitorClockTimer !== null) {
    clearInterval(monitorClockTimer);
    monitorClockTimer = null;
  }
}

async function renderOverview() {
  await loadOverview(false);
  paintClock();
  if (clockTimer === null) {
    clockTimer = setInterval(paintClock, 1000);
  }
  overviewTimer = setInterval(() => {
    if (currentPage === "overview") loadOverview(true);
  }, 5000);
}

async function loadOverview(silent) {
  if (overviewAbort !== null) overviewAbort.abort();
  const controller = new AbortController();
  overviewAbort = controller;
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("/api/operations", { signal: controller.signal, cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Operations request failed");
    overviewCache = body;
    if (currentPage === "overview") paintOverview(body, false);
  } catch (error) {
    if (controller.signal.aborted && overviewAbort !== controller) return;
    if (currentPage !== "overview") return;
    if (overviewCache !== null) paintOverview(overviewCache, true);
    else main.innerHTML = `<p class="error">${escapeText(error.name === "AbortError" ? "The operations request timed out. No data was invented." : error.message)}</p>`;
  } finally {
    clearTimeout(timeout);
  }
  if (!silent && currentPage === "overview" && overviewCache === null) {
    return;
  }
}

function signalPresentation(signal) {
  const state = signal?.state || "SIGNAL_UNAVAILABLE";
  if (state === "BUY_CANDIDATE" && signal.candidate?.direction === "BUY") {
    return { label: "GENUINE_BUY_SIGNAL", note: "The backend confirmed a BUY candidate. This is not an order." };
  }
  if (state === "SELL_CANDIDATE" && signal.candidate?.direction === "SELL") {
    return { label: "GENUINE_SELL_SIGNAL", note: "The backend confirmed a SELL candidate. This is not an order." };
  }
  if (state === "INSUFFICIENT_DATA") return { label: "INSUFFICIENT_HISTORY", note: signal.detail };
  if (state === "COLLECTING_WARMUP" || state === "NO_VALID_SIGNAL") return { label: state, note: signal.detail };
  return { label: state, note: signal?.detail || "The backend did not confirm a genuine signal." };
}

function freshnessLabel(stale, heartbeat) {
  if (stale) return "STALE";
  if (heartbeat === "current") return "CURRENT";
  if (heartbeat === "unavailable" || heartbeat === null || heartbeat === undefined) return "UNAVAILABLE";
  return "RECENT";
}

function paintOverview(data, stale) {
  const safety = data.safety;
  const signal = signalPresentation(data.signal);
  const fresh = freshnessLabel(stale, data.system.heartbeat);
  main.innerHTML = `<div id="overview-root" class="ops">
    <div class="section-head">
      <div>
        <p class="eyebrow">Executive summary</p>
        <h2>System overview</h2>
        <p class="muted">Nepal time is the browser clock. API sync ${escapeText(npt(data.strategies.evaluatedAtMs))}. Candle acceptance is separate.</p>
      </div>
      <p class="badge ${stale ? "tone-warn" : "tone-info"}">${fresh}</p>
    </div>
    <div class="ops-toolbar">
      <p>${stale ? "Showing the last successful read. The latest refresh failed." : "Read-only operational view. Orders stay off."}</p>
      <button id="overview-refresh" type="button">Refresh</button>
    </div>
    <section>
      <div class="grid">
        ${card("Overall status", data.system.collectionHealth ?? "UNAVAILABLE")}
        ${card("Mode", safety.mode)}
        ${card("Collector", data.system.collectorProcess)}
        ${card("DEMO broker", data.system.demoConnection)}
        ${card("Dashboard API", data.system.dashboardApi)}
        ${card("Last accepted candle", data.system.lastCandleAcceptedAt ? npt(data.system.lastCandleAcceptedAt) : "UNAVAILABLE", "Acceptance time, not the browser refresh.")}
      </div>
    </section>
    <section>
      <h2>Signal readiness</h2>
      <p class="state ${toneClass(signal.label)}">${escapeText(signal.label)}</p>
      <p>Backend state ${escapeText(data.signal.state)}. ${escapeText(signal.note)}</p>
      <p class="muted">Consensus ${escapeText(shown(data.signal.consensus))}. Warm-up eligible ${String(data.signal.warmupEligible)}. A partial indicator condition is not a genuine signal.</p>
    </section>
    <section id="market-clock">
      <h2>Market clock & candle schedule</h2>
      <div class="clock-layout">
        <article class="card clock-face">
          <p id="clock-time" class="clock-time">TIME DATA UNAVAILABLE</p>
          <p id="clock-date" class="clock-date">TIME DATA UNAVAILABLE</p>
          <p class="muted">NEPAL TIME (UTC+05:45)</p>
        </article>
        <div id="clock-panels" class="pair"></div>
      </div>
    </section>
    ${collectorControlSection(data)}
    <section>
      <h2>System status</h2>
      <div class="grid">${systemCards(data.system)}</div>
    </section>
    <section>
      <h2>DEMO candle collection</h2>
      <p class="muted">Total stored candles are every valid record in the DEMO store. Only the active epoch counts toward the 200-bar warmup. Historical CSV is not included. File status: ${escapeText(data.collection.storeStatus)}. Continuity: ${escapeText(data.collection.continuityStatus)}. Collection health: ${escapeText(data.system.collectionHealth)}.</p>
      <p class="muted">H1 ${escapeText(continuityText(data.collection.continuity?.h1))}</p>
      <p class="muted">H4 ${escapeText(continuityText(data.collection.continuity?.h4))}</p>
      <p class="muted">${escapeText(rejectionLogText(data.collection.rejectionLog))}</p>
      <div class="pair">${collectionCard("H1", data.collection.h1)}${collectionCard("H4", data.collection.h4)}</div>
      <h3>Accepted candle activity</h3>
      <p class="muted">A line appears only after the candle is stored. The same candle keeps one identity, so a repeated poll does not add it again. Times are Nepal Time.</p>
      <div id="candle-activity">${activityList((data.collection.activity ?? []).filter((item) => item.status === "accepted"))}</div>
      <h3>System activity</h3>
      <p class="muted">Recorded collector, connection, and supervisor events. Missing history is not invented.</p>
      ${eventTable(data.events ?? [], "all")}
      <h3>Rejected callbacks</h3>
      <p class="muted">Rejected callbacks stay separate from accepted candles. A missing log is unavailable, not zero.</p>
      <div id="rejected-activity">${rejectionList(data.collection)}</div>
    </section>
    <section>
      <h2>Market</h2>
      <div class="grid">${marketCards(data.market)}</div>
    </section>
    <section>
      <h2>Strategy readiness</h2>
      <p class="muted">Verdict ${escapeText(shown(data.strategies.verdict))}. H1 ${escapeText(shown(data.strategies.hourlyStatus))}. H4 ${escapeText(shown(data.strategies.fourHourStatus))}. Evaluated ${npt(data.strategies.evaluatedAtMs)}.</p>
      ${strategyTable(data.strategies.rows)}
    </section>
    <section>
      <h2>Signal</h2>
      <p class="state ${toneClass(data.signal.state)}">${escapeText(data.signal.state)}</p>
      <p>${escapeText(data.signal.detail)}. Consensus ${escapeText(shown(data.signal.consensus))}. Warm-up eligible ${String(data.signal.warmupEligible)}. Candidate ${data.signal.candidate === null ? "none" : escapeText(data.signal.candidate.direction)}.</p>
      <p class="muted">H1 readiness ${escapeText(shown(data.signal.h1Readiness))}. H4 readiness ${escapeText(shown(data.signal.h4Readiness))}.</p>
    </section>
    <section>
      <h2>Risk and execution safety</h2>
      <div class="grid">
        ${card("Mode", safety.mode)}
        ${card("Orders", "off")}
        ${card("Order authorized", String(safety.orderAuthorized))}
        ${card("Execution available", String(safety.executionAvailable))}
        ${card("Manual DEMO execution", String(safety.manualDemoExecutionEnabled))}
        ${card("LIVE trading", String(safety.liveTradingEnabled))}
        ${card("Emergency halt", safety.emergencyHalt)}
        ${card("Risk limits", `${safety.maxRiskPercent}% / ${safety.maxLots} lots / ${safety.maxDailyLoss} daily loss cap`)}
        ${card("Lifecycle", safety.orderLifecycle)}
      </div>
      <p class="muted">No order can be submitted from this page. ${escapeText(safety.executionStatus)}.</p>
    </section>
    <section>
      <h2>Recent events</h2>
      <label>Category <select id="event-filter"><option value="all">All</option>${[...new Set(data.events.map((item) => item.category))].map((item) => `<option>${escapeText(item)}</option>`).join("")}</select></label>
      <div id="event-list">${eventTable(data.events, "all")}</div>
    </section>
  </div>`;
  document.querySelector("#overview-refresh").addEventListener("click", () => loadOverview(true));
  document.querySelector("#event-filter").addEventListener("change", (event) => {
    document.querySelector("#event-list").innerHTML = eventTable(data.events, event.target.value);
  });
  paintClock();
  const resume = document.querySelector("#resume-collector");
  if (resume instanceof HTMLButtonElement && !resume.disabled) {
    resume.addEventListener("click", () => requestCollectorResume(data));
  }
}

function collectorControlSection(data) {
  const control = data.collectorControl;
  if (!control) return "";
  const system = data.system ?? {};
  const collection = data.collection ?? {};
  const tokenReady = sessionStorage.getItem("tradexa.dashboardToken");
  const reason = control.disabledReason ?? (tokenReady ? null : "Enter the dashboard token in Settings before requesting a resume.");
  const request = control.request;
  return `<section id="collector-control">
    <h2>Collector control</h2>
    <p class="muted">Remote resume is possible only while this Windows laptop is powered on, Windows is running, Tailscale is connected, and the dashboard and scheduled supervisor are available. A phone cannot start the collector if the laptop is off.</p>
    <div class="grid">
      ${card("Collector", system.collectorProcess ?? "UNAVAILABLE")}
      ${card("Java adapter", system.brokerAdapterProcess ?? "UNAVAILABLE")}
      ${card("Supervisor", system.supervisorProcess ?? "UNAVAILABLE")}
      ${card("Recovery", control.state)}
      ${card("Last heartbeat", system.heartbeatAt ? npt(system.heartbeatAt) : "UNAVAILABLE")}
      ${card("Run", system.collectorRunId ?? system.lastRecordedRunId ?? "UNAVAILABLE")}
      ${card("H1 epoch", collection.h1?.epochId ?? "UNAVAILABLE")}
      ${card("H4 epoch", collection.h4?.epochId ?? "UNAVAILABLE")}
      ${card("Last accepted H1", collection.h1?.latestOpenUtc ? npt(collection.h1.latestOpenUtc) : "UNAVAILABLE")}
      ${card("Last accepted H4", collection.h4?.latestOpenUtc ? npt(collection.h4.latestOpenUtc) : "UNAVAILABLE")}
    </div>
    <p>Last recovery result: ${escapeText(request?.decision ?? "none")}.</p>
    <p>Pending request: ${request?.state === "pending" ? escapeText(request.requestedAt) : "none"}.</p>
    <p class="muted">${request ? `Request ${escapeText(request.requestId)} from ${escapeText(request.source)}. New run ${escapeText(request.resultRunId ?? "not verified")}. ${control.epochInterrupted ? "The stored continuity shows an interrupted epoch. Archived epochs stay archived." : "No new epoch is claimed."}` : "No resume request is stored."}</p>
    <button id="resume-collector" type="button"${reason ? " disabled" : ""}>Resume collector</button>
    <p id="resume-result" class="muted">${escapeText(reason ?? "Resume collector asks the scheduled supervisor to check the DEMO collector. It does not start the collector by itself and does not enable orders.")}</p>
  </section>`;
}

async function requestCollectorResume(data) {
  const control = data.collectorControl;
  const confirmed = window.confirm(`Collector status: ${control?.state ?? "UNAVAILABLE"}.\nA resume is being requested because the collector is stopped.\nResuming may begin a new active candle collection epoch if continuity was interrupted.\nThis action does not enable order execution.`);
  if (!confirmed) return;
  const result = document.querySelector("#resume-result");
  const token = sessionStorage.getItem("tradexa.dashboardToken");
  try {
    const response = await fetch("/api/mobile/collector/resume-request", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: "{}",
    });
    const body = await response.json();
    if (result) result.textContent = body.message ?? body.error ?? "The resume request was not accepted.";
  } catch (error) {
    if (result) result.textContent = error.message;
  }
}

function paintClock() {
  const time = document.querySelector("#clock-time");
  const date = document.querySelector("#clock-date");
  const panels = document.querySelector("#clock-panels");
  if (!time || !date || !panels || currentPage !== "overview") return;
  const nowMs = Date.now();
  const clock = formatNptClock(nowMs);
  time.textContent = clock ? clock.time : "TIME DATA UNAVAILABLE";
  date.textContent = clock ? clock.date : "TIME DATA UNAVAILABLE";
  const data = overviewCache;
  panels.innerHTML = clockPanel("H1", "1 hour", "clock-h1", data, H1_DURATION_MS, nowMs)
    + clockPanel("H4", "4 hours", "clock-h4", data, H4_DURATION_MS, nowMs);
}

function clockPanel(label, length, className, data, durationMs, nowMs) {
  const row = data?.collection?.[label.toLowerCase()];
  const anchorMs = Date.parse(row?.latestOpenUtc ?? "");
  const acceptedMs = Date.parse(row?.lastAcceptedAtUtc ?? "");
  const status = timeframeCollectionStatus({
    anchorMs,
    durationMs,
    nowMs,
    latestOpenMs: anchorMs,
    health: data?.system?.collectionHealth ?? "DATA_UNAVAILABLE",
    collectorProcess: data?.system?.collectorProcess ?? "unknown",
    connection: data?.system?.demoConnection ?? "unknown",
  });
  const schedule = status.schedule;
  const heartbeatMs = Date.parse(data?.system?.heartbeatAt ?? "");
  const heartbeat = Number.isFinite(heartbeatMs) ? `Heartbeat ${formatAgo(nowMs - heartbeatMs)}.` : "Heartbeat TIME DATA UNAVAILABLE.";
  return `<article class="card ${className}">
    <h3>${label}</h3>
    <p class="muted">${length} grid from the latest accepted open. Schedule only.</p>
    <p>${statusPill(status.market)} ${statusPill(status.collector)}</p>
    <p>Current open ${schedule ? formatNptStamp(schedule.currentOpenMs) : "TIME DATA UNAVAILABLE"}.</p>
    <p>Current close ${schedule ? formatNptStamp(schedule.currentCloseMs) : "TIME DATA UNAVAILABLE"}.</p>
    <p>Next open ${schedule ? formatNptStamp(schedule.nextOpenMs) : "TIME DATA UNAVAILABLE"}.</p>
    <p class="countdown">${schedule ? formatCountdown(schedule.closeInMs) : "TIME DATA UNAVAILABLE"}</p>
    <p class="muted">Until this candle closes. The next ${label} candle begins at that same time: ${schedule ? formatCountdown(schedule.nextBeginsInMs) : "TIME DATA UNAVAILABLE"}.</p>
    <p>Expected receipt of the next completed ${label} candle: ${schedule ? formatNptStamp(schedule.currentCloseMs) : "TIME DATA UNAVAILABLE"}. This is not a confirmed collection.</p>
    <p class="${row?.latestOpenUtc ? "tone-buy" : "muted"}">Latest accepted open ${row?.latestOpenUtc ? formatNptStamp(anchorMs) : "TIME DATA UNAVAILABLE"}. Accepted ${Number.isFinite(acceptedMs) ? formatAgo(nowMs - acceptedMs) : "TIME DATA UNAVAILABLE"}.</p>
    <p class="muted">${escapeText(heartbeat)} Previous close ${schedule ? formatNptStamp(schedule.completedCloseMs) : "TIME DATA UNAVAILABLE"} is a market event. It is collected only when the accepted open above matches that candle.</p>
  </article>`;
}

function statusPill(status) {
  const tone = status === "COLLECTOR RECEIVED CANDLE" ? "ok"
    : status === "COLLECTOR DISCONNECTED" ? "bad"
      : status === "TIME DATA UNAVAILABLE" ? "muted"
        : "wait";
  return `<span class="status-pill ${tone}">${escapeText(status)}</span>`;
}

function systemCards(system) {
  const task = system.supervisorTask;
  const taskText = task.registered ? `${task.state}${task.statusText ? ` (${task.statusText})` : ""}` : "not registered";
  return [
    card("DEMO connection", system.demoConnection, "Taken from the collector heartbeat only while that process is alive."),
    card("DEMO session", system.sessionState ?? "UNAVAILABLE", "Taken from the collector heartbeat. Unavailable is not a confirmed disconnect."),
    card("Collector process", system.collectorProcess, "Process sighting. Not inferred from the scheduled task."),
    card("Broker adapter", system.brokerAdapterProcess, "JForex adapter process sighting."),
    card("Active run", system.collectorRunId ?? "none", "Present only while the collector process is alive."),
    card("Last recorded run", system.lastRecordedRunId ?? "UNAVAILABLE"),
    card("Heartbeat", `${system.heartbeat}${system.heartbeatAt ? ` · ${npt(system.heartbeatAt)}` : ""}`),
    card("Heartbeat age", system.heartbeatAgeMs === null || system.heartbeatAgeMs === undefined ? "UNAVAILABLE" : `${Math.max(0, Math.round(system.heartbeatAgeMs / 1000))}s`),
    card("Collection health", system.collectionHealth ?? "UNAVAILABLE", "A visible Java process is not enough to call collection healthy."),
    card("Last candle accepted", system.lastCandleAcceptedAt ? npt(system.lastCandleAcceptedAt) : "UNAVAILABLE"),
    card("Supervisor task", taskText, "READY means the task is registered and waiting. It does not mean a supervisor process is running."),
    card("Supervisor process", system.supervisorProcess),
    card("Latest exit", system.latestExit ? `${system.latestExit.reason} · ${system.latestExit.runId}` : "UNAVAILABLE"),
    card("Dashboard API", system.dashboardApi),
  ].join("");
}

function collectionCard(label, row) {
  if (row.accepted === null || row.stored === null) {
    return `<article class="card"><h3>${label}</h3><p>UNAVAILABLE</p><p class="muted">The store could not be validated. Invalid rows were not counted.</p></article>`;
  }
  const width = Math.max(0, Math.min(100, row.progressPercent ?? 0));
  const remaining = Math.max(0, row.required - row.accepted);
  return `<article class="card"><h3>${label}</h3>
    <p class="metric">Active Epoch Progress: ${row.accepted} / ${row.required}</p>
    <p>Total Stored: ${row.stored}</p>
    <p>Archived: ${row.archived}</p>
    <p>Remaining: ${remaining}</p>
    <div class="bar" title="Active epoch warmup ${width}%"><span class="p${Math.round(width)}"></span></div>
    <p class="muted">Only the active epoch counts toward 200. Archived candles are not added.</p>
    <p class="muted">Epoch ${escapeText(row.epochId ?? "UNAVAILABLE")}. Continuity ${escapeText(row.continuity)}.</p>
    <p class="muted">Open ${row.latestOpenUtc ? npt(row.latestOpenUtc) : "UNAVAILABLE"}. Close ${row.latestCloseUtc ? npt(row.latestCloseUtc) : "UNAVAILABLE"}.</p>
    <p class="muted">Accepted ${row.lastAcceptedAtUtc ? npt(row.lastAcceptedAtUtc) : "UNAVAILABLE"}. Rejections ${row.rejectedCount === null ? "UNAVAILABLE" : row.rejectedCount}${row.latestRejection ? ` · ${escapeText(row.latestRejection)}` : ""}.</p>
  </article>`;
}

function continuityText(watch) {
  if (!watch || watch.latest === null || watch.latest === undefined) return "Continuity detail UNAVAILABLE";
  const latest = `Latest step ${watch.latest.reason}. Expected ${watch.latest.expectedNextOpenMs === null ? "none" : npt(watch.latest.expectedNextOpenMs)}. Actual ${npt(watch.latest.actualOpenMs)}.`;
  if (!watch.latestGap) return `${latest} No gap is stored between consecutive candles.`;
  const gap = watch.latestGap;
  return `${latest} Latest gap expected ${npt(gap.expectedNextOpenMs)}, actual ${npt(gap.actualOpenMs)}, ${Math.round((gap.gapMs ?? 0) / 60000)} min, previous epoch ${gap.previousEpochId ?? "UNAVAILABLE"}, new epoch ${gap.newEpochId ?? "UNAVAILABLE"}, reason ${gap.reason}.`;
}

function rejectionLogText(log) {
  if (!log || log.status === "missing") return "Rejection log UNAVAILABLE. Missing evidence is not zero rejections.";
  if (log.status === "corrupt") return `Rejection log UNAVAILABLE (${log.reason ?? "unreadable"}).`;
  const latest = log.latest;
  return `Rejection log available. Recorded events ${log.count}.${latest ? ` Latest ${latest.timeframe ?? "UNAVAILABLE"} ${latest.reason} at ${npt(latest.recordedAtUtc ?? latest.recordedAtMs)}.` : ""}`;
}

function rejectionList(collection) {
  const log = collection.rejectionLog;
  if (!log || log.status !== "ok") return `<p class="muted">${escapeText(rejectionLogText(log))}</p>`;
  const rows = (collection.activity ?? []).filter((item) => item.status === "rejected");
  if (rows.length === 0) return "<p class='muted'>The rejection log is present and contains no events.</p>";
  return activityList(rows);
}

function activityList(activity) {
  if (!Array.isArray(activity) || activity.length === 0) {
    return "<p class='muted'>No persisted candle activity is available.</p>";
  }
  const seen = new Set();
  const rows = [];
  for (const item of activity) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const when = item.acceptedAtMs === null ? "UNAVAILABLE" : npt(item.acceptedAtMs);
    const close = item.closeMs === null ? "UNAVAILABLE" : npt(item.closeMs);
    const total = item.status === "accepted" && item.timeframe && item.totalStoredAfter !== null
      ? `Total ${item.timeframe}: ${item.totalStoredAfter}`
      : "Not counted";
    const label = item.status === "accepted"
      ? `${item.timeframe} candle accepted`
      : `${item.timeframe ?? "Candle"} ${item.status}${item.reason ? ` (${item.reason})` : ""}`;
    rows.push([when, label, `Close ${close}`, total, item.epochId ?? "UNAVAILABLE", item.id]);
  }
  return table(rows, ["Accepted NPT", "Event", "Candle close", "Stored total", "Epoch", "Identity"]);
}

function marketCards(market) {
  const live = market.live;
  const liveText = live.classification === "LIVE_QUOTE"
    ? `Bid ${live.bid} ask ${live.ask} spread ${Number(live.spreadPips).toFixed(1)} pips. Source ${live.source}. ${npt(live.quotedAtMs)}.`
    : `UNAVAILABLE (${live.freshness}). No bid or ask is shown.`;
  const snap = market.recordedSnapshot;
  return [
    card("Symbol", market.symbol),
    card("Current quote", liveText, "Only a verified live quote is shown here."),
    card("Historical CSV", market.historical.note),
    card("Recorded DEMO snapshot", `STALE. Bid ${snap.bid} ask ${snap.ask} at ${npt(snap.observedAt)}. Freshness ${snap.freshness}. Not a live price and not usable for the current preflight.`),
  ].join("");
}

function strategyTable(rows) {
  return table(rows.map((row) => [row.timeframe, row.id, row.decision ?? "UNAVAILABLE", row.evaluationStatus, row.reason ?? ""]), ["Timeframe", "Strategy", "Decision", "Status", "Reason"]);
}

function eventTable(events, category) {
  const rows = events.filter((item) => category === "all" || item.category === category);
  if (rows.length === 0) return "<p class='muted'>No recorded events for this filter.</p>";
  return table(rows.map((item) => [item.at ? npt(item.at) : "UNAVAILABLE", item.category, item.timeframe ?? "", item.text]), ["NPT", "Category", "Timeframe", "Event"]);
}

function npt(value) {
  const ms = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return "UNAVAILABLE";
  const shifted = new Date(ms + (5 * 60 + 45) * 60 * 1000);
  return shifted.toISOString().slice(0, 16).replace("T", " ") + " NPT";
}

function shown(value) {
  return value === null || value === undefined || value === "" ? "UNAVAILABLE" : value;
}

function stockOriginLabel(origin) {
  if (origin === "real_broker_paper") return "REAL PAPER BROKER";
  if (origin === "real_market_data") return "REAL MARKET DATA";
  if (origin === "historical_research") return "HISTORICAL RESEARCH";
  if (origin === "fixture") return "FIXTURE / TEST";
  if (origin === "simulated_proposal") return "SIMULATED PROPOSAL";
  return "UNAVAILABLE";
}

function stockFlags(safety) {
  const flags = [safety.paperMode, safety.stockExecution, safety.orderSubmission, safety.dataFeed];
  if (safety.quoteStale) flags.push("QUOTE_STALE");
  if (safety.historicalValidation === "INSUFFICIENT_DATA") flags.push("INSUFFICIENT_DATA");
  return flags.map((flag) => `<span class="stock-flag${flag === "QUOTE_STALE" || flag === "INSUFFICIENT_DATA" || flag === "STOCK_EXECUTION_DISABLED" || flag === "NO_ORDER_SUBMISSION" ? " closed" : ""}">${escapeText(flag)}</span>`).join("");
}

async function renderStocks() {
  const [status, account, positions, orders, quote, scanner, signals, risk, approvals, timeMachine] = await Promise.all([
    getJson("/api/stocks/status"),
    getJson("/api/stocks/account"),
    getJson("/api/stocks/positions"),
    getJson("/api/stocks/orders"),
    getJson("/api/stocks/quote"),
    getJson("/api/stocks/scanner"),
    getJson("/api/stocks/signals"),
    getJson("/api/stocks/risk"),
    getJson("/api/stocks/approvals"),
    getJson("/api/stocks/timemachine"),
  ]);
  const quoteTitle = quote.quote.origin === "fixture" ? "Fixture TSLA quote (not live)" : quote.quote.origin === "real_market_data" ? "Real IEX TSLA quote" : "TSLA quote";
  const pending = (approvals.approvals ?? []).filter((item) => item.state === "pending");
  main.innerHTML = `
    <section class="card stocks">
      <p class="eyebrow">TSLA paper monitoring</p>
      <h2>Stocks</h2>
      <p>${stockFlags(status.safety)}</p>
      <p class="muted">Monitoring and human-approval visibility only. No trade is executing. Phase 8 cannot submit orders.</p>
      <button id="stocks-refresh" type="button">Refresh stock snapshot</button>
    </section>
    <section class="grid">
      <article class="card"><h2>Broker</h2><p>${escapeText(shown(status.brokerStatus))}</p><p class="muted">${escapeText(stockOriginLabel(account.origin))}</p></article>
      <article class="card"><h2>Session</h2><p>${escapeText(shown(status.session?.state))}</p><p class="muted">${escapeText(shown(status.session?.note))}</p></article>
      <article class="card"><h2>Execution</h2><p>${escapeText(shown(status.execution?.status))}</p><p class="muted">${escapeText(shown(status.execution?.note))}</p></article>
    </section>
    <section class="card">
      <h2>Alpaca Paper account</h2>
      <p class="muted">${escapeText(stockOriginLabel(account.origin))}. ${escapeText(shown(account.detail))}</p>
      <p>Status ${escapeText(shown(account.account?.status ?? account.status))}. Equity ${escapeText(shown(account.account?.equity))}. Cash ${escapeText(shown(account.account?.cash))}. Buying power ${escapeText(shown(account.account?.buyingPower))}.</p>
    </section>
    <section class="card">
      <h2>Positions</h2>
      ${table((positions.positions ?? []).map((item) => [item.symbol, item.shares, item.marketValue, item.unrealizedPnl ?? "n/a"]), ["Symbol", "Shares", "Value", "Unrealized P/L"])}
    </section>
    <section class="card">
      <h2>Open paper orders</h2>
      ${table((orders.orders ?? []).map((item) => [item.symbol, item.side, item.status, item.qty ?? "n/a", item.limitPrice ?? "n/a"]), ["Symbol", "Side", "Status", "Qty", "Limit"])}
    </section>
    <section class="card">
      <h2>${escapeText(quoteTitle)}</h2>
      <p class="muted">${escapeText(stockOriginLabel(quote.quote.origin))}. Feed ${escapeText(shown(quote.quote.feed))}. Freshness ${escapeText(shown(quote.quote.freshness))}.</p>
      <p>Last ${escapeText(shown(quote.quote.lastTradePrice))}. Bid ${escapeText(shown(quote.quote.bid))}. Ask ${escapeText(shown(quote.quote.ask))}. Timestamp ${escapeText(shown(quote.quote.timestampUtc))}.</p>
      <p class="muted">${escapeText(shown(quote.quote.detail))}</p>
    </section>
    <section class="card">
      <h2>Scanner setups</h2>
      <p class="muted">${escapeText(stockOriginLabel(scanner.origin))}. A scanner match is not a trade.</p>
      ${table((scanner.scanner ?? []).map((item) => [item.setupType, item.lifecycle, item.candleTimestampUtc, stockOriginLabel(item.origin)]), ["Setup", "Lifecycle", "Candle", "Origin"])}
    </section>
    <section class="card">
      <h2>Confirmed triggers and plans</h2>
      <p class="muted">A confirmed trigger is not an order. Size proposals are simulated.</p>
      ${table((signals.signals ?? []).map((item) => [item.setupType, item.status, item.triggerPrice ?? "n/a", stockOriginLabel(item.origin)]), ["Setup", "Status", "Trigger", "Origin"])}
      ${table((signals.plans ?? []).map((item) => [item.planId, item.status, item.entryPrice ?? "n/a", item.stopLoss ?? "n/a", item.takeProfit ?? "n/a"]), ["Plan", "Status", "Entry", "Stop", "Target"])}
      ${table((signals.sizes ?? []).map((item) => [item.proposalId, item.status, item.proposedShares ?? "n/a", stockOriginLabel(item.origin)]), ["Proposal", "Status", "Shares", "Origin"])}
    </section>
    <section class="card">
      <h2>Time Machine</h2>
      <p>${escapeText(shown(timeMachine.timeMachine?.status))}</p>
      <p class="muted">${escapeText(shown(timeMachine.timeMachine?.detail))}</p>
    </section>
    <section class="card">
      <h2>Risk decisions</h2>
      ${table((risk.risk ?? []).map((item) => [item.decisionId, item.status, (item.reasonCodes ?? []).join(", ") || "none"]), ["Decision", "Status", "Reasons"])}
    </section>
    <section class="card">
      <h2>Pending human approvals</h2>
      <p class="muted">Pending approval is not an approved order. Orders cannot be submitted from this page.</p>
      ${table((approvals.approvals ?? []).map((item) => [item.symbol, item.side, item.quantity, item.limitPrice, item.stopLoss, item.takeProfit, item.estimatedMaximumLoss, item.riskDecisionId, item.proposalCreatedAtUtc, item.expiresAtUtc, item.state]), ["Symbol", "Side", "Qty", "Entry", "Stop", "Target", "Max loss", "Risk", "Proposed", "Expires", "Status"])}
      <p class="muted">Pending count: ${pending.length}</p>
    </section>
  `;
  document.querySelector("#stocks-refresh")?.addEventListener("click", () => { show("stocks"); });
}

async function renderMarket() {
  const preferred = localStorage.getItem("tradexa.timeframe") || "H1";
  main.innerHTML = `
    <section class="card">
      <p class="eyebrow">EURUSD</p>
      <h2>Market intelligence</h2>
      <label>Timeframe <select id="timeframe">${["M5", "M15", "M30", "H1", "H4", "D1"].map((item) => `<option ${item === preferred ? "selected" : ""}>${item}</option>`).join("")}</select></label>
      <p id="market-note" class="muted"></p>
      <div id="market-live" class="grid"></div>
    </section>
    <canvas id="chart" width="1100" height="360"></canvas>
    <p id="chart-readout" class="muted">Move across the chart to read a stored bar.</p>
    <section id="market-detail"></section>`;
  document.querySelector("#timeframe").addEventListener("change", loadMarket);
  await loadMarket();
}

async function loadMarket() {
  const timeframe = document.querySelector("#timeframe").value;
  localStorage.setItem("tradexa.timeframe", timeframe);
  const [candles, analysis, higher] = await Promise.all([
    getJson(`/api/candles?timeframe=${timeframe}&limit=120`),
    getJson(`/api/analysis?timeframe=${timeframe}`),
    getJson("/api/analysis?timeframe=H4"),
  ]);
  const last = candles.available ? candles.candles.at(-1) : null;
  const operations = await getJson("/api/operations").catch(() => null);
  const live = document.querySelector("#market-live");
  if (live && operations) {
    const quote = operations.market.live;
    live.innerHTML = [
      card("Instrument", operations.market.symbol),
      card("Bid / ask", quote.classification === "LIVE_QUOTE" ? `${quote.bid} / ${quote.ask}` : `UNAVAILABLE (${quote.freshness})`),
      card("H1 active epoch", `${shown(operations.collection.h1.accepted)} / ${operations.collection.h1.required}`),
      card("H4 active epoch", `${shown(operations.collection.h4.accepted)} / ${operations.collection.h4.required}`),
      card("H1 accepted", operations.collection.h1.lastAcceptedAtUtc ? npt(operations.collection.h1.lastAcceptedAtUtc) : "UNAVAILABLE"),
      card("H4 accepted", operations.collection.h4.lastAcceptedAtUtc ? npt(operations.collection.h4.lastAcceptedAtUtc) : "UNAVAILABLE"),
      card("Source", operations.market.historical.source),
    ].join("");
  }
  document.querySelector("#market-note").textContent = last
    ? `Historical CSV. Not DEMO callback data. ${candles.dataMode}. ${candles.source} Last bar open ${stamp(last.timeMs)}. OHLC ${last.open} / ${last.high} / ${last.low} / ${last.close}.`
    : `Historical CSV. Not DEMO callback data. ${candles.reason ?? "No closed candles were available. None were synthesized."}`;
  drawCandles(candles.candles ?? []);
  const detail = document.querySelector("#market-detail");
  if (!analysis.available) {
    detail.innerHTML = `<p class="error">${escapeText(analysis.reason)}</p>`;
    return;
  }
  const indicators = analysis.indicators ?? {};
  detail.innerHTML = `<section class="grid">
    ${card(`${timeframe} trend`, `${analysis.trend}. Close ${analysis.close}. Mode ${analysis.dataMode}.`)}
    ${card("Indicators", `EMA 20/50/200 ${num(indicators.ema20, 5)} / ${num(indicators.ema50, 5)} / ${num(indicators.ema200, 5)}. RSI ${num(indicators.rsi14, 2)}. MACD ${num(indicators.macd, 5)}. ATR ${num(indicators.atr14, 5)}.`)}
    ${card("Zones", `Support ${zones(analysis.support)}. Resistance ${zones(analysis.resistance)}.`)}
    ${card("H4 trend", higher.available ? `${higher.trend}. Historical, not a live alignment signal.` : higher.reason)}
  </section>`;
}

function drawCandles(bars) {
  const canvas = document.querySelector("#chart");
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#1b2936";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (bars.length === 0) return;
  const highs = bars.map((bar) => bar.high);
  const lows = bars.map((bar) => bar.low);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const span = max - min || 1;
  const width = canvas.width / bars.length;
  const y = (value) => 16 + ((max - value) / span) * (canvas.height - 32);
  context.strokeStyle = "#334155";
  context.lineWidth = 1;
  for (let line = 0; line < 4; line += 1) {
    const gridY = y(max - (span * line) / 3);
    context.beginPath();
    context.moveTo(0, gridY);
    context.lineTo(canvas.width, gridY);
    context.stroke();
  }
  context.fillStyle = "#94a3b8";
  context.font = "12px Segoe UI, sans-serif";
  context.fillText(max.toFixed(5), 8, 14);
  context.fillText(min.toFixed(5), 8, canvas.height - 6);
  bars.forEach((bar, index) => {
    const x = index * width + width / 2;
    context.strokeStyle = bar.close >= bar.open ? "#22c55e" : "#ef4444";
    context.fillStyle = context.strokeStyle;
    context.beginPath();
    context.moveTo(x, y(bar.high));
    context.lineTo(x, y(bar.low));
    context.stroke();
    const top = y(Math.max(bar.open, bar.close));
    const height = Math.max(1, y(Math.min(bar.open, bar.close)) - top);
    context.fillRect(x - Math.max(1, width * 0.3), top, Math.max(2, width * 0.6), height);
  });
  drawLine(context, bars, "ema20", "#38bdf8", max, span);
  drawLine(context, bars, "ema50", "#94a3b8", max, span);
  canvas.onmousemove = (event) => {
    const readout = document.querySelector("#chart-readout");
    if (!readout) return;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const index = Math.min(bars.length - 1, Math.max(0, Math.floor(((event.clientX - rect.left) * scale) / width)));
    const bar = bars[index];
    readout.textContent = bar
      ? `Bar ${index + 1} of ${bars.length}. Open ${bar.open}. High ${bar.high}. Low ${bar.low}. Close ${bar.close}.`
      : "Move across the chart to read a stored bar.";
  };
}

function drawLine(context, bars, key, color, max, span) {
  context.strokeStyle = color;
  context.beginPath();
  let started = false;
  const width = context.canvas.width / bars.length;
  bars.forEach((bar, index) => {
    if (bar[key] === null) return;
    const x = index * width + width / 2;
    const y = 16 + ((max - bar[key]) / span) * (context.canvas.height - 32);
    if (!started) {
      context.moveTo(x, y);
      started = true;
    } else {
      context.lineTo(x, y);
    }
  });
  context.stroke();
}

async function renderDecisions() {
  const operations = await getJson("/api/operations");
  const rows = operations.strategies.rows ?? [];
  const byStrategy = new Map();
  for (const row of rows) {
    const current = byStrategy.get(row.id) ?? { id: row.id, h1: "UNAVAILABLE", h4: "UNAVAILABLE", status: row.evaluationStatus };
    current[row.timeframe === "H4" ? "h4" : "h1"] = row.decision ?? "UNAVAILABLE";
    if (row.evaluationStatus !== "evaluated") current.status = row.evaluationStatus;
    byStrategy.set(row.id, current);
  }
  const matrix = [...byStrategy.values()].map((row) => [row.id, row.h1, row.h4, row.status]);
  const signal = signalPresentation(operations.signal);
  let stored = "";
  try {
    const data = await getJson("/api/decisions", true);
    stored = data.decisions.length === 0
      ? "<p class='muted'>No stored assessment decisions. A missing assessment is not a trade.</p>"
      : data.decisions.map((item) => `<article class="card">
    <h2>${escapeText(item.tradingLabel)}</h2>
    <p>${escapeText(stamp(item.createdAtMs))} · ${escapeText(item.symbol)} · trading ${escapeText(item.tradingClassification)} · research ${escapeText(item.researchClassification)} · ${item.actionable ? "actionable" : "not actionable"}</p>
    <p>${escapeText(item.researchLabel)}</p>
    <p>${escapeText(item.researchReason)}</p>
    <p>WAIT reasons: ${escapeText((item.waitReasons ?? []).join(" "))}</p>
    <p>Bullish evidence: ${escapeText((item.bullish ?? []).join(", ") || "none")}</p>
    <p>Bearish evidence: ${escapeText((item.bearish ?? []).join(", ") || "none")}</p>
    <p>Warnings: ${escapeText((item.warnings ?? []).join(", ") || "none")}</p>
    <p>AI ${escapeText(item.ai)}. ${escapeText(item.aiDetail ?? "")}</p>
    <p>Risk ${escapeText(item.risk)}. ${escapeText(item.riskDetail ?? "")}</p>
    <p>${escapeText(item.levels)}</p>
  </article>`).join("");
  } catch (error) {
    const saved = Boolean(sessionStorage.getItem("tradexa.dashboardToken")?.trim());
    const text = saved
      ? "The token saved in this browser tab was rejected. Paste the full dashboard token in Settings, click outside the field, then open Decisions again. No order was sent."
      : error.message;
    stored = `<p class="error">${escapeText(text)}</p>`;
  }
  main.innerHTML = `<section class="ops">
    <div class="section-head"><div><p class="eyebrow">Strategy transparency</p><h2>Ten-decision consensus</h2></div><p class="badge">${escapeText(signal.label)}</p></div>
    <p class="muted">H1 ${escapeText(shown(operations.strategies.hourlyStatus))}. H4 ${escapeText(shown(operations.strategies.fourHourStatus))}. Verdict ${escapeText(shown(operations.strategies.verdict))}. Evaluated ${escapeText(npt(operations.strategies.evaluatedAtMs))}.</p>
    <p>These rows are the backend strategy decisions. The page does not calculate a new signal.</p>
    ${table(matrix, ["Strategy", "H1 decision", "H4 decision", "Status"])}
    <h3>Stored assessments</h3>
    ${stored}
  </section>`;
}

async function renderPerformance() {
  const data = await getJson("/api/performance");
  const empty = data.rows.length === 0
    ? "<section class='card'><h2>INSUFFICIENT PERFORMANCE DATA</h2><p>No verified performance rows were returned. Planned signals are not executed trades.</p></section>"
    : "";
  main.innerHTML = `<section class="card"><p class="eyebrow">Analytics</p><h2>Historical simulations</h2><p>${escapeText(data.disclaimer)}</p><p class="muted">${data.rows.length} catalog rows. Window end is exclusive. These rows are not broker results and are not live DEMO executions.</p></section>${empty}` + table(
    data.rows.map((row) => [
      row.strategyId,
      row.timeframe,
      row.sample,
      utcDay(row.startMs),
      utcDay(row.endMs),
      String(row.trades),
      money(row.netProfit),
      row.profitFactorBeforeCosts === null ? "n/a" : row.profitFactorBeforeCosts.toFixed(3),
      row.profitFactorAfterCosts === null ? "n/a" : row.profitFactorAfterCosts.toFixed(3),
      money(row.maxDrawdown),
      money(row.executionCosts),
      `${row.assumptions.sizing}; spread ${row.assumptions.spreadPips}; slip ${row.assumptions.slippagePips}`,
    ]),
    ["Strategy", "Timeframe", "Sample", "Start", "End exclusive", "Trades", "Net", "PF before costs", "PF after costs", "Drawdown", "Costs", "Assumptions"],
  );
}

async function renderRisk() {
  const data = await getJson("/api/risk");
  main.innerHTML = `<section class="ops"><div class="section-head"><div><p class="eyebrow">Risk</p><h2>Configured limits</h2></div></div>
    <div class="grid">
      ${card("Maximum risk", `${shown(data.maxRiskPercent)}%`, "Configured limit. Not a new calculation.")}
      ${card("Maximum lots", shown(data.maxLots))}
      ${card("Daily loss limit", shown(data.maxDailyLoss), "User-reported limit, not broker P/L.")}
      ${card("Broker P/L", shown(data.brokerPnl))}
      ${card("Account equity", shown(data.accountEquity))}
    </div>
    <section class="card"><h2>Risk source</h2>
    <p>${escapeText(data.killSwitch)}</p>
    <p>${escapeText(data.source)}</p>
    <p class="muted">There is no account balance on this page. Margin measurements stay unavailable unless the payload returns them.</p>
    <label>Chat id <input id="risk-chat" inputmode="numeric" autocomplete="off"></label>
    <button id="risk-load" type="button">Load user-reported status</button>
    <p id="risk-chat-result" class="muted"></p>
  </section></section>`;
  document.querySelector("#risk-load").addEventListener("click", async () => {
    const chatId = document.querySelector("#risk-chat").value.trim();
    const target = document.querySelector("#risk-chat-result");
    try {
      const status = await getJson(`/api/risk?chatId=${encodeURIComponent(chatId)}`, true);
      const chat = status.chat;
      target.textContent = chat
        ? `User-reported loss ${chat.totalLoss}. Kill switch ${chat.killed ? "ON" : "OFF"}. This is not broker P/L.`
        : "No user-reported status was returned.";
    } catch (error) {
      target.textContent = error.message;
    }
  });
}

async function renderOandaReadiness() {
  const data = await getJson("/api/oanda-readiness");
  const blockers = (data.blockers || []).map((item) => `${item.section}: ${item.code}`).join(", ");
  const components = data.components || {};
  const shown = (value, missing = "unavailable") => value === null || value === undefined || value === "" ? missing : String(value);
  const tradeReady = data.tradeReady === true && data.overallReadiness === "PASS";
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Practice</p>
    <h2>OANDA readiness</h2>
    <p class="state">${escapeText(data.overallReadiness || "BLOCKED")}</p>
    <p>Trade ready ${String(tradeReady)}. Diagnostic status ${escapeText(data.status)}. Generated ${escapeText(data.generatedAtUtc)}. This report cannot submit an order.</p>
    <p>Environment ${escapeText(shown(data.environment && data.environment.selected, "not verified"))}. Market data enabled ${String(Boolean(data.environment && data.environment.marketDataEnabled))}. Environment gate ${escapeText(shown(data.environment && data.environment.status))}.</p>
    <p>Account health ${escapeText(data.account.status)}. Currency ${escapeText(shown(data.account.currency, "missing"))}. NAV ${escapeText(shown(data.account.nav, "missing"))}. Open trades ${escapeText(shown(data.account.openTradeCount, "missing"))}. Observation ${escapeText(data.account.observation)}.</p>
    <p>Instrument ${escapeText(shown(data.instrument && data.instrument.name, "missing"))}. Status ${escapeText(data.market.instrumentStatus)}. Precision ${escapeText(shown(data.instrument && data.instrument.displayPrecision, "missing"))}. Pip location ${escapeText(shown(data.instrument && data.instrument.pipLocation, "missing"))}. Tradeable ${data.market.tradeable === null || data.market.tradeable === undefined ? "missing" : String(data.market.tradeable)}.</p>
    <p>Bid ${escapeText(shown(data.market.bid, "missing"))}. Ask ${escapeText(shown(data.market.ask, "missing"))}. Spread ${escapeText(shown(data.market.spread, "missing"))} (${escapeText(shown(data.market.spreadPips, "missing"))} pips). Quote time ${escapeText(shown(data.market.quoteObservedAtUtc, "missing"))}. Quote age ${escapeText(shown(data.market.quoteAgeMs, "missing"))} ms. Freshness ${escapeText(shown(data.market.quoteQuality, "unavailable"))}.</p>
    <p>Latest completed H1 ${escapeText(shown(data.market.h1LatestCandleUtc, "missing"))}. Latest completed H4 ${escapeText(shown(data.market.h4LatestCandleUtc, "missing"))}.</p>
    <p>Signal ${escapeText(data.strategy.finalStatus)}. Classifier ${escapeText(data.strategy.classifierVerdict === null ? "none" : data.strategy.classifierVerdict)}. Rejection ${escapeText(data.strategy.classifierReason)}. Evidence ${escapeText(data.strategy.evidenceStatus)}. Disagreement ${String(data.strategy.disagreement)}. Counts ${data.strategy.buyCount} BUY, ${data.strategy.sellCount} SELL, ${data.strategy.noSignalCount} NO_SIGNAL.</p>
    <p>Market-data ${escapeText(shown(components.marketData, "NOT VERIFIED"))}. Signal eligibility ${escapeText(shown(components.signalEligibility, "BLOCKED"))}. Risk ${escapeText(shown(components.risk, "NOT VERIFIED"))}. Provider/cutover ${escapeText(shown(components.providerCutover, "BLOCKED"))}. Emergency halt ${escapeText(shown(components.emergencyHalt, "BLOCKED"))}. Execution ${escapeText(shown(components.execution, "BLOCKED"))}.</p>
    <p>Risk ${escapeText(data.risk.status)}. Daily loss ${escapeText(data.risk.dailyLossStatus)}. Conversion ${escapeText(data.risk.conversionStatus)}. Halt ${escapeText(data.risk.emergencyHalt)}. Provider ${escapeText(data.activeProvider)}. Cutover ${escapeText(data.cutover)}.</p>
    <p>Approved calculation ${escapeText(shown(data.calculation && data.calculation.status, "unavailable"))}. ATR ${escapeText(shown(data.calculation && data.calculation.atr, "unavailable"))} from ${escapeText(shown(data.calculation && data.calculation.atrSourceCandleUtc, "unavailable"))}. Stop ${escapeText(shown(data.calculation && data.calculation.stopLossPrice, "unavailable"))}. Target ${escapeText(shown(data.calculation && data.calculation.takeProfitPrice, "unavailable"))}.</p>
    <p>Nominal risk ${escapeText(shown(data.calculation && data.calculation.nominalRiskPercent, "unavailable"))}% / ${escapeText(shown(data.calculation && data.calculation.nominalRiskUsd, "unavailable"))} USD. Effective risk ${escapeText(shown(data.calculation && data.calculation.effectiveRiskUsd, "unavailable"))} USD (${escapeText(shown(data.calculation && data.calculation.effectiveRiskPercent, "unavailable"))}%). Remaining daily loss budget ${escapeText(shown(data.calculation && data.calculation.remainingDailyLossUsd, "unavailable"))} USD.</p>
    <p>Position units ${escapeText(shown(data.calculation && data.calculation.positionUnits, "unavailable"))}. Margin ${escapeText(shown(data.calculation && data.calculation.marginStatus, "unavailable"))}. Estimated margin ${escapeText(shown(data.calculation && data.calculation.estimatedMargin, "unavailable"))}. Projected utilization ${escapeText(shown(data.calculation && data.calculation.projectedMarginUtilizationPercent, "unavailable"))}%.</p>
    <p>Calculation rejection: ${escapeText(data.calculation && data.calculation.reasons && data.calculation.reasons.length > 0 ? data.calculation.reasons.join(", ") : "none")}.</p>
    <p>Orders ${String(data.ordersEnabled)}. Authorized ${String(data.orderAuthorized)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTradingEnabled === undefined ? data.liveTrading : data.liveTradingEnabled)}. Signal eligible ${String(data.signalEligible)}. Signal authorized ${String(data.signalAuthorized)}. Executable order ${String(data.executableOrder)}. Practice order network ${String(data.practiceOrderNetworkEnabled)}.</p>
    <p>Remaining blockers: ${escapeText(blockers.length === 0 ? "none" : blockers)}.</p>
    <p>Daily realized loss ${data.dailyRealized && data.dailyRealized.loss !== null && data.dailyRealized.loss !== undefined ? String(data.dailyRealized.loss) : "unavailable"}. Transaction range ${data.dailyRealized && data.dailyRealized.rangeComplete ? "complete" : "incomplete"}.</p>
    <p>${escapeText(data.strategy.intelligenceSummary === null ? "Market intelligence is unavailable." : data.strategy.intelligenceSummary)} Intelligence cannot authorize an order.</p>
    <button id="oanda-readiness-refresh" type="button">Refresh</button>
  </section>`;
  document.querySelector("#oanda-readiness-refresh").addEventListener("click", () => {
    show("oanda-readiness");
  });
}

function monitorRefreshMs(data) {
  const stored = Number(sessionStorage.getItem("tradexa.monitor.refreshMs"));
  const fallback = Number(data?.refresh_interval_ms) || 8000;
  const value = Number.isFinite(stored) && stored >= 5000 && stored <= 10000 ? stored : fallback;
  return Math.min(10000, Math.max(5000, value));
}

function nyClockText() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

function monitorMoney(value) {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : Number(value).toFixed(2);
}

function monitorSigned(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${number.toFixed(digits)}`;
}

function quoteTone(status) {
  if (status === "LIVE") return "ok";
  if (status === "DELAYED" || status === "MARKET CLOSED") return "wait";
  if (status === "STALE" || status === "DATA UNAVAILABLE") return "bad";
  return "muted";
}

function stageResult(candidate, names) {
  const stages = candidate?.stages ?? [];
  const match = stages.find((item) => names.includes(item.name));
  return match ? match.status : "—";
}

async function renderTraderMarketMonitor() {
  await paintTraderMarketMonitor();
  const interval = monitorRefreshMs(monitorLastData);
  if (monitorTimer === null) {
    monitorTimer = setInterval(() => {
      if (currentPage === "trader-market-monitor") paintTraderMarketMonitor();
    }, interval);
  }
  if (monitorClockTimer === null) {
    monitorClockTimer = setInterval(() => {
      const clock = document.querySelector("#monitor-ny-clock");
      if (clock) clock.textContent = nyClockText();
    }, 1000);
  }
}

async function paintTraderMarketMonitor() {
  const seq = ++monitorPaintSeq;
  let data = monitorLastData;
  let chart = monitorLastChart;
  let disconnected = null;
  try {
    data = await getJson("/api/trader-market-monitor");
    if (seq !== monitorPaintSeq) return;
    monitorLastData = data;
    monitorLastUiRefresh = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    chart = await getJson(`/api/trader-market-monitor/chart?symbol=${encodeURIComponent(monitorSelectedSymbol)}&interval=${encodeURIComponent(monitorChartInterval)}`);
    if (seq !== monitorPaintSeq) return;
    monitorLastChart = chart;
  } catch (error) {
    if (seq !== monitorPaintSeq) return;
    disconnected = error instanceof Error ? error.message : "Dashboard backend is disconnected.";
  }
  if (data === null) {
    main.innerHTML = `<section class="monitor-terminal">
      <p class="error">Dashboard backend is disconnected. ${escapeText(disconnected ?? "No monitoring snapshot is available.")}</p>
      <p>Last UI refresh ${escapeText(monitorLastUiRefresh ?? "never")}. Closing this browser does not stop the backend monitoring worker.</p>
    </section>`;
    return;
  }
  const observation = data.observation ?? {};
  const observed = observation.state;
  const state = data.state;
  const session = data.session ?? state?.session;
  const status = observed?.status ?? state?.status ?? "DATA_UNAVAILABLE";
  const label = observationLabel(status, observed, state);
  const watchlist = state?.watchlist ?? [];
  const selected = watchlist.find((item) => item.symbol === monitorSelectedSymbol) ?? watchlist[0] ?? null;
  if (selected && selected.symbol !== monitorSelectedSymbol) monitorSelectedSymbol = selected.symbol;
  const candidates = [...(observed?.candidates ?? []), ...(observation.history ?? [])].filter((item, index, all) => all.findIndex((row) => row.fingerprint === item.fingerprint) === index);
  const selectedCandidate = candidates.find((item) => item.fingerprint === monitorSelectedCandidate) ?? candidates[0] ?? null;
  if (selectedCandidate) monitorSelectedCandidate = selectedCandidate.fingerprint;
  const liveNote = (observed?.live_evaluation === false || state?.live_evaluation === false)
    ? "<p class='warn-banner'>Fixture data is test data. It is not live market data.</p>"
    : "";
  const staleBanner = data.data_stale || data.stale || data.worker_stale
    ? `<p class="warn-banner">Stale monitoring data. Worker health ${escapeText(data.health)}. Data ${data.data_stale || data.stale ? "stale" : "current"}. Last successful market-data time ${escapeText(data.last_market_data_utc ?? state?.last_success_utc ?? "n/a")}.</p>`
    : "";
  const closedBanner = session?.cash_session_open === false
    ? `<p class="warn-banner">MARKET CLOSED. Intraday quotes are not live. Last completed cash-session candles may still be shown when available.</p>`
    : "";
  main.innerHTML = `<section class="monitor-terminal">
    <div class="monitor-top">
      <div>
        <p class="eyebrow">US stock monitoring terminal, read-only</p>
        <h2>Live stock monitoring</h2>
      </div>
      <label class="monitor-refresh">Refresh
        <select id="monitor-refresh-ms">
          <option value="5000" ${monitorRefreshMs(data) === 5000 ? "selected" : ""}>5s</option>
          <option value="8000" ${monitorRefreshMs(data) === 8000 ? "selected" : ""}>8s</option>
          <option value="10000" ${monitorRefreshMs(data) === 10000 ? "selected" : ""}>10s</option>
        </select>
      </label>
    </div>
    <p>Read-only watchlist for the existing 20 NASDAQ/NYSE symbols. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not permission to submit. This page cannot approve, submit, execute, cancel, or modify an order. Closing the browser does not stop the backend worker.</p>
    ${disconnected ? `<p class="error">Dashboard backend error: ${escapeText(disconnected)}. Showing the last successful snapshot.</p>` : ""}
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${observation.error ? `<p class="error">${escapeText(observation.error)}</p>` : ""}
    ${liveNote}
    ${staleBanner}
    ${closedBanner}
    <div class="monitor-status">
      <div><span>Session</span><strong class="status-pill ${observationTone(label)}">${escapeText(label)}</strong><em>${escapeText(session?.phase ?? "unknown")} · cash open ${String(session?.cash_session_open === true)}</em></div>
      <div><span>New York</span><strong id="monitor-ny-clock">${escapeText(nyClockText())}</strong><em>${escapeText(session?.timezone ?? "America/New_York")}</em></div>
      <div><span>Worker</span><strong>${data.worker_running ? "running" : "stopped"}</strong><em>Owner ${escapeText(data.worker_owner ?? "none")} · health ${escapeText(data.health)}</em></div>
      <div><span>Feed</span><strong>${escapeText(state?.provider ?? "unavailable")} / ${escapeText(state?.feed ?? "n/a")}</strong><em>Credential source ${escapeText(state?.credential_source ?? data.credentialSource ?? "paper")}</em></div>
      <div><span>Last successful market data</span><strong>${escapeText(data.last_market_data_utc ?? state?.last_success_utc ?? "n/a")}</strong><em>Last UI refresh ${escapeText(monitorLastUiRefresh ?? "n/a")}</em></div>
    </div>
    <div class="monitor-main">
      <div class="monitor-watchlist">
        <h3>Watchlist</h3>
        ${watchlist.length === 0 ? "<p>No watchlist snapshot yet. Prices are not invented.</p>" : `<div class="table-wrap"><table class="monitor-table"><thead><tr><th>Symbol</th><th>Last</th><th>Chg</th><th>Chg %</th><th>Quote time</th><th>Freshness</th><th>Scanner</th><th>Setup</th><th>Entry</th></tr></thead><tbody>
          ${watchlist.map((row) => `<tr class="monitor-row ${row.symbol === monitorSelectedSymbol ? "selected" : ""}" data-symbol="${escapeText(row.symbol)}">
            <td><strong>${escapeText(row.symbol)}</strong><div class="muted">${escapeText(row.name)}</div></td>
            <td>${escapeText(monitorMoney(row.last_price))}</td>
            <td class="${row.change > 0 ? "tone-buy" : row.change < 0 ? "tone-sell" : ""}">${escapeText(monitorSigned(row.change))}</td>
            <td class="${row.change_pct > 0 ? "tone-buy" : row.change_pct < 0 ? "tone-sell" : ""}">${escapeText(row.change_pct === null || row.change_pct === undefined ? "—" : `${monitorSigned(row.change_pct)}%`)}</td>
            <td>${escapeText(row.quote_timestamp_utc ?? "—")}</td>
            <td><span class="status-pill ${quoteTone(row.quote_status)}">${escapeText(row.quote_status)}</span></td>
            <td>${escapeText(row.scanner_status)}</td>
            <td>${escapeText(row.setup_type ?? "—")}</td>
            <td>${escapeText(row.entry_status ?? "—")}</td>
          </tr>`).join("")}
        </tbody></table></div>`}
      </div>
      <div class="monitor-chart-panel">
        <div class="monitor-chart-head">
          <h3>${escapeText(monitorSelectedSymbol)} ${escapeText(monitorChartInterval)} live candles</h3>
          <div class="monitor-tf">
            <button type="button" data-interval="1m" class="${monitorChartInterval === "1m" ? "active" : ""}">1m</button>
            <button type="button" data-interval="5m" class="${monitorChartInterval === "5m" ? "active" : ""}">5m</button>
          </div>
        </div>
        <p>Provider ${escapeText(chart?.provider ?? "unavailable")}. Feed ${escapeText(chart?.feed ?? "n/a")}. Status ${escapeText(chart?.market_status ?? "DATA UNAVAILABLE")}. Last completed candle ${escapeText(chart?.last_completed_candle_utc ?? "—")}. ${chart?.forming_bar ? `Live forming candle ${escapeText(chart.forming_bar.time_utc)} close ${escapeText(monitorMoney(chart.forming_bar.close))}.` : "No forming candle."} Session ${escapeText(chart?.session_date ?? "n/a")}. ${chart?.cached ? "Cached snapshot." : "Fresh snapshot."}</p>
        ${chart?.reason ? `<p class="muted">${escapeText(chart.reason)}</p>` : ""}
        ${chart?.market_status === "STALE" ? `<p class="warn-banner">Chart data is stale. Cached completed candles are labeled stale and are not treated as live.</p>` : ""}
        <canvas id="monitor-chart" width="900" height="320"></canvas>
        <p id="monitor-chart-readout" class="muted">Move across the chart to read a bar. The last candle is live while it is still forming.</p>
        <h3>Volume</h3>
        <canvas id="monitor-volume" width="900" height="120"></canvas>
      </div>
    </div>
    <div class="monitor-lower">
      <div>
        <h3>Scanner activity</h3>
        <p>Breakout, Bull Flag, Bear Flag, Oversold Bounce. Thresholds are unchanged.</p>
        ${(state?.scanner_rows ?? []).length === 0 ? "<p>No scanner rows. Data unavailable or the worker has not completed a cycle.</p>" : `<div class="table-wrap"><table class="monitor-table"><thead><tr><th>Symbol</th><th>Strategy</th><th>Result</th><th>Detected</th><th>Rejection</th></tr></thead><tbody>
          ${(state.scanner_rows ?? []).map((item) => {
            const watch = watchlist.find((row) => row.symbol === item.symbol);
            const result = item.matched ? "Setup detected" : (watch?.scanner_status === "Waiting for completed candle" ? "Waiting for completed candle" : watch?.scanner_status === "Data unavailable" ? "Data unavailable" : item.rejection_reason ? "Rejected" : "No setup");
            return `<tr class="${item.symbol === monitorSelectedSymbol ? "selected" : ""}"><td>${escapeText(item.symbol)}</td><td>${escapeText(strategyLabel(item.setup_type))}</td><td>${escapeText(result)}</td><td>${escapeText(item.timestamp_utc)}</td><td>${escapeText(item.rejection_reason ?? "—")}</td></tr>`;
          }).join("")}
        </tbody></table></div>`}
      </div>
      <div>
        <h3>Candidate alerts</h3>
        ${candidates.length === 0 ? "<p>No genuine candidate is recorded. No example candidate is shown.</p>" : `<div class="table-wrap"><table class="monitor-table"><thead><tr><th>Time</th><th>Symbol</th><th>Setup</th><th>Trigger</th><th>Entry</th><th>Exit</th><th>TimeMachine</th><th>Budget</th><th>Risk</th><th>PaperValidation</th></tr></thead><tbody>
          ${candidates.map((item) => `<tr class="monitor-candidate ${item.fingerprint === monitorSelectedCandidate ? "selected" : ""}" data-fingerprint="${escapeText(item.fingerprint)}">
            <td>${escapeText(item.detected_at_ny ?? item.detected_at_utc)}</td>
            <td>${escapeText(item.symbol)}</td>
            <td>${escapeText(strategyLabel(item.setup_type))}</td>
            <td>${escapeText(item.trigger_price === null || item.trigger_price === undefined ? "—" : monitorMoney(item.trigger_price))}</td>
            <td>${escapeText(stageResult(item, ["entry"]))}</td>
            <td>${escapeText(stageResult(item, ["exit"]))}</td>
            <td>${escapeText(stageResult(item, ["timemachine"]))}</td>
            <td>${escapeText(stageResult(item, ["budget"]))}</td>
            <td>${escapeText(stageResult(item, ["risk"]))}</td>
            <td>${escapeText(stageResult(item, ["papervalidation"]))}</td>
          </tr>`).join("")}
        </tbody></table></div>`}
        <h3>Pipeline stage evidence</h3>
        ${selectedCandidate ? `<p>${escapeText(selectedCandidate.symbol)} ${escapeText(strategyLabel(selectedCandidate.setup_type))} ${escapeText(selectedCandidate.status)} candle ${escapeText(selectedCandidate.candle_timestamp_utc)} trigger ${escapeText(selectedCandidate.trigger)} price ${escapeText(selectedCandidate.trigger_price === null || selectedCandidate.trigger_price === undefined ? "—" : monitorMoney(selectedCandidate.trigger_price))} source ${escapeText(selectedCandidate.source)} feed ${escapeText(selectedCandidate.feed ?? "n/a")}</p>
          ${(selectedCandidate.stages ?? []).map((stage) => `<p>${escapeText(stage.name)}: ${escapeText(stage.status)} ${escapeText(stage.executed_at_utc)} / ${escapeText(stage.executed_at_ny)}${stage.reason ? ` — ${escapeText(stage.reason)}` : ""}</p>`).join("")}` : "<p>Select a persisted candidate to inspect stage-by-stage evidence.</p>"}
        <h3>Paper trade proposal</h3>
        ${renderPaperTradeProposal(selectedCandidate)}
      </div>
    </div>
    <div class="monitor-errors">
      <h3>Monitoring errors and data freshness</h3>
      <p>Scanner freshness ${escapeText(state?.data_freshness ?? "unavailable")}. Latest completed daily candle ${escapeText(state?.latest_completed_candle_utc ?? "n/a")}. Watchlist ${escapeText(String(state?.symbols_scanned ?? 0))}/${escapeText(String(state?.watchlist_size ?? 20))}. Poll interval ${escapeText(String(state?.poll_interval_ms ?? "n/a"))} ms. Heartbeat age ${escapeText(data.heartbeat_age_ms === null || data.heartbeat_age_ms === undefined ? "n/a" : `${Math.round(data.heartbeat_age_ms / 1000)}s`)}.</p>
      ${(observation.events ?? []).slice(0, 12).map((item) => `<p>${escapeText(item.at_utc)} / ${escapeText(item.at_ny)} ${escapeText(item.kind)} — ${escapeText(item.detail)}</p>`).join("") || "<p>No monitoring events.</p>"}
      ${(state?.errors ?? []).map((item) => `<p class="error">${escapeText(item)}</p>`).join("")}
      <p class="muted">${escapeText(data.note)}</p>
      <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}. Submission enabled ${String(data.submissionEnabled)}. Signal eligible ${String(observation.signalEligible ?? false)}.</p>
    </div>
  </section>`;
  document.querySelector("#monitor-refresh-ms")?.addEventListener("change", (event) => {
    sessionStorage.setItem("tradexa.monitor.refreshMs", event.target.value);
    if (monitorTimer !== null) {
      clearInterval(monitorTimer);
      monitorTimer = null;
    }
    renderTraderMarketMonitor();
  });
  document.querySelectorAll(".monitor-row").forEach((row) => {
    row.addEventListener("click", () => {
      monitorSelectedSymbol = row.dataset.symbol;
      paintTraderMarketMonitor();
    });
  });
  document.querySelectorAll(".monitor-tf button").forEach((button) => {
    button.addEventListener("click", () => {
      monitorChartInterval = button.dataset.interval;
      paintTraderMarketMonitor();
    });
  });
  document.querySelectorAll(".monitor-candidate").forEach((row) => {
    row.addEventListener("click", () => {
      monitorSelectedCandidate = row.dataset.fingerprint;
      paintTraderMarketMonitor();
    });
  });
  drawMonitorChart([...(chart?.bars ?? []), ...(chart?.forming_bar ? [chart.forming_bar] : [])]);
}

function renderPaperTradeProposal(candidate) {
  const proposal = candidate?.proposal;
  if (!proposal) {
    return "<p>No fully passing paper trade proposal is available. A blocked or missing candidate is not promoted. This page cannot approve, submit, execute, cancel, or modify an order.</p>";
  }
  const expired = proposal.status === "EXPIRED";
  return `<div class="monitor-proposal ${expired ? "expired" : ""}">
    <p><strong>${escapeText(proposal.status)}</strong>. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not permission to submit.</p>
    <p>Symbol ${escapeText(proposal.symbol)}. Setup ${escapeText(strategyLabel(proposal.setup))}.</p>
    <p>Entry trigger ${escapeText(proposal.entry_trigger === null || proposal.entry_trigger === undefined ? "—" : monitorMoney(proposal.entry_trigger))} at ${escapeText(proposal.entry_timestamp_utc ?? "—")} / ${escapeText(proposal.entry_timestamp_ny ?? "—")}.</p>
    <p>Whole-share quantity ${escapeText(proposal.quantity === null || proposal.quantity === undefined ? "—" : String(proposal.quantity))}. Estimated order value ${escapeText(proposal.estimated_order_value === null || proposal.estimated_order_value === undefined ? "—" : monitorMoney(proposal.estimated_order_value))}.</p>
    <p>Stop loss ${escapeText(proposal.stop_loss === null || proposal.stop_loss === undefined ? "—" : monitorMoney(proposal.stop_loss))}. Take profit ${escapeText(proposal.take_profit === null || proposal.take_profit === undefined ? "—" : monitorMoney(proposal.take_profit))}.</p>
    <p>Planned dollar risk ${escapeText(proposal.planned_dollar_risk === null || proposal.planned_dollar_risk === undefined ? "—" : monitorMoney(proposal.planned_dollar_risk))}. Reward:risk ${escapeText(proposal.reward_risk === null || proposal.reward_risk === undefined ? "—" : String(proposal.reward_risk))}.</p>
    <p>Account reconciliation ${escapeText(proposal.account?.reconciliation_status ?? "n/a")}. Snapshot fresh ${String(proposal.account?.snapshot_fresh === true)}. Retrieved ${escapeText(proposal.account?.retrieved_at ?? "n/a")}. Cash ${escapeText(monitorMoney(proposal.account?.cash))}. Equity ${escapeText(monitorMoney(proposal.account?.equity))}. Buying power ${escapeText(monitorMoney(proposal.account?.buying_power))}. Positions ${escapeText(String(proposal.account?.positions_count ?? 0))}. Open orders ${escapeText(String(proposal.account?.open_orders_count ?? 0))}.</p>
    <p>TimeMachine ${escapeText(proposal.timemachine?.verdict ?? "n/a")}. ${(proposal.timemachine?.limitations ?? []).map((item) => escapeText(item)).join(" ")}</p>
    <p>Risk ${escapeText(proposal.risk_outcome ?? "n/a")}. PaperValidation ${escapeText(proposal.paper_validation_outcome ?? "n/a")}.</p>
    <p>Proposal expiry ${escapeText(proposal.expires_at_utc)} / ${escapeText(proposal.expires_at_ny)}. Data freshness ${escapeText(proposal.data_freshness)}. Quote ${escapeText(proposal.quote_status ?? "n/a")}.</p>
    <p>Order authorized ${String(proposal.orderAuthorized)}. Submitted ${String(proposal.submitted)}.</p>
    <p class="muted">${escapeText(proposal.note)}</p>
  </div>`;
}

function strategyLabel(setup) {
  if (setup === "breakout") return "Breakout";
  if (setup === "bull_flag") return "Bull Flag";
  if (setup === "bear_flag") return "Bear Flag";
  if (setup === "oversold_bounce") return "Oversold Bounce";
  return setup ?? "—";
}

function drawMonitorChart(bars) {
  const canvas = document.querySelector("#monitor-chart");
  const volume = document.querySelector("#monitor-volume");
  if (!canvas || !volume) return;
  const context = canvas.getContext("2d");
  const volumeContext = volume.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  volumeContext.clearRect(0, 0, volume.width, volume.height);
  context.fillStyle = "#1b2936";
  volumeContext.fillStyle = "#1b2936";
  context.fillRect(0, 0, canvas.width, canvas.height);
  volumeContext.fillRect(0, 0, volume.width, volume.height);
  if (bars.length === 0) {
    context.fillStyle = "#94a3b8";
    context.font = "13px Segoe UI, sans-serif";
    context.fillText("No intraday candles. Daily candles were not substituted.", 12, 24);
    return;
  }
  const highs = bars.map((bar) => bar.high);
  const lows = bars.map((bar) => bar.low);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const span = max - min || 1;
  const width = canvas.width / bars.length;
  const y = (value) => 16 + ((max - value) / span) * (canvas.height - 32);
  context.strokeStyle = "#334155";
  context.lineWidth = 1;
  for (let line = 0; line < 4; line += 1) {
    const gridY = y(max - (span * line) / 3);
    context.beginPath();
    context.moveTo(0, gridY);
    context.lineTo(canvas.width, gridY);
    context.stroke();
  }
  context.fillStyle = "#94a3b8";
  context.font = "12px Segoe UI, sans-serif";
  context.fillText(max.toFixed(2), 8, 14);
  context.fillText(min.toFixed(2), 8, canvas.height - 6);
  const volumes = bars.map((bar) => bar.volume ?? 0);
  const maxVolume = Math.max(...volumes, 1);
  bars.forEach((bar, index) => {
    const x = index * width + width / 2;
    const up = bar.close >= bar.open;
    const forming = bar.completion === "forming";
    const color = forming ? "#fbbf24" : (up ? "#22c55e" : "#ef4444");
    context.strokeStyle = color;
    context.fillStyle = color;
    context.setLineDash(forming ? [4, 3] : []);
    context.beginPath();
    context.moveTo(x, y(bar.high));
    context.lineTo(x, y(bar.low));
    context.stroke();
    const top = y(Math.max(bar.open, bar.close));
    const height = Math.max(1, y(Math.min(bar.open, bar.close)) - top);
    const bodyX = x - Math.max(1, width * 0.3);
    const bodyW = Math.max(2, width * 0.6);
    if (forming) {
      context.strokeRect(bodyX, top, bodyW, height);
    } else {
      context.fillRect(bodyX, top, bodyW, height);
    }
    context.setLineDash([]);
    const barHeight = ((bar.volume ?? 0) / maxVolume) * (volume.height - 16);
    volumeContext.fillStyle = color;
    volumeContext.globalAlpha = forming ? 0.7 : 1;
    volumeContext.fillRect(index * (volume.width / bars.length) + 1, volume.height - barHeight, Math.max(1, volume.width / bars.length - 2), barHeight);
    volumeContext.globalAlpha = 1;
  });
  canvas.onmousemove = (event) => {
    const readout = document.querySelector("#monitor-chart-readout");
    if (!readout) return;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const index = Math.min(bars.length - 1, Math.max(0, Math.floor(((event.clientX - rect.left) * scale) / width)));
    const bar = bars[index];
    readout.textContent = bar
      ? `${bar.time_utc} O ${bar.open} H ${bar.high} L ${bar.low} C ${bar.close} V ${bar.volume ?? "—"}${bar.completion === "forming" ? " FORMING" : ""}`
      : "Move across the chart to read a bar.";
  };
}

function observationLabel(status, observed, state) {
  if (status === "MARKET_CLOSED") return "Market closed";
  if (status === "DATA_UNAVAILABLE") return "Data unavailable";
  if (status === "NO_SETUP_FOUND") return "No setup found";
  const candidates = observed?.candidates ?? [];
  if (candidates.some((item) => item.status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION") || status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION") {
    return "Candidate ready for explicit authorization";
  }
  if (candidates.some((item) => item.status === "CANDIDATE_WAITING")) return "Candidate waiting";
  if (candidates.some((item) => item.status === "CANDIDATE_BLOCKED") || status === "CANDIDATE_BLOCKED") return "Candidate blocked";
  if (candidates.length > 0 || status === "CANDIDATE_DETECTED") return "Candidate detected";
  if (state?.scanner_status === "NO_SETUP_FOUND") return "No setup found";
  return "No setup found";
}

function observationTone(label) {
  if (label === "Candidate ready for explicit authorization") return "ok";
  if (label === "Candidate waiting" || label === "Market closed") return "wait";
  if (label === "Candidate blocked" || label === "Data unavailable") return "bad";
  return "muted";
}

async function renderTraderScanner() {
  const params = new URLSearchParams();
  const market = sessionStorage.getItem("tradexa.scanner.market") || "US";
  const exchange = sessionStorage.getItem("tradexa.scanner.exchange") || "ALL";
  const setup = sessionStorage.getItem("tradexa.scanner.setup") || "ALL";
  const symbol = sessionStorage.getItem("tradexa.scanner.symbol") || "";
  params.set("market", market);
  if (exchange !== "ALL") params.set("exchange", exchange);
  if (setup !== "ALL") params.set("setup", setup);
  if (symbol.trim() !== "") params.set("symbol", symbol.trim());
  const data = await getJson(`/api/trader-scanner?${params.toString()}`);
  const freshness = data.freshness ?? (data.providerAvailable ? (data.results[0]?.freshness ?? "unknown") : "unavailable");
  const liveLabel = data.liveDataEnabled ? "enabled" : "disabled";
  const disabled = data.liveDataEnabled ? "" : `<p>Stock data status: ${escapeText(data.providerReason ?? "stock_data_disabled")}. Live data ${escapeText(liveLabel)}. No live price is shown.</p>`;
  const fixtureNote = data.provider === "fixture" ? "<p>Fixture data is test data. It is not live market data.</p>" : "";
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Research watchlist</p>
    <h2>Trader scanner</h2>
    <p>US stocks on a starter NASDAQ and NYSE universe. This is not full-market coverage. A match is not a BUY or SELL recommendation and cannot submit an order.</p>
    ${disabled}
    ${fixtureNote}
    <p>Provider ${escapeText(data.providerName ?? data.provider)}. Feed ${escapeText(data.feed ?? data.intendedFeed ?? "iex")}${data.liveDataEnabled ? "" : " (inactive)"}. Credential source ${escapeText(data.credentialSource ?? "paper")}. Live data ${escapeText(liveLabel)}. Available ${String(data.providerAvailable)}. Reason ${escapeText(data.providerReason ?? "none")}.</p>
    <p>Last refresh ${escapeText(data.lastSuccessfulRefreshUtc ?? "none")}. Latest completed candle ${escapeText(data.latestCompletedCandleUtc ?? "none")}. Freshness ${escapeText(freshness)}.</p>
    <p>Symbols fetched ${escapeText(String(data.symbolsFetched ?? 0))}. Symbols scanned ${escapeText(String(data.symbolsScanned ?? 0))}. Valid setups ${escapeText(String(data.validSetups ?? (data.results ?? []).length))}. Scan status ${escapeText(data.scanStatus ?? "DATA_UNAVAILABLE")}. Universe ${escapeText(String(data.universeSize))}.</p>
    <div class="scanner-filters">
      <label>Market <select id="scanner-market"><option ${market === "US" ? "selected" : ""}>US</option></select></label>
      <label>Exchange <select id="scanner-exchange"><option value="ALL" ${exchange === "ALL" ? "selected" : ""}>ALL</option><option ${exchange === "NASDAQ" ? "selected" : ""}>NASDAQ</option><option ${exchange === "NYSE" ? "selected" : ""}>NYSE</option></select></label>
      <label>Setup <select id="scanner-setup"><option value="ALL" ${setup === "ALL" ? "selected" : ""}>ALL</option><option value="breakout" ${setup === "breakout" ? "selected" : ""}>breakout</option><option value="bull_flag" ${setup === "bull_flag" ? "selected" : ""}>bull_flag</option><option value="bear_flag" ${setup === "bear_flag" ? "selected" : ""}>bear_flag</option><option value="oversold_bounce" ${setup === "oversold_bounce" ? "selected" : ""}>oversold_bounce</option></select></label>
      <label>Symbol <input id="scanner-symbol" value="${escapeText(symbol)}" placeholder="AAPL"></label>
      <button id="scanner-refresh" type="button">Scan</button>
    </div>
    ${table((data.results ?? []).map((item) => [item.symbol, item.exchange, item.setupType, item.direction, item.setupScore, item.latestCompletedCandleUtc, item.freshness, item.detectionPrice, item.invalidationLevel ?? "n/a"]), ["Symbol", "Exchange", "Setup", "Direction", "Score", "Latest candle", "Freshness", "Price", "Invalidation"])}
    <h3>Strategy counts</h3>
    ${table((data.strategyCounts ?? []).map((item) => [item.setupType, item.scanned, item.matched, item.rejected, Object.entries(item.rejectionReasons ?? {}).map(([reason, count]) => `${reason}:${count}`).join(", ") || "none"]), ["Strategy", "Scanned", "Setups", "Rejected", "Rejection reasons"])}
    <h3>Setup explanations</h3>
    ${table((data.evaluations ?? []).filter((item) => item.matched).map((item) => [item.symbol, item.setupType, item.direction ?? "n/a", item.detectionTimestampUtc, (item.conditionsSatisfied ?? []).join("; ") || "none", (item.conditionsMissing ?? []).join("; ") || "none", item.setupScore ?? "n/a", item.invalidationLevel ?? "n/a", item.freshness, item.rejectionReason ?? "none"]), ["Symbol", "Strategy", "Direction", "Detection time", "Satisfied", "Missing", "Score", "Invalidation", "Freshness", "Rejection"])}
    <h3>Rejected evaluations</h3>
    ${table((data.evaluations ?? []).filter((item) => !item.matched).map((item) => [item.symbol, item.setupType, item.direction ?? "n/a", item.detectionTimestampUtc, item.rejectionReason ?? "none", (item.conditionsSatisfied ?? []).join("; ") || "none", (item.conditionsMissing ?? []).join("; ") || "none", item.setupScore ?? "n/a", item.invalidationLevel ?? "n/a", item.freshness, item.dataSource, item.feed ?? "none"]), ["Symbol", "Strategy", "Direction", "Detection time", "Rejection", "Satisfied", "Missing", "Score", "Invalidation", "Freshness", "Source", "Feed"])}
    <h3>Experimental calibration</h3>
    <p>Experimental status ${escapeText(data.calibration?.experimental?.status ?? "unavailable")}. Production promoted ${String(data.calibration?.experimental?.productionPromoted === true)}. These experimental rows are not production signals.</p>
    <p>Calibration ${escapeText(data.calibration?.status ?? "unavailable")}. Sample symbols ${escapeText(String(data.calibration?.sample?.symbols ?? 0))}. Evaluated closes ${escapeText(String(data.calibration?.sample?.evaluatedCloses ?? 0))}. Train end ${escapeText(data.calibration?.sample?.trainEndUtc ?? "none")}. Validation end ${escapeText(data.calibration?.sample?.validationEndUtc ?? "none")}. Test end ${escapeText(data.calibration?.sample?.testEndUtc ?? "none")}. Cost ${escapeText(String(data.calibration?.costAssumptionBps ?? "n/a"))} bps. Slippage ${escapeText(String(data.calibration?.slippageAssumptionBps ?? "n/a"))} bps.</p>
    ${table((data.calibration?.strategies ?? []).map((item) => [item.setupType, item.baselineCurrentMatches, item.experimentalCurrentMatches, item.baseline.detections, item.experimental.detections, item.baseline.continued, item.experimental.continued, item.baseline.invalidated, item.experimental.invalidated, item.baseline.labeledSample, item.experimental.labeledSample, Object.entries(item.baselineRejectionReasons ?? {}).map(([reason, count]) => `${reason}:${count}`).join(", ") || "none"]), ["Strategy", "Baseline now", "Experimental now", "Baseline detections", "Experimental detections", "Baseline continued", "Experimental continued", "Baseline invalidated", "Experimental invalidated", "Baseline labeled", "Experimental labeled", "Baseline rejection reasons"])}
    <p class="muted">${escapeText(data.calibration?.note ?? "Experimental results are isolated from production signals.")}</p>
    <p class="muted">${escapeText(data.note)} Heuristic scores are not a probability of profit.</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}.</p>
    ${(data.issues ?? []).length === 0 ? "" : `<p>Scan issues: ${escapeText(data.issues.map((item) => `${item.symbol ?? "universe"}:${item.code}`).join(", "))}.</p>`}
  </section>`;
  const rescan = () => {
    sessionStorage.setItem("tradexa.scanner.market", document.querySelector("#scanner-market").value);
    sessionStorage.setItem("tradexa.scanner.exchange", document.querySelector("#scanner-exchange").value);
    sessionStorage.setItem("tradexa.scanner.setup", document.querySelector("#scanner-setup").value);
    sessionStorage.setItem("tradexa.scanner.symbol", document.querySelector("#scanner-symbol").value);
    show("trader-scanner");
  };
  document.querySelector("#scanner-refresh").addEventListener("click", rescan);
}

async function renderTraderEntry() {
  const params = new URLSearchParams();
  const mode = sessionStorage.getItem("tradexa.entry.mode") || "symbol";
  const symbol = sessionStorage.getItem("tradexa.entry.symbol") || "TSLA";
  const setup = sessionStorage.getItem("tradexa.entry.setup") || "orb";
  const interval = sessionStorage.getItem("tradexa.entry.interval") || "5m";
  const level = sessionStorage.getItem("tradexa.entry.level") || "";
  const minVolumeX = sessionStorage.getItem("tradexa.entry.minVolumeX") || "";
  const provider = sessionStorage.getItem("tradexa.entry.provider") || "alpaca";
  params.set("mode", mode);
  params.set("symbol", symbol.trim() || "TSLA");
  params.set("setup", setup);
  params.set("interval", interval);
  params.set("provider", provider);
  if (setup === "level" && level.trim() !== "") params.set("level", level.trim());
  if (minVolumeX.trim() !== "") params.set("minVolumeX", minVolumeX.trim());
  const path = mode === "watchlist" ? `/api/trader-entry/watchlist?${params.toString()}` : `/api/trader-entry?${params.toString()}`;
  const data = await getJson(path);
  const result = data.result;
  const range = result && result.openingRange;
  const last = result && result.last;
  const trigger = result && result.trigger;
  const forming = result && result.forming;
  const distance = last ? `${last.dollarDistance} dollars, ${last.vsLevelPct}%` : "n/a";
  const volumeText = result && result.minVolumeX !== null
    ? (trigger && trigger.volumeX !== null ? `${trigger.volumeX}x vs ${result.minVolumeX}x` : `required ${result.minVolumeX}x`)
    : "disabled";
  const watchRows = data.watchlist && data.watchlist.rows
    ? data.watchlist.rows.map((row) => [
      row.symbol,
      row.result ? row.result.displayStatus : "error",
      row.result && row.result.openingRange ? row.result.openingRange.high : "n/a",
      row.result && row.result.level !== null ? row.result.level : "n/a",
      row.result && row.result.last ? row.result.last.close : "n/a",
      row.result && row.result.last ? row.result.last.dollarDistance : "n/a",
      row.result && row.result.trigger ? row.result.trigger.time : "n/a",
      row.result ? row.result.reason : (row.error || "unavailable"),
    ])
    : [];
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Long-only research timer</p>
    <h2>Trader entry</h2>
    <p>Opening-range and price-level breakouts use completed 1-minute or 5-minute candles only. A wick above the level is not a trigger. This page cannot submit an order.</p>
    <div class="scanner-filters">
      <label>Mode <select id="entry-mode"><option value="symbol" ${mode === "symbol" ? "selected" : ""}>symbol</option><option value="watchlist" ${mode === "watchlist" ? "selected" : ""}>watchlist</option></select></label>
      <label>Symbol <input id="entry-symbol" value="${escapeText(symbol)}" placeholder="TSLA"></label>
      <label>Setup <select id="entry-setup"><option value="orb" ${setup === "orb" ? "selected" : ""}>orb</option><option value="level" ${setup === "level" ? "selected" : ""}>level</option></select></label>
      <label>Interval <select id="entry-interval"><option value="5m" ${interval === "5m" ? "selected" : ""}>5m</option><option value="1m" ${interval === "1m" ? "selected" : ""}>1m</option></select></label>
      <label>Level <input id="entry-level" value="${escapeText(level)}" placeholder="371.20"></label>
      <label>Min volume x <input id="entry-volume" value="${escapeText(minVolumeX)}" placeholder="off"></label>
      <label>Provider <select id="entry-provider"><option value="alpaca" ${provider === "alpaca" ? "selected" : ""}>Alpaca IEX</option><option value="yahoo" ${provider === "yahoo" ? "selected" : ""}>Yahoo unofficial</option></select></label>
      <button id="entry-refresh" type="button">Check</button>
      <button id="entry-monitor" type="button">Monitor</button>
    </div>
    <p>Provider ${escapeText(data.provider)}. Feed ${escapeText(data.feed)}. ${data.unofficial ? "Yahoo is unofficial and may lag." : escapeText(data.providerNote)}</p>
    <p>Last monitoring update ${escapeText(data.lastMonitoringUpdate)}. ${escapeText(data.monitoringNote)}</p>
    ${result ? `<p class="state">${escapeText(result.displayStatus)}</p>
    <p>Symbol ${escapeText(result.symbol)}. Setup ${escapeText(result.setup)}. Interval ${escapeText(result.interval)}. Date ${escapeText(result.date)} ET.</p>
    <p>Opening range high ${range ? escapeText(String(range.high)) : "n/a"}. Opening range low ${range ? escapeText(String(range.low)) : "n/a"}. Custom entry level ${result.level === null ? "n/a" : escapeText(String(result.level))}.</p>
    <p>Latest completed candle close ${last ? escapeText(String(last.close)) : "n/a"} (${last ? escapeText(last.barStart) : "n/a"}). Distance from entry level ${escapeText(distance)}.</p>
    <p>Volume confirmation ${escapeText(volumeText)}. Entry status ${escapeText(result.displayStatus)} / ${escapeText(result.status)}.</p>
    <p>Trigger time ${trigger ? escapeText(trigger.time) : "n/a"}. Trigger price ${trigger ? escapeText(String(trigger.price)) : "n/a"}. Late ${trigger ? String(trigger.late) : "n/a"}.</p>
    <p>Data time ${escapeText(result.dataTime ?? "none")}. Next candle forming ${forming ? `${escapeText(forming.barStart)} closes ${escapeText(forming.closes)}` : "no"}.</p>
    <p>${escapeText(result.reason)}</p>
    ${(data.lines ?? []).map((line) => `<p>${escapeText(line)}</p>`).join("")}` : "<p>No symbol result yet.</p>"}
    ${mode === "watchlist" ? `<h3>Watchlist</h3>${table(watchRows, ["Symbol", "Status", "Range high", "Level", "Last close", "Distance", "Trigger", "Explanation"])}` : ""}
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}.</p>
  </section>`;
  const save = () => {
    sessionStorage.setItem("tradexa.entry.mode", document.querySelector("#entry-mode").value);
    sessionStorage.setItem("tradexa.entry.symbol", document.querySelector("#entry-symbol").value);
    sessionStorage.setItem("tradexa.entry.setup", document.querySelector("#entry-setup").value);
    sessionStorage.setItem("tradexa.entry.interval", document.querySelector("#entry-interval").value);
    sessionStorage.setItem("tradexa.entry.level", document.querySelector("#entry-level").value);
    sessionStorage.setItem("tradexa.entry.minVolumeX", document.querySelector("#entry-volume").value);
    sessionStorage.setItem("tradexa.entry.provider", document.querySelector("#entry-provider").value);
  };
  document.querySelector("#entry-refresh").addEventListener("click", () => {
    save();
    show("trader-entry");
  });
  document.querySelector("#entry-monitor").addEventListener("click", () => {
    save();
    show("trader-entry");
    if (window.tradexaEntryTimer) clearInterval(window.tradexaEntryTimer);
    window.tradexaEntryTimer = setInterval(() => {
      if (currentPage === "trader-entry") show("trader-entry");
    }, 30000);
  });
}

async function renderTraderExit() {
  const params = new URLSearchParams();
  const mode = sessionStorage.getItem("tradexa.exit.mode") || "plan";
  const source = sessionStorage.getItem("tradexa.exit.source") || "entry";
  const symbol = sessionStorage.getItem("tradexa.exit.symbol") || "";
  const entry = sessionStorage.getItem("tradexa.exit.entry") || "";
  const orHigh = sessionStorage.getItem("tradexa.exit.orHigh") || "";
  const orLow = sessionStorage.getItem("tradexa.exit.orLow") || "";
  const setup = sessionStorage.getItem("tradexa.exit.setup") || "";
  const stop = sessionStorage.getItem("tradexa.exit.stop") || "";
  const target = sessionStorage.getItem("tradexa.exit.target") || "2R";
  const provider = sessionStorage.getItem("tradexa.exit.provider") || "alpaca";
  params.set("mode", mode);
  params.set("provider", provider);
  if (source === "flags") {
    if (symbol.trim() !== "") params.set("symbol", symbol.trim());
    if (entry.trim() !== "") params.set("entry", entry.trim());
    if (orHigh.trim() !== "") params.set("orHigh", orHigh.trim());
    if (orLow.trim() !== "") params.set("orLow", orLow.trim());
    if (setup.trim() !== "") params.set("setup", setup.trim());
  }
  if (stop.trim() !== "") params.set("stop", stop.trim());
  if (target.trim() !== "") params.set("target", target.trim());
  const data = await getJson(`/api/trader-exit?${params.toString()}`);
  const plan = data.plan;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Long-only exit plan</p>
    <h2>Trader exit</h2>
    <p>Sets the stop and target before the entry. A stop is a plan, not a guaranteed execution price. This page cannot submit an order, size a position, or print P&amp;L.</p>
    <div class="scanner-filters">
      <label>Mode <select id="exit-mode"><option value="plan" ${mode === "plan" ? "selected" : ""}>plan</option><option value="show" ${mode === "show" ? "selected" : ""}>show</option></select></label>
      <label>Source <select id="exit-source"><option value="entry" ${source === "entry" ? "selected" : ""}>trader/entry.json</option><option value="flags" ${source === "flags" ? "selected" : ""}>explicit price</option></select></label>
      <label>Symbol <input id="exit-symbol" value="${escapeText(symbol)}" placeholder="TSLA"></label>
      <label>Entry <input id="exit-entry" value="${escapeText(entry)}" placeholder="364.18"></label>
      <label>OR high <input id="exit-or-high" value="${escapeText(orHigh)}" placeholder="362.18"></label>
      <label>OR low <input id="exit-or-low" value="${escapeText(orLow)}" placeholder="354.47"></label>
      <label>Setup <select id="exit-setup"><option value="" ${setup === "" ? "selected" : ""}>from entry</option><option value="orb" ${setup === "orb" ? "selected" : ""}>orb</option><option value="level" ${setup === "level" ? "selected" : ""}>level</option></select></label>
      <label>Stop <input id="exit-stop" value="${escapeText(stop)}" placeholder="or-mid"></label>
      <label>Target <input id="exit-target" value="${escapeText(target)}" placeholder="2R"></label>
      <label>ATR provider <select id="exit-provider"><option value="alpaca" ${provider === "alpaca" ? "selected" : ""}>Alpaca IEX</option><option value="yahoo" ${provider === "yahoo" ? "selected" : ""}>Yahoo unofficial</option></select></label>
      <button id="exit-refresh" type="button">Plan</button>
    </div>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${plan ? `<p>Symbol ${escapeText(plan.symbol)}. Date ${escapeText(plan.date)}. Setup ${escapeText(plan.setup)}. Side ${escapeText(plan.side)}.</p>
    <p>Entry ${escapeText(String(plan.entry))}${plan.entry_time ? ` at ${escapeText(plan.entry_time)}` : ""}${plan.entry_bar !== null ? ` (bar ${escapeText(String(plan.entry_bar))})` : ""}.</p>
    <p>Stop ${escapeText(String(plan.stop))} (${escapeText(plan.stop_rule)}: ${escapeText(plan.stop_label)})${plan.stop_detail ? `. ${escapeText(plan.stop_detail)}` : ""}.</p>
    <p>Target ${escapeText(String(plan.target))} ${escapeText(plan.target_label)}. Risk a share ${escapeText(String(plan.risk_per_share))}. Reward:risk ${escapeText(String(plan.reward_risk))}.</p>
    <p>Flat by ${escapeText(plan.flat_by)} ET, win or lose. No overnight hold.</p>
    ${plan.atr !== undefined ? `<p>ATR ${escapeText(String(plan.atr))} over ${escapeText(String(plan.atr_bars))} bars. Source ${escapeText(plan.atr_source ?? "n/a")}. Feed ${escapeText(plan.atr_feed ?? "n/a")}.</p>` : ""}
    ${(data.lines ?? []).map((line) => `<p>${escapeText(line)}</p>`).join("")}
    ${(data.warnings ?? []).map((line) => `<p>Note: ${escapeText(line)}</p>`).join("")}` : "<p>No exit plan yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}.</p>
  </section>`;
  document.querySelector("#exit-refresh").addEventListener("click", () => {
    sessionStorage.setItem("tradexa.exit.mode", document.querySelector("#exit-mode").value);
    sessionStorage.setItem("tradexa.exit.source", document.querySelector("#exit-source").value);
    sessionStorage.setItem("tradexa.exit.symbol", document.querySelector("#exit-symbol").value);
    sessionStorage.setItem("tradexa.exit.entry", document.querySelector("#exit-entry").value);
    sessionStorage.setItem("tradexa.exit.orHigh", document.querySelector("#exit-or-high").value);
    sessionStorage.setItem("tradexa.exit.orLow", document.querySelector("#exit-or-low").value);
    sessionStorage.setItem("tradexa.exit.setup", document.querySelector("#exit-setup").value);
    sessionStorage.setItem("tradexa.exit.stop", document.querySelector("#exit-stop").value);
    sessionStorage.setItem("tradexa.exit.target", document.querySelector("#exit-target").value);
    sessionStorage.setItem("tradexa.exit.provider", document.querySelector("#exit-provider").value);
    show("trader-exit");
  });
}

async function renderTraderTimemachine() {
  const params = new URLSearchParams();
  const provider = sessionStorage.getItem("tradexa.tm.provider") || "alpaca";
  const until = sessionStorage.getItem("tradexa.tm.until") || "";
  const seed = sessionStorage.getItem("tradexa.tm.seed") || "19";
  params.set("provider", provider);
  params.set("seed", seed);
  params.set("replays", "10000");
  if (until.trim() !== "") params.set("until", until.trim());
  const data = await getJson(`/api/trader-timemachine?${params.toString()}`);
  const result = data.result;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Simulated replay, not a prediction</p>
    <h2>Trader time machine</h2>
    <p>Replays the Trader-Exit plan from trader/plan.json. 10,000 simulated sessions plus the historical opening-range record. Simulated odds are not historical observations. This page cannot submit an order or size a position.</p>
    <div class="scanner-filters">
      <label>Provider <select id="tm-provider"><option value="alpaca" ${provider === "alpaca" ? "selected" : ""}>Alpaca IEX</option><option value="yahoo" ${provider === "yahoo" ? "selected" : ""}>Yahoo unofficial</option></select></label>
      <label>Until <input id="tm-until" value="${escapeText(until)}" placeholder="15:55"></label>
      <label>Seed <input id="tm-seed" value="${escapeText(seed)}" placeholder="19"></label>
      <button id="tm-refresh" type="button">Run</button>
    </div>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${result ? `<p>Source ${escapeText(result.source)}. Feed ${escapeText(result.feed)}. Seed ${escapeText(String(result.mc.seed))}. Pool ${escapeText(String(result.mc.pool_sessions))} full sessions, ${escapeText(result.mc.pool_from)} to ${escapeText(result.mc.pool_to)}.</p>
    ${(data.lines ?? []).map((line) => `<p>${escapeText(line)}</p>`).join("")}
    <pre>${escapeText((data.chart ?? []).join("\n"))}</pre>` : "<p>No time-machine result yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}.</p>
  </section>`;
  document.querySelector("#tm-refresh").addEventListener("click", () => {
    sessionStorage.setItem("tradexa.tm.provider", document.querySelector("#tm-provider").value);
    sessionStorage.setItem("tradexa.tm.until", document.querySelector("#tm-until").value);
    sessionStorage.setItem("tradexa.tm.seed", document.querySelector("#tm-seed").value);
    show("trader-timemachine");
  });
}

async function renderTraderRisk() {
  const data = await getJson("/api/trader-risk");
  const assessment = data.assessment;
  const rows = assessment?.results ?? [];
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Pre-trade gate, not execution</p>
    <h2>Trader risk</h2>
    <p>Checks proposed orders against the configured limits. A PASS is not a recommendation or authorization. This page cannot approve, submit, or execute an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${assessment ? `<p>PASS ${escapeText(String(assessment.pass))}. BLOCK ${escapeText(String(assessment.block))}. Assessed ${escapeText(assessment.checked_at ?? assessment.now_new_york)}.</p>
    <p>Daily risk ${escapeText(String(assessment.today?.loss_at_risk ?? "n/a"))}. Trades placed ${escapeText(String(assessment.today?.entries_placed ?? "n/a"))}. Orders placed ${escapeText(String(assessment.today?.orders_placed ?? "n/a"))}.</p>
    ${(assessment.warnings ?? []).map((line) => `<p>Warning: ${escapeText(line)}</p>`).join("")}
    ${rows.map((row) => `<article>
      <p><strong>${escapeText(row.verdict)}</strong> #${escapeText(String(row.index))} ${escapeText(row.side)} ${escapeText(row.symbol)} ${escapeText(row.amount)}, ${escapeText(row.kind)}</p>
      <p>Value ${escapeText(String(row.value_usd ?? "n/a"))}. Entry ${escapeText(String(row.entry_ref ?? "n/a"))} (${escapeText(row.entry_ref_from ?? "n/a")}). Stop ${escapeText(String(row.stop ?? "n/a"))}. Target ${escapeText(String(row.target ?? "n/a"))}.</p>
      <p>Risk a share ${escapeText(String(row.risk_per_share ?? "n/a"))}. Max loss ${escapeText(String(row.max_loss ?? "n/a"))}. Reward:risk ${escapeText(String(row.reward_risk ?? "n/a"))}. Fingerprint ${escapeText(row.fingerprint)}.</p>
      ${(row.reasons ?? []).map((line) => `<p>Block: ${escapeText(line)}</p>`).join("")}
      ${(row.warnings ?? []).map((line) => `<p>Warning: ${escapeText(line)}</p>`).join("")}
    </article>`).join("")}` : "<p>No risk assessment yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}.</p>
  </section>`;
}

async function renderTraderIntegration() {
  const data = await getJson("/api/trader-integration");
  const result = data.result;
  const candidates = result?.candidates ?? [];
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Pipeline check, not execution</p>
    <h2>Trader integration</h2>
    <p>Shows the last Scanner to Risk handoff. A Risk PASS is not authorization. This page cannot approve, submit, or execute an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${result ? `<p>Status ${escapeText(result.status)}. Date ${escapeText(result.date)}. Assessed ${escapeText(result.checked_at)} (${escapeText(result.now_new_york)} New York).</p>
    ${result.reason ? `<p>Reason: ${escapeText(result.reason)}</p>` : ""}
    ${data.bindingReason && !data.bindingOk ? `<p>Handoff: ${escapeText(data.bindingReason)}</p>` : "<p>Handoff: saved verdicts still match the current plan and order.</p>"}
    ${candidates.map((candidate) => `<article>
      <p><strong>${escapeText(candidate.symbol || "(none)")}</strong> ${escapeText(candidate.date ?? "")} ${escapeText(candidate.status)}${candidate.stoppedAt ? ` at ${escapeText(candidate.stoppedAt)}` : ""}</p>
      ${candidate.reason ? `<p>Block: ${escapeText(candidate.reason)}</p>` : ""}
      <p>Plan fingerprint ${escapeText(candidate.planFingerprint ?? "n/a")}. Order fingerprint ${escapeText(candidate.orderFingerprint ?? "n/a")}.</p>
      ${(candidate.stages ?? []).map((stage) => `<p>${escapeText(stage.name)}: ${escapeText(stage.status)}. Freshness ${escapeText(stage.freshness ?? "n/a")}. Data ${escapeText(stage.dataTimestamp ?? "n/a")}. Input ${escapeText(stage.inputFile ?? "n/a")} from ${escapeText(stage.inputModule ?? "n/a")}. Output ${escapeText(stage.outputFile ?? "n/a")} to ${escapeText(stage.outputModule ?? "n/a")}.${stage.reason ? ` ${escapeText(stage.reason)}` : ""}</p>`).join("")}
    </article>`).join("")}` : "<p>No integration assessment yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}.</p>
  </section>`;
}

async function renderTraderPaperSim() {
  const data = await getJson("/api/trader-papersim");
  const state = data.state;
  const perf = data.performance;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">Internal simulation, not brokerage</p>
    <h2>Trader PaperSim</h2>
    <p>Simulated cash, fills, and P&amp;L only. These figures are not actual account balances or broker fills. A Risk PASS is not authorization. This page cannot approve, submit, or execute an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${state ? `<p>Simulated cash ${escapeText(String(state.cash))}. Equity ${escapeText(String(state.equity))}. Buying power ${escapeText(String(state.buying_power))}.</p>
    <p>Realized P&amp;L ${escapeText(String(state.realized_pnl))}. Unrealized P&amp;L ${escapeText(String(state.unrealized_pnl))}. Updated ${escapeText(state.updated_at)}.</p>
    <p>Provider ${escapeText(state.provider ?? "n/a")} / ${escapeText(state.feed ?? "n/a")}. Simulated ${String(state.simulated)}.</p>
    ${perf ? `<p>Trades ${escapeText(String(perf.total_trades))}. Win rate ${escapeText(perf.win_rate === null ? "n/a" : String(perf.win_rate))}. Profit factor ${escapeText(perf.profit_factor === null ? "n/a" : String(perf.profit_factor))}. Drawdown ${escapeText(String(perf.max_drawdown))}.</p>
    <p>Net P&amp;L ${escapeText(String(perf.net_pnl))}. Fees ${escapeText(String(perf.total_fees))}. Slippage ${escapeText(String(perf.total_slippage))}.</p>
    <p>${escapeText(perf.note)}</p>` : ""}
    <h3>Open positions</h3>
    ${(state.positions ?? []).map((pos) => `<p>${escapeText(pos.symbol)} ${escapeText(String(pos.qty))} @ ${escapeText(String(pos.avg_price))} mark ${escapeText(String(pos.mark ?? "n/a"))} unrealized ${escapeText(String(pos.unrealized_pnl ?? "n/a"))}</p>`).join("") || "<p>None.</p>"}
    <h3>Pending orders</h3>
    ${(state.pending ?? []).map((trade) => `<p>${escapeText(trade.id)} ${escapeText(trade.status)} ${escapeText(trade.symbol)} ${escapeText(String(trade.qty_filled))}/${escapeText(String(trade.qty_ordered))}</p>`).join("") || "<p>None.</p>"}
    <h3>Closed trades</h3>
    ${(state.closed ?? []).map((trade) => `<p>${escapeText(trade.id)} ${escapeText(trade.status)} ${escapeText(trade.symbol)} net ${escapeText(String(trade.net_pnl ?? "n/a"))} ${escapeText(trade.exit_reason ?? trade.reject_reason ?? "")}</p>`).join("") || "<p>None.</p>"}
    <h3>Simulated fills</h3>
    ${(state.ledger ?? []).flatMap((trade) => (trade.fills ?? []).map((fill) => `<p>${escapeText(trade.id)} ${escapeText(fill.kind)} simulated ${escapeText(String(fill.price))} market ${escapeText(String(fill.market_price))} qty ${escapeText(String(fill.qty))} at ${escapeText(fill.at)}</p>`)).join("") || "<p>None.</p>"}` : "<p>No PaperSim state yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}.</p>
  </section>`;
}

async function renderTraderPaperBroker() {
  const data = await getJson("/api/trader-paperbroker");
  const state = data.state;
  const account = state?.account;
  const orders = [...(state?.open_orders ?? []), ...(state?.recent_orders ?? []), ...(state?.ledger ?? [])];
  main.innerHTML = `<section class="card">
    <p class="eyebrow">ALPACA PAPER, not live trading</p>
    <h2>Trader PaperBroker</h2>
    <p>Read-only Alpaca paper account view. This is not a live brokerage account. A Risk PASS is not authorization. Paper submission stays disabled. This page cannot approve, submit, execute, cancel, or modify an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    <p>Environment ${escapeText(data.environment)}. Submission enabled ${String(data.submissionEnabled)}.</p>
    ${account ? `<p>Account status ${escapeText(account.status)}. Paper verified ${String(account.paper_verified)}. Account ${escapeText(account.account_number)}.</p>
    <p>Cash ${escapeText(String(account.cash))}. Buying power ${escapeText(String(account.buying_power))}. Equity ${escapeText(String(account.equity))}.</p>
    <p>Trading blocked ${String(account.trading_blocked)}. Account blocked ${String(account.account_blocked)}.</p>` : "<p>No verified paper account snapshot yet.</p>"}
    ${state ? `<p>Last successful synchronization ${escapeText(state.last_successful_sync ?? "n/a")}.</p>
    <h3>Open positions</h3>
    ${(state.positions ?? []).map((pos) => `<p>${escapeText(pos.symbol)} ${escapeText(String(pos.qty))} market value ${escapeText(String(pos.market_value))}</p>`).join("") || "<p>None.</p>"}
    <h3>Open orders</h3>
    ${(state.open_orders ?? []).map((order) => `<p>${escapeText(order.symbol)} ${escapeText(order.status)} ${escapeText(order.client_order_id ?? "")} filled ${escapeText(String(order.filled_qty ?? "n/a"))}/${escapeText(String(order.qty ?? "n/a"))}</p>`).join("") || "<p>None.</p>"}
    <h3>Filled orders</h3>
    ${orders.filter((order) => order.status === "FILLED").map((order) => `<p>${escapeText(order.symbol)} FILLED ${escapeText(String(order.filled_qty ?? "n/a"))} @ ${escapeText(String(order.filled_avg_price ?? "n/a"))}</p>`).join("") || "<p>None.</p>"}
    <h3>Partial fills</h3>
    ${orders.filter((order) => order.status === "PARTIALLY_FILLED").map((order) => `<p>${escapeText(order.symbol)} PARTIALLY_FILLED ${escapeText(String(order.filled_qty ?? "n/a"))}/${escapeText(String(order.qty ?? "n/a"))}</p>`).join("") || "<p>None.</p>"}
    <h3>Rejected orders</h3>
    ${orders.filter((order) => order.status === "REJECTED").map((order) => `<p>${escapeText(order.symbol)} REJECTED ${escapeText(order.client_order_id ?? "")}</p>`).join("") || "<p>None.</p>"}
    <h3>Reconciliation discrepancies</h3>
    ${(state.discrepancies ?? []).map((item) => `<p>${escapeText(item.kind)}: ${escapeText(item.detail)}</p>`).join("") || "<p>None.</p>"}` : "<p>No PaperBroker state yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}.</p>
  </section>`;
}

async function renderTraderPaperValidation() {
  const data = await getJson("/api/trader-papervalidation");
  const state = data.state;
  const account = state?.account;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">ALPACA PAPER dry-run, not authorization</p>
    <h2>Trader PaperValidation</h2>
    <p>Read-only paper-account verification and pipeline dry-run. A DRY_RUN_PASS is not an order approval. This page cannot approve, submit, execute, cancel, or modify an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    ${state ? `<p>Verdict ${escapeText(state.verdict)}. ${escapeText(state.reason ?? "Dry-run checks passed. This is not authorization.")}</p>
    <p>Paper verified ${String(state.paper_verified)}. Fresh snapshot ${String(state.snapshot_fresh)}. Environment ${escapeText(state.environment ?? "n/a")}.</p>
    ${account ? `<p>Account status ${escapeText(account.status)}. Account ${escapeText(account.account_number)}.</p>
    <p>Cash ${escapeText(String(account.cash))}. Equity ${escapeText(String(account.equity))}. Buying power ${escapeText(String(account.buying_power))}.</p>` : "<p>No fresh paper account snapshot.</p>"}
    <p>Reconciliation ${escapeText(state.reconciliation_status)}. Last successful synchronization ${escapeText(state.last_successful_sync ?? "n/a")}.</p>
    <h3>Open positions</h3>
    ${(state.positions ?? []).map((pos) => `<p>${escapeText(pos.symbol)} ${escapeText(String(pos.qty))}</p>`).join("") || "<p>None.</p>"}
    <h3>Open orders</h3>
    ${(state.open_orders ?? []).map((order) => `<p>${escapeText(order.symbol)} ${escapeText(order.status)} ${escapeText(order.client_order_id ?? "")}</p>`).join("") || "<p>None.</p>"}
    <h3>Pipeline stages</h3>
    ${(state.stages ?? []).map((item) => `<p>${escapeText(item.name)}: ${escapeText(item.status)}${item.reason ? ` — ${escapeText(item.reason)}` : ""}</p>`).join("")}
    <h3>Discrepancies</h3>
    ${(state.discrepancies ?? []).map((item) => `<p>${escapeText(item.kind)}: ${escapeText(item.detail)}</p>`).join("") || "<p>None.</p>"}` : "<p>No PaperValidation state yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}. Submission enabled ${String(data.submissionEnabled)}.</p>
  </section>`;
}

async function renderTraderPaperReadiness() {
  const data = await getJson("/api/trader-paperreadiness");
  const state = data.state;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">ALPACA PAPER readiness, not authorization</p>
    <h2>Trader PaperReadiness</h2>
    <p>Read-only readiness gate for a genuine Alpaca Paper candidate. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not permission to submit. This page cannot approve, submit, execute, cancel, or modify an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    <p>Budget ${escapeText(data.budgetStatus)}. Allocation ${escapeText(String(data.configuredAllocation ?? "unset"))}. Remaining ${escapeText(String(data.remainingAllocation ?? "n/a"))}. Cash buffer ${escapeText(String(data.cashBuffer ?? "n/a"))}. Max loss ${escapeText(String(data.maxLossPerTrade ?? "unset"))}.</p>
    <p>Max order ${escapeText(String(data.maxOrderUsd ?? "unset"))}. Max position ${escapeText(String(data.maxPositionPct ?? "unset"))}%. Daily loss ${escapeText(String(data.maxDailyLossUsd ?? "unset"))}. Max trades/day ${escapeText(String(data.maxTradesPerDay ?? "unset"))}. Max concurrent ${escapeText(String(data.maxConcurrentPositions ?? "unset"))}. Min reward:risk ${escapeText(String(data.minRewardRisk ?? "unset"))}. Allowed symbols ${escapeText(String(data.allowedSymbolCount ?? "unset"))}.</p>
    ${state ? `<p>Verdict ${escapeText(state.verdict)}. ${escapeText(state.reason ?? "Readiness checks passed. This is not authorization.")}</p>
    <p>Provider ${escapeText(state.market_data.provider)}. Feed ${escapeText(state.market_data.feed ?? "n/a")}. Credential source ${escapeText(data.credentialSource)}. Live evaluation ${String(state.live_evaluation)}.</p>
    <p>Historical coverage ${escapeText(String(state.market_data.symbols_with_candles))}/${escapeText(String(state.market_data.symbols_requested))} symbols. Completed candles ${escapeText(String(state.market_data.completed_candle_count))}. Latest ${escapeText(state.market_data.latest_completed_candle_utc ?? "n/a")}. Freshness ${escapeText(state.market_data.freshness)}.</p>
    <h3>Data-quality checks</h3>
    ${(state.market_data.checks ?? []).map((item) => `<p>${escapeText(item.name)}: ${item.ok ? "passed" : "blocked"}${item.detail ? ` — ${escapeText(item.detail)}` : ""}</p>`).join("")}
    <p>Scanner ${escapeText(state.scanner?.scanStatus ?? "n/a")}. Symbols scanned ${escapeText(String(state.scanner?.symbolsScanned ?? 0))}. Setups ${escapeText(String(state.scanner?.validSetups ?? 0))}. Candidate ${escapeText(state.scanner?.results?.[0]?.symbol ?? (state.verdict === "NO_CANDIDATE" ? "NO_CANDIDATE" : "n/a"))}.</p>
    <p>Paper snapshot ${escapeText(state.account_snapshot_utc ?? "n/a")}. Cash ${escapeText(String(state.cash ?? "n/a"))}. Equity ${escapeText(String(state.equity ?? "n/a"))}. Buying power ${escapeText(String(state.buying_power ?? "n/a"))}. Exposure ${escapeText(String(state.existing_exposure ?? "n/a"))}. Positions ${escapeText(String(state.positions_count))}. Open orders ${escapeText(String(state.open_orders_count))}.</p>
    <p>Risk ${escapeText(state.stages.find((item) => item.name === "risk")?.status ?? "n/a")}. Buying-power check ${escapeText(state.stages.find((item) => item.name === "buying_power")?.status ?? "n/a")}.</p>
    <h3>Pipeline stages</h3>
    ${(state.stages ?? []).map((item) => `<p>${escapeText(item.name)}: ${escapeText(item.status)}${item.reason ? ` — ${escapeText(item.reason)}` : ""}</p>`).join("")}
    <h3>Blockers</h3>
    ${(state.blockers ?? []).map((item) => `<p>${escapeText(item)}</p>`).join("") || "<p>None.</p>"}` : "<p>No PaperReadiness state yet.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}. Submission enabled ${String(data.submissionEnabled)}.</p>
  </section>`;
}

async function renderTraderPaperBudget() {
  const data = await getJson("/api/trader-paperbudget");
  const state = data.state;
  const inspection = data.inspection;
  const config = state?.config ?? inspection?.config;
  const reconciliation = state?.reconciliation;
  main.innerHTML = `<section class="card">
    <p class="eyebrow">ALPACA PAPER budget, not authorization</p>
    <h2>Trader PaperBudget</h2>
    <p>Read-only paper allocation view. Missing budget values are not filled in. The full paper account balance is never assumed. This page cannot approve, submit, execute, cancel, or modify an order.</p>
    ${data.error ? `<p class="error">${escapeText(data.error)}</p>` : ""}
    <p>Configuration status ${escapeText(state?.status ?? inspection?.status ?? "MISSING")}.</p>
    <p>Configured allocation ${escapeText(String(config?.budget ?? "unset"))}. Remaining allocation ${escapeText(String(reconciliation?.remaining_allocation ?? "n/a"))}.</p>
    <p>Maximum loss per trade ${escapeText(String(config?.max_loss_per_trade_usd ?? "unset"))}. Cash buffer ${escapeText(String(config?.cash_buffer_pct ?? "unset"))}%.</p>
    <p>Buying power ${escapeText(String(reconciliation?.buying_power ?? "n/a"))}. Max daily loss ${escapeText(String(config?.max_daily_loss_usd ?? "unset"))}. Max concurrent positions ${escapeText(String(config?.max_concurrent_positions ?? "unset"))}.</p>
    <h3>Missing fields</h3>
    ${(state?.missing ?? inspection?.missing ?? []).map((item) => `<p>${escapeText(item)}</p>`).join("") || "<p>None.</p>"}
    <h3>Blockers</h3>
    ${(state?.blockers ?? inspection?.blockers ?? []).map((item) => `<p>${escapeText(item)}</p>`).join("") || "<p>None.</p>"}
    <p class="muted">${escapeText(data.note)}</p>
    <p>Orders ${String(data.ordersEnabled)}. Execution ${String(data.executionAvailable)}. Live ${String(data.liveTrading)}. Order authorized ${String(data.orderAuthorized)}. Submission enabled ${String(data.submissionEnabled)}.</p>
  </section>`;
}

async function renderDemoSignal() {
  const data = await getJson("/api/demo-signal");
  const candidate = data.candidate;
  const decisions = candidate
    ? `<h3>H1 decisions</h3>${table(candidate.h1Decisions.map((item) => [item.id, item.decision]), ["Strategy", "Decision"])}
       <h3>H4 decisions</h3>${table(candidate.h4Decisions.map((item) => [item.id, item.decision]), ["Strategy", "Decision"])}`
    : "<p>No BUY or SELL candidate. The evaluator has not produced one.</p>";
  const candidateText = candidate
    ? `${candidate.consensus}. ${candidate.instrument}. ${candidate.timeframeContext}. H1 ${candidate.h1OpenUtc} to ${candidate.h1CloseUtc}, OHLC ${candidate.h1.open} / ${candidate.h1.high} / ${candidate.h1.low} / ${candidate.h1.close}. H4 ${candidate.h4OpenUtc} to ${candidate.h4CloseUtc}, OHLC ${candidate.h4.open} / ${candidate.h4.high} / ${candidate.h4.low} / ${candidate.h4.close}. Provenance ${candidate.provenance.environment} ${candidate.provenance.offerSide}, H1 ${candidate.provenance.h1Origin}, H4 ${candidate.provenance.h4Origin}. Fingerprint ${candidate.accountFingerprintMasked}. Signal ${candidate.signalEventUtc}. Evidence ${candidate.evidenceReference}.`
    : "None.";
  main.innerHTML = `<section class="card">
    <h2>DEMO signal</h2>
    <p class="state ${toneClass(data.panelState)}">${escapeText(data.panelState)}</p>
    <p>${escapeText(data.detail)}. Consensus ${escapeText(data.consensus === null ? "none" : data.consensus)}. This chart is not the historical CSV page.</p>
    <p>Environment verified ${String(data.environmentVerified)}. Fingerprint ${escapeText(data.accountFingerprintMasked === null ? "unavailable" : data.accountFingerprintMasked)}.</p>
    <p>H1 accepted ${data.h1AcceptedCount}. Latest open ${escapeText(data.h1LatestOpenUtc === null ? "unavailable" : data.h1LatestOpenUtc)}. Epoch ${escapeText(data.h1EpochId === null ? "none" : data.h1EpochId)}.</p>
    <p>H4 accepted ${data.h4AcceptedCount}. Latest open ${escapeText(data.h4LatestOpenUtc === null ? "unavailable" : data.h4LatestOpenUtc)}. Epoch ${escapeText(data.h4EpochId === null ? "none" : data.h4EpochId)}.</p>
    <p>Continuity ${escapeText(data.continuityStatus)}. Last accepted ${escapeText(data.lastAcceptedAtUtc === null ? "unavailable" : data.lastAcceptedAtUtc)}. Warm-up eligible ${String(data.warmupEligible)}.</p>
    <p>Last rejection ${data.lastRejected === null ? "unavailable" : escapeText(`${data.lastRejected.reason} ${data.lastRejected.timeframe ?? ""} ${data.lastRejected.timeMs ?? ""}`)}. Rejection log ${escapeText(data.rejectionLog)}.</p>
    <p>Hourly status ${escapeText(data.hourlyStatus === null ? "none" : data.hourlyStatus)}. Four-hour status ${escapeText(data.fourHourStatus === null ? "none" : data.fourHourStatus)}.</p>
    <h3>Candidate</h3>
    <p>${escapeText(candidateText)}</p>
    ${decisions}
    <p>Orders are off. ${escapeText(data.orderSubmission)}. Execution ${String(data.executionAvailable)}. This page cannot submit, modify, or close an order.</p>
    <button id="demo-signal-refresh" type="button">Refresh</button>
  </section>`;
  document.querySelector("#demo-signal-refresh").addEventListener("click", () => {
    show("demo-signal");
  });
}

async function renderSettings() {
  const data = await getJson("/api/settings");
  const preferred = localStorage.getItem("tradexa.timeframe") || "H1";
  main.innerHTML = `<section class="ops">
    <div class="section-head"><div><p class="eyebrow">Settings</p><h2>Local configuration</h2></div></div>
    <section class="card"><h2>Market data</h2>
    <p>Symbol ${escapeText(data.symbol)}. Data mode ${escapeText(data.dataMode)}.</p>
    <label>Preferred timeframe <select id="preferred">${data.timeframes.map((item) => `<option ${item === preferred ? "selected" : ""}>${item}</option>`).join("")}</select></label>
    <p>Live quote: ${escapeText(data.liveQuoteStatus)}. Configured feed: ${data.liveQuoteConfigured ? "yes" : "no"}.</p>
    </section>
    <section class="card"><h2>Strategy and assessment</h2>
    <p>AI provider configured: ${data.aiConfigured ? "yes" : "no"}${data.aiModel ? `, model ${escapeText(data.aiModel)}` : ""}. A configured provider is not a passed assessment. Schema acceptance is shown only on a stored decision.</p>
    </section>
    <section class="card"><h2>Connection</h2>
    <label>Dashboard token <input id="dashboard-token" type="password" autocomplete="off" placeholder="Session only"></label>
      <p id="token-status" class="muted"></p>
    <p class="muted">The token is kept in sessionStorage for this tab only. It is not written to localStorage or the server. API keys are not shown. Real-money trading cannot be enabled here.</p>
    </section>
  </section>`;
  const tokenInput = document.querySelector("#dashboard-token");
  const tokenStatus = document.querySelector("#token-status");
  const showTokenStatus = (saved) => {
    tokenStatus.textContent = saved ? "A token is saved for this browser tab. It is not displayed." : "No token is saved for this browser tab.";
  };
  tokenInput.value = sessionStorage.getItem("tradexa.dashboardToken") || "";
  showTokenStatus(tokenInput.value.trim().length > 0);
  const saveToken = async () => {
    const value = tokenInput.value.trim().replace(/^bearer\s+/i, "");
    if (value.length === 0) {
      sessionStorage.removeItem("tradexa.dashboardToken");
      showTokenStatus(false);
      return;
    }
    sessionStorage.setItem("tradexa.dashboardToken", value);
    const response = await fetch("/api/decisions", { headers: { authorization: `Bearer ${value}` } });
    showTokenStatus(response.ok);
    tokenStatus.textContent = response.ok
      ? "Decision history accepted the token saved for this tab. The token is not displayed."
      : "The saved token was rejected by decision history. Paste the full dashboard token. No order was sent.";
  };
  tokenInput.addEventListener("change", () => { saveToken(); });
  document.querySelector("#preferred").addEventListener("change", (event) => {
    localStorage.setItem("tradexa.timeframe", event.target.value);
  });
}

function num(value, digits) {
  return typeof value === "number" ? value.toFixed(digits) : "n/a";
}

function money(value) {
  return typeof value === "number" ? value.toFixed(2) : "n/a";
}

function utcDay(timeMs) {
  return new Date(timeMs).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function zones(items) {
  if (!items || items.length === 0) return "none in the latest section";
  return items.slice(0, 2).map((item) => `${item.lower.toFixed(5)}–${item.upper.toFixed(5)}`).join(", ");
}

function quoteText(data) {
  const quote = data.liveQuote;
  const candle = data.lastCandleTimeMs === null ? "unavailable" : stamp(data.lastCandleTimeMs);
  const historical = `${data.dataMode}. ${data.dataSource} Last H1 candle open: ${candle}.`;
  if (!quote || quote.status !== "accepted") {
    return `${historical} Live quote: ${quote?.status ?? "unavailable"}. No bid or ask is shown.`;
  }
  return `${historical} Live ${quote.name} bid ${quote.bid} ask ${quote.ask} spread ${Number(quote.spreadPips).toFixed(1)} pips at ${stamp(quote.quotedAtMs)}.`;
}

function card(title, text, hint) {
  const tone = toneClass(text);
  return `<article class="card${tone ? ` ${tone}` : ""}"${hint ? ` title="${escapeText(hint)}"` : ""}><h2>${escapeText(title)}</h2><p class="${tone}">${escapeText(text)}</p></article>`;
}

function toneClass(value) {
  const text = String(value).trim();
  if (text === "BUY") return "tone-buy";
  if (text === "SELL" || text === "DISCONNECTED" || text === "CONTINUITY_FAILURE") return "tone-sell";
  if (text === "DATA_GAP" || text === "STALE_HEARTBEAT") return "tone-warn";
  if (text === "COLLECTING" || text === "CONNECTED" || text === "connected" || text === "alive" || text === "ok" || text === "current") return "tone-info";
  return "";
}

function table(rows, headers) {
  if (rows.length === 0) return "<p class='muted'>No rows.</p>";
  return `<div class="table-wrap"><table><thead><tr>${headers.map((item) => `<th>${escapeText(item)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => {
    const tone = toneClass(cell);
    return `<td${tone ? ` class="${tone}"` : ""}>${escapeText(String(cell))}</td>`;
  }).join("")}</tr>`).join("")}</tbody></table></div>`;
}

async function getJson(path, authenticated = false) {
  const headers = {};
  if (authenticated) {
    const token = sessionStorage.getItem("tradexa.dashboardToken");
    if (token) headers.authorization = `Bearer ${token}`;
  }
  const response = await fetch(path, { headers });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

function stamp(timeMs) {
  return new Date(timeMs).toISOString().replace(".000Z", " UTC").replace("T", " ");
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
