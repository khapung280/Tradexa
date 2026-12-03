/**
 * Windows Task Scheduler plan for the DEMO candle supervisor.
 * The plan carries paths and the Windows user id. It never carries credentials.
 */

export const SUPERVISOR_TASK_NAME = "TradexaDemoCollectorSupervisor";
export const SUPERVISOR_HOLD_NAME = "supervisor.hold.json";
export const SUPERVISOR_RETRY_INTERVAL = "PT5M";
export const SUPERVISOR_LOGON_DELAY = "PT1M";
export const SUPERVISOR_REPETITION_DURATION = "P1D";
export const SUPERVISOR_EXECUTION_LIMIT = "PT0S";

const SAFE_ALERT = /^[A-Za-z0-9:_.,-]+$/;

export type SchedulerAttention = {
  hold: boolean;
  notify: boolean;
  exitCode: 0;
  message: string | null;
};

export type SupervisorTaskPaths = {
  userId: string;
  launcherPath: string;
  workingDirectory: string;
  startBoundaryLocal: string;
};

/** How the scheduled task should treat one supervisor result. A hold blocks the next launch. */
export function schedulerAttention(alert: string): SchedulerAttention {
  if (
    alert === "collector_already_running"
    || alert === "duplicate_collector"
    || alert === "collector_probe_unverified"
    || alert === "lock_unverified"
    || alert === "collector_ownership_uncertain"
    || alert === "resume_request_refused"
    || alert === "resume_request_expired"
    || alert === "resume_request_already_processed"
    || alert === "demo_identity_unverified"
    || alert === "supervisor_already_running"
  ) {
    return { hold: false, notify: false, exitCode: 0, message: null };
  }
  if (alert === "operator_stop") {
    return {
      hold: false,
      notify: true,
      exitCode: 0,
      message: "DEMO collector supervisor stopped. No order was sent.",
    };
  }
  if (!SAFE_ALERT.test(alert)) {
    return {
      hold: true,
      notify: true,
      exitCode: 0,
      message: "DEMO candle collection stopped. No order was sent. Missing candles were not created.",
    };
  }
  return {
    hold: true,
    notify: true,
    exitCode: 0,
    message: `DEMO candle collection stopped (${alert}). No order was sent. Missing candles were not created.`,
  };
}

export function futureLocalBoundary(nowMs: number, delayMs: number): string {
  const when = new Date(nowMs + delayMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`;
}

/** Task definition. Registration does not start the task. */
export function buildSupervisorTaskXml(paths: SupervisorTaskPaths): string {
  const launcher = xml(paths.launcherPath);
  const directory = xml(paths.workingDirectory);
  const user = xml(paths.userId);
  const start = xml(paths.startBoundaryLocal);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Starts the Tradexa DEMO candle supervisor in the signed-in Windows session. It does not enable orders. If a collector is already running, the process exits without starting another broker session.</Description>
    <URI>\\${xml(SUPERVISOR_TASK_NAME)}</URI>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${user}</UserId>
      <Delay>${SUPERVISOR_LOGON_DELAY}</Delay>
    </LogonTrigger>
    <CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
      <Repetition>
        <Interval>${SUPERVISOR_RETRY_INTERVAL}</Interval>
        <Duration>${SUPERVISOR_REPETITION_DURATION}</Duration>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>false</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>${SUPERVISOR_EXECUTION_LIMIT}</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>C:\\Windows\\System32\\cmd.exe</Command>
      <Arguments>/d /c &quot;${launcher}&quot;</Arguments>
      <WorkingDirectory>${directory}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

export function windowsBalloonArguments(message: string): string[] | null {
  if (!/^[A-Za-z0-9 ().,_:-]+$/.test(message)) {
    return null;
  }
  const safe = message.replace(/'/g, "''");
  const command = [
    "Add-Type -AssemblyName System.Windows.Forms;",
    "Add-Type -AssemblyName System.Drawing;",
    "$icon = New-Object System.Windows.Forms.NotifyIcon;",
    "$icon.Icon = [System.Drawing.SystemIcons]::Warning;",
    "$icon.Visible = $true;",
    `$icon.ShowBalloonTip(10000, 'Tradexa DEMO collector', '${safe}', [System.Windows.Forms.ToolTipIcon]::Warning);`,
    "Start-Sleep -Seconds 8;",
    "$icon.Dispose();",
  ].join(" ");
  return ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", command];
}

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
