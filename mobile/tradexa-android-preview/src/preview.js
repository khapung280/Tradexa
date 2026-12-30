const MOCK = {
  source: "MOCK PREVIEW",
  overall: "COLLECTING",
  evidence: "Process yes. Broker yes. Heartbeat yes. Collection yes. Continuity no.",
  heartbeatAt: "2026-12-03T12:00:00Z",
  serverTime: "MOCK server timestamp",
  h1: "Mock stored count. Not a live API value.",
  h4: "Mock stored count. Not a live API value.",
  latest: "2026-12-03T12:00:00Z",
  cards: [
    ["collector", "DEMO Collector Node", "HEALTHY", "Process alive. Run MOCK-RUN. A visible process is not a broker connection."],
    ["java", "Java JForex adapter", "HEALTHY", "Adapter process alive. Java running without the collector is not a connected broker."],
    ["broker", "DEMO broker connection", "HEALTHY", "Logged connection connected. Used only while the collector process is alive."],
    ["heartbeat", "Collector heartbeat", "HEALTHY", "Heartbeat current. Age 10s at the mock server clock."],
    ["supervisor", "Windows Supervisor", "HEALTHY", "Process stopped. A stopped supervisor between checks is normal."],
    ["task", "Windows Scheduled Task", "HEALTHY", "Task ready. Registered true."],
    ["api", "Dashboard API", "HEALTHY", "API ok. This preview did not call the dashboard."],
    ["h1", "H1 collection", "DATA_GAP", "Continuity gap. Mock only. Not a live count."],
    ["h4", "H4 collection", "COLLECTING", "Continuity contiguous. Mock only. Not a live count."],
    ["tailscale", "Tailscale reachability", "STATUS_UNAVAILABLE", "Preview data. The dashboard URL was not requested."],
  ],
  alerts: [
    ["connection", "Mock connection check. Nothing was sent to the dashboard."],
    ["sync", "Mock operations read. Not a live collector result."],
  ],
};

const states = {
  ready: MOCK,
  empty: null,
  stale: { ...MOCK, overall: "HEARTBEAT_STALE" },
  error: { error: "API timeout. Mock failure. The dashboard was not contacted." },
};

const app = document.querySelector("#app");
const preview = {
  section: "home",
  detail: null,
  mode: "ready",
  refreshSeconds: 15,
  refreshedAt: "not yet",
  url: "",
  notice: "Preview only. Nothing is sent to the dashboard.",
};

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (action === "nav") {
    preview.section = target.dataset.section;
    preview.detail = null;
  }
  if (action === "detail") preview.detail = target.dataset.id;
  if (action === "back") preview.detail = null;
  if (action === "refresh") preview.refreshedAt = new Date().toLocaleTimeString();
  if (action === "mode") preview.mode = target.dataset.mode;
  if (action === "interval") preview.refreshSeconds = Number(target.dataset.seconds);
  if (action === "setup") preview.section = "setup";
  if (action === "local-test") preview.notice = "Local test recorded in this preview. Firebase is NOT_CONFIGURED. No push was sent.";
  if (action === "copy-report") preview.notice = "Sanitized summary copied in this preview. Bearer tokens and private keys are removed. Nothing was uploaded.";
  if (action === "save") {
    const url = document.querySelector("#base-url").value.trim();
    preview.url = url;
    preview.notice = url
      ? "Preview only. The URL was kept in this page and was not sent to the dashboard."
      : "Enter a base URL. This preview still will not contact the dashboard.";
  }
  render();
});

render();

function render() {
  if (!document.querySelector(".stage")) {
    app.innerHTML = `<div class="studio">
      <aside class="side">
        <h1>Tradexa Android preview</h1>
        <p class="banner">MOCK PREVIEW. This is not the live DEMO dashboard and it does not control the collector.</p>
        <p class="muted">Hot reload watches this folder. Port 5173 only.</p>
        <div class="row">
          ${["ready", "empty", "stale", "error"].map((mode) => `<button data-action="mode" data-mode="${mode}">${mode}</button>`).join("")}
        </div>
      </aside>
      <main class="stage"></main>
    </div>`;
  }
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === preview.mode);
  });
  document.querySelector(".stage").innerHTML = phone();
}

function phone() {
  return `<section class="phone" aria-label="Phone preview">
    <div class="screen">${screen()}</div>
    <nav class="nav">
      ${navButton("home", "Home")}
      ${navButton("health", "Health")}
      ${navButton("candles", "Candles")}
      ${navButton("collector", "Collector")}
      ${navButton("alerts", "Alerts")}
      ${navButton("settings", "Settings")}
    </nav>
  </section>`;
}

function navButton(section, label) {
  return `<button data-action="nav" data-section="${section}" class="${preview.section === section ? "active" : ""}">${label}</button>`;
}

function screen() {
  if (preview.section === "setup") return setup();
  if (preview.detail) return detail(preview.detail);
  if (preview.section === "home") return home();
  if (preview.section === "health") return health();
  if (preview.section === "candles") return candles();
  if (preview.section === "collector") return collector();
  if (preview.section === "diagnostics") return diagnostics();
  if (preview.section === "signals") return signals();
  if (preview.section === "alerts") return alerts();
  return settings();
}

function home() {
  const data = states[preview.mode];
  if (preview.mode === "empty") return `<h2 class="page">Home</h2><p class="mock">MOCK PREVIEW</p><p class="muted">No dashboard URL is saved. Open Settings and test a connection.</p>`;
  if (preview.mode === "error") return `<h2 class="page">Home</h2><p class="mock">MOCK PREVIEW</p><p class="API_UNREACHABLE">${data.error}</p>`;
  const stale = preview.mode === "stale" ? `<p class="HEARTBEAT_STALE">Showing the last mock read. Not a live refresh.</p>` : "";
  return `<h2 class="page">Home</h2>
    <p class="mock">MOCK PREVIEW. Not real API data.</p>
    ${stale}
    <p class="muted">Last phone refresh ${preview.refreshedAt}. Server timestamp ${data.serverTime}.</p>
    ${card("Overall health", data.overall)}
    <p class="muted">${data.evidence}</p>
    ${data.cards.slice(0, 4).map(([id, title, state]) => `<button data-action="detail" data-id="${id}">${title}: ${state}</button>`).join("")}
    ${card("Latest heartbeat", data.heartbeatAt)}
    ${card("H1", data.h1)}
    ${card("H4", data.h4)}
    ${card("Latest accepted candle", data.latest)}
    <button data-action="nav" data-section="diagnostics">RUN SYSTEM DIAGNOSTICS</button>
    <button data-action="nav" data-section="signals">Signal alerts</button>
    <button data-action="refresh">Refresh</button>`;
}

function candles() {
  if (preview.mode === "empty" || preview.mode === "error") {
    return `<h2 class="page">Candle progress</h2><p class="mock">MOCK PREVIEW</p><p class="muted">${preview.mode === "empty" ? "No mock operations are loaded." : states.error.error}</p><p>SCHEDULE UNAVAILABLE</p>`;
  }
  const stale = preview.mode === "stale" ? `<p class="HEARTBEAT_STALE">This countdown uses a cached schedule. The dashboard was not contacted.</p>` : "";
  const now = Date.now();
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kathmandu", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }).format(now);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kathmandu", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(now);
  const utc = new Date(now).toISOString();
  return `<h2 class="page">Candle progress</h2>
    <p class="mock">MOCK PREVIEW. These counts are not the live API and are not 63/200 or 16/200.</p>
    ${stale}
    ${card("Nepal Time", `${clock}\n${date}`)}
    ${card("UTC", utc)}
    ${panel("H1", 12, 40, 52, "e-mock-h1", "2026-12-03T09:00:00Z", "2026-12-03T10:00:00Z", 3_600_000, "gap")}
    ${panel("H4", 8, 20, 28, "e-mock-h4", "2026-12-03T04:00:00Z", "2026-12-03T08:00:00Z", 14_400_000, "contiguous")}
    <p class="muted">Archived candles stay out of the active warmup count. A countdown is an expected close, not a collected candle.</p>`;
}

function panel(label, active, archived, stored, epoch, open, accepted, duration, continuity) {
  const boundary = boundaryFrom(Date.parse(open), duration, Date.now());
  const remaining = 200 - active;
  const width = Math.round((active / 200) * 100);
  return `<article class="card"><h2>${label} ${active} / 200</h2>
    <div class="bar"><span style="width:${width}%"></span></div>
    <p>Remaining ${remaining}</p>
    <p class="muted">Stored ${stored}</p>
    <p class="muted">Archived ${archived}</p>
    <p>Active epoch ${epoch}</p>
    <p>Continuity ${continuity}</p>
    <p>Current open ${npt(boundary.open)}</p>
    <p>Expected close ${npt(boundary.close)}</p>
    <p>Countdown ${countdown(boundary.close - Date.now())}</p>
    <p>Next open ${npt(boundary.close)}</p>
    <p>Collector acceptance ${npt(Date.parse(accepted))}</p>
    <p class="muted">Persistence confirmation is not a separate mock field. The acceptance time is the stored record time.</p>
    <p class="muted">Latest completed candle is in the accepted mock set. The countdown is the next expected close, not a collected candle.</p>
  </article>`;
}

function boundaryFrom(anchor, duration, now) {
  const phase = ((anchor % duration) + duration) % duration;
  const into = (((now - phase) % duration) + duration) % duration;
  const open = now - into;
  return { open, close: open + duration };
}

function npt(ms) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(ms));
  return `${parts.replace(",", "")} NPT`;
}

function countdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

setInterval(() => {
  if (preview.section === "candles") render();
}, 1000);

function signals() {
  return `<h2 class="page">Signal alerts</h2>
    <p class="mock">MOCK PREVIEW. This is not a live signal and no order was sent.</p>
    ${card("BUY", "EURUSD\nCreated 2026-12-03T12:00:00Z\nAgreement BUY CANDIDATE / H1_H4\nH1 epoch e-mock-h1\nH4 epoch e-mock-h4\nEvent H1:e-mock-h1:1000;H4:e-mock-h4:2000\nValidation BUY_CANDIDATE")}
    ${card("Push", "NOT_CONFIGURED. No push was sent.")}
    <p class="muted">Orders, authorization, execution, manual demo execution, and live trading stay off.</p>`;
}

function diagnostics() {
  const offline = preview.mode === "error" || preview.mode === "empty";
  if (offline) {
    return `<h2 class="page">Diagnostics</h2>
      <p class="mock">MOCK PREVIEW. No bundle was uploaded.</p>
      <button data-action="nav" data-section="diagnostics">RUN SYSTEM DIAGNOSTICS</button>
      ${card("Dashboard API ERROR", "The dashboard API did not return a diagnostic payload. No component state was invented.")}
      ${card("Collector NOT_AVAILABLE", "No operations payload was returned.")}`;
  }
  return `<h2 class="page">Diagnostics</h2>
    <p class="mock">MOCK PREVIEW. Source GET /api/operations. This page did not call it. Nothing was uploaded.</p>
    <button data-action="copy-report">Copy summary</button>
    ${card("Collector HEALTHY", "Verified: process alive. Possible cause: none indicated. Next check: watch the heartbeat.")}
    ${card("Java adapter HEALTHY", "Verified: adapter alive with the collector.")}
    ${card("Heartbeat WARNING", "Verified: process alive and beat older than 90 seconds. Possible cause: the process is still running. Next check: read operations again.")}
    ${card("Rejection log WARNING", "A missing log is not zero rejections.")}
    ${card("Ownership UNKNOWN", "Cause not confirmed — process ownership requires inspection.")}
    <p class="muted">Incident history is stored separately from the current findings.</p>
    <p class="muted">${escapeHtml(preview.notice)}</p>`;
}

function collector() {
  return `<h2 class="page">Collector operations</h2>
    <p class="mock">MOCK PREVIEW. No resume or stop was sent.</p>
    ${card("Collector", "stopped")}
    ${card("Java adapter", "stopped")}
    ${card("Supervisor", "stopped. Task ready.")}
    ${card("Run ID", "not verified")}
    ${card("Last heartbeat", "UNAVAILABLE")}
    ${card("Recovery", "COLLECTOR_STOPPED")}
    <p>Resume request</p>
    <button disabled>RESUME COLLECTOR</button>
    <p class="muted">Confirmation is required before a real request. This preview cannot submit one.</p>
    <p>Graceful stop</p>
    <button disabled>GRACEFUL STOP</button>
    <p class="muted">Graceful stop is unavailable. The supervisor has no durable stop request. No stop was requested.</p>
    <p class="muted">Collector recovery is not yet confirmed.</p>`;
}

function health() {
  const data = states[preview.mode];
  if (!data || preview.mode === "error") return `<h2 class="page">System health</h2><p class="mock">MOCK PREVIEW</p><p class="muted">${preview.mode === "empty" ? "No mock operations are loaded." : states.error.error}</p>`;
  return `<h2 class="page">System health</h2><p class="mock">MOCK PREVIEW. Not real API data.</p>
    ${data.cards.map(([id, title, state]) => `<button data-action="detail" data-id="${id}">${title}: ${state}</button>`).join("")}`;
}

function detail(id) {
  const cardData = MOCK.cards.find((item) => item[0] === id);
  if (!cardData) return `<button data-action="back">Back</button><p>No mock card.</p>`;
  return `<button data-action="back">Back</button>
    <h2 class="page">${cardData[1]}</h2>
    <p class="mock">MOCK PREVIEW</p>
    ${card("State", cardData[2])}
    ${card("Evidence", cardData[3])}
    ${card("Run", "MOCK-RUN")}`;
}

function alerts() {
  if (preview.mode === "empty") return `<h2 class="page">Alerts</h2><p class="mock">MOCK PREVIEW</p><p class="muted">No local alert history yet.</p>`;
  const cached = preview.mode === "stale" ? `<p class="HEARTBEAT_STALE">Cached local check. Not a Firebase message.</p>` : "";
  return `<h2 class="page">Alerts</h2><p class="mock">MOCK PREVIEW. Push status NOT_CONFIGURED. No push was sent.</p>
    ${cached}
    ${card("Push", "NOT_CONFIGURED")}
    ${card("Critical", "Collector stopped and broker connection lost stay enabled in this preview.")}
    ${card("Warning", "Heartbeat stale, continuity, and supervisor warnings stay enabled in this preview.")}
    ${card("Success", "Recovery and an existing signal stay enabled in this preview.")}
    ${card("Information", "A newly accepted candle stays enabled in this preview.")}
    <button data-action="local-test">Send local test notification</button>
    <p class="muted">${escapeHtml(preview.notice)}</p>
    ${MOCK.alerts.map(([category, message]) => card(category, message)).join("")}`;
}

function settings() {
  return `<h2 class="page">Settings</h2>
    <p class="mock">MOCK PREVIEW</p>
    ${card("Version", "0.1.0 (1) debug-foundation")}
    ${card("Notifications", "Firebase Cloud Messaging is not configured in this preview.")}
    <p class="muted">Foreground refresh ${preview.refreshSeconds}s. Changing it stays in this preview.</p>
    <div class="row">
      ${[15, 30, 60].map((seconds) => `<button data-action="interval" data-seconds="${seconds}" class="${preview.refreshSeconds === seconds ? "active" : ""}">${seconds}s</button>`).join("")}
    </div>
    <button data-action="setup">Connection setup</button>
    <p class="muted">DEMO planning and testing only. Orders stay off. Resume is not sent.</p>`;
}

function setup() {
  return `<h2 class="page">Secure setup</h2>
    <p class="muted">Tailscale stays in the Tailscale app. This preview does not store a token and does not call the dashboard.</p>
    <label class="label">Tradexa base URL<input id="base-url" value="${escapeHtml(preview.url)}" placeholder="Enter a URL locally"></label>
    <label class="label">Dashboard bearer token<input type="password" value="" placeholder="Not saved in this preview"></label>
    <button data-action="save">Test connection and save</button>
    <p>${escapeHtml(preview.notice)}</p>
    <button data-action="nav" data-section="settings">Back to settings</button>`;
}

function card(title, value) {
  return `<article class="card"><h2>${escapeHtml(title)}</h2><p class="${escapeHtml(String(value))}">${escapeHtml(String(value))}</p></article>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
