import { candleSchedule, formatAgo, formatCountdown, formatNptClock, formatNptStamp, H1_DURATION_MS, H4_DURATION_MS, timeframeCollectionStatus } from "./marketClock.js";

const main = document.querySelector("#main");
const pages = {
  overview: renderOverview,
  market: renderMarket,
  decisions: renderDecisions,
  performance: renderPerformance,
  risk: renderRisk,
  settings: renderSettings,
  planning: renderPlanning,
  "demo-signal": renderDemoSignal,
};

let overviewTimer = null;
let clockTimer = null;
let overviewAbort = null;
let overviewCache = null;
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

function paintOverview(data, stale) {
  const safety = data.safety;
  main.innerHTML = `<div id="overview-root" class="ops">
    <div class="ops-toolbar">
      <p>${stale ? "Showing the last successful read. The latest refresh failed." : "Read-only operational view. Orders stay off."}</p>
      <button id="overview-refresh" type="button">Refresh</button>
    </div>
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
  const width = Math.max(0, Math.min(100, row.storedProgressPercent ?? 0));
  return `<article class="card"><h3>${label}</h3>
    <p class="metric">${row.stored} / ${row.required}</p>
    <p class="muted">All stored candles. This increases when a new candle is saved.</p>
    <div class="bar" title="${width}% of all stored candles toward 200"><span class="p${Math.round(width)}"></span></div>
    <p>${row.storedProgressPercent}% of 200 stored candles.</p>
    <p class="muted">Active epoch warmup ${row.accepted} / ${row.required}. Only this epoch is eligible for the strategy. Archived ${row.archived}. Distinct epochs ${row.epochCount}.</p>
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

async function renderMarket() {
  const preferred = localStorage.getItem("tradexa.timeframe") || "H1";
  main.innerHTML = `
    <section class="card">
      <label>Timeframe <select id="timeframe">${["M5", "M15", "M30", "H1", "H4", "D1"].map((item) => `<option ${item === preferred ? "selected" : ""}>${item}</option>`).join("")}</select></label>
      <p id="market-note" class="muted"></p>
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
  const data = await getJson("/api/decisions", true);
  if (data.decisions.length === 0) {
    main.innerHTML = "<section class='card'><h2>No stored decisions</h2><p>Run /decision EURUSD from Telegram, or a token-protected local assessment. A missing decision is not a trade.</p></section>";
    return;
  }
  main.innerHTML = data.decisions.map((item) => `<article class="card">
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
}

async function renderPerformance() {
  const data = await getJson("/api/performance");
  main.innerHTML = `<section class="card"><h2>Phase 8 historical simulations</h2><p>${escapeText(data.disclaimer)}</p><p class="muted">${data.rows.length} catalog rows. Window end is exclusive. These rows are not broker results.</p></section>` + table(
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
  main.innerHTML = `<section class="card"><h2>Risk limits</h2>
    <p>Max risk ${escapeText(data.maxRiskPercent)}%. Max lots ${escapeText(data.maxLots)}. Max user-reported daily loss ${escapeText(data.maxDailyLoss)}.</p>
    <p>${escapeText(data.killSwitch)}</p>
    <p>${escapeText(data.source)}</p>
    <p>Broker P/L: ${escapeText(data.brokerPnl)}. Account equity: ${escapeText(data.accountEquity)}. There is no account balance on this page.</p>
    <label>Chat id <input id="risk-chat" inputmode="numeric" autocomplete="off"></label>
    <button id="risk-load" type="button">Load user-reported status</button>
    <p id="risk-chat-result" class="muted"></p>
  </section>`;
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

async function renderPlanning() {
  const data = await getJson("/api/demo-planning");
  main.innerHTML = `<section class="card"><h2>Demo planning</h2>
    <p>${escapeText(data.labels.join(". "))}.</p>
    <p>Connection ${escapeText(data.connectionStatus)}. Account verification ${escapeText(data.accountVerificationStatus)}. Type ${escapeText(data.verifiedAccountType)}. Currency ${escapeText(data.accountCurrency)}. Account identity ${escapeText(data.accountIdentityStatus)}. The identifier is not displayed.</p>
    <p>Equity ${escapeText(data.equityFreshness)}.</p>
    <p>EURUSD ${escapeText(data.eurusdQuote)}. Freshness ${escapeText(data.eurusdQuoteFreshness)}. USDCHF ${escapeText(data.usdchfConversion)}. Freshness ${escapeText(data.usdchfQuoteFreshness)}. Risk budget ${escapeText(data.riskBudget)}. Size ${escapeText(data.positionSize)}.</p>
    <p>Estimated margin ${escapeText(data.estimatedMargin)}. Weekend margin ${escapeText(data.weekendMargin)}. Projected utilization ${escapeText(data.projectedUtilization)}.</p>
    <p>Preflight ${escapeText(data.preflightStatus)}. Preview ${escapeText(data.manualPreviewStatus)}. Strict preview usable ${String(data.strictPreviewSatisfied)}. Authorization ${escapeText(data.authorizationReadiness)}.</p>
    <p>User-reported JForex DEMO panel: ${escapeText(data.userReportedPreview.displayedAmount)} displayed units, CHF ${escapeText(String(data.userReportedPreview.normalRequiredMarginChf))} normal / CHF ${escapeText(String(data.userReportedPreview.weekendRequiredMarginChf))} weekend. Source ${escapeText(data.userReportedPreview.classification)}. Timestamp unavailable. Exact bid/ask unavailable. Not usable for the current preflight. Not broker-confirmed.</p>
    <p>Missing preview fields: ${escapeText((data.previewBlockers || []).join(", "))}.</p>
    <p>Readiness: engineering ${escapeText(data.readiness.engineering.status)}. Broker ${escapeText(data.readiness.broker.status)}. User decisions ${escapeText(data.readiness.userDecisions.status)}. Market ${escapeText(data.readiness.market.status)}.</p>
    <p>Missing user decisions: ${escapeText(Object.values(data.userDecisionMessages).join(" "))}</p>
    <p>DEMO PLANNING ONLY. NO ORDER SUBMISSION. LIVE TRADING UNAVAILABLE.</p>
    <p>Readiness state ${escapeText(data.signalReadiness.state)}. ${escapeText(data.signalReadiness.explanation)}</p>
    <p>Signal ${escapeText(data.strategyStatus)}. Fresh crossover ${String(data.signalReadiness.freshCrossover)}. Provenance ${escapeText(data.signalReadiness.signal === null ? "none" : data.signalReadiness.signal.source)}. A read-only preflight is ${data.signalReadiness.preflightAppropriate ? "allowed only as a separate read-only step" : "not requested"}.</p>
    <p>Strategy ${escapeText(data.strategyStatus)}. Latest closed H1 ${escapeText(data.lastReadOnlyObservation.hourlyClose)}. Latest closed H4 ${escapeText(data.lastReadOnlyObservation.fourHourClose)}. Execution ${escapeText(data.executionStatus)}. LIVE MODE unavailable.</p>
    <p>Emergency halt ${escapeText(data.emergencyHalt)}. User trading inputs ${escapeText(data.userTradingInputs)}. This margin observation does not authorize an order. The stored quote is not an authorization quote.</p>
    <p>Execution disabled. Manual demo execution ${String(data.manualDemoExecutionEnabled)}. Live trading ${String(data.liveTradingEnabled)}.</p>
    <p>Lifecycle ${escapeText(data.orderLifecycle)}. Failed gates: ${escapeText(data.failedGateReasons.join(", "))}.</p>
    <p>Orders are off. This page cannot submit, modify, or close an order.</p>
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
  main.innerHTML = `<section class="card"><h2>Local settings</h2>
    <p>Symbol ${escapeText(data.symbol)}. Data mode ${escapeText(data.dataMode)}.</p>
    <label>Preferred timeframe <select id="preferred">${data.timeframes.map((item) => `<option ${item === preferred ? "selected" : ""}>${item}</option>`).join("")}</select></label>
    <p>Live quote: ${escapeText(data.liveQuoteStatus)}. Configured feed: ${data.liveQuoteConfigured ? "yes" : "no"}.</p>
    <p>AI provider configured: ${data.aiConfigured ? "yes" : "no"}${data.aiModel ? `, model ${escapeText(data.aiModel)}` : ""}. A configured provider is not a passed assessment. Schema acceptance is shown only on a stored decision.</p>
    <label>Dashboard token <input id="dashboard-token" type="password" autocomplete="off" placeholder="Session only"></label>
    <p class="muted">The token is kept in sessionStorage for this tab only. It is not written to localStorage or the server. API keys are not shown. Real-money trading cannot be enabled here.</p>
  </section>`;
  const tokenInput = document.querySelector("#dashboard-token");
  tokenInput.value = sessionStorage.getItem("tradexa.dashboardToken") || "";
  tokenInput.addEventListener("change", () => {
    const value = tokenInput.value.trim();
    if (value.length === 0) {
      sessionStorage.removeItem("tradexa.dashboardToken");
    } else {
      sessionStorage.setItem("tradexa.dashboardToken", value);
    }
  });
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
