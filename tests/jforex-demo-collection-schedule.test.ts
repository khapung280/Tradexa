import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SUPERVISOR_EXECUTION_LIMIT,
  SUPERVISOR_LOGON_DELAY,
  SUPERVISOR_RETRY_INTERVAL,
  SUPERVISOR_TASK_NAME,
  buildSupervisorTaskXml,
  futureLocalBoundary,
  schedulerAttention,
  windowsBalloonArguments,
} from "../src/jforex/demoCollectionSchedule.ts";

const paths = {
  userId: "EXAMPLE\\Operator",
  launcherPath: "C:\\Tradexa\\scripts\\run-demo-supervisor.cmd",
  workingDirectory: "C:\\Tradexa",
  startBoundaryLocal: "2026-12-03T15:10:00",
};

describe("DEMO supervisor schedule", () => {
  it("retries only while a collector is already running and holds fatal stops", () => {
    expect(schedulerAttention("collector_already_running")).toEqual({
      hold: false,
      notify: false,
      exitCode: 0,
      message: null,
    });
    expect(schedulerAttention("duplicate_collector").hold).toBe(false);
    expect(schedulerAttention("restart_limit")).toMatchObject({ hold: true, notify: true, exitCode: 0 });
    expect(schedulerAttention("identity_rejected").hold).toBe(true);
    expect(schedulerAttention("account_fingerprint_mismatch").hold).toBe(true);
    expect(schedulerAttention("demo_collection_not_authorized").hold).toBe(true);
    expect(schedulerAttention("configuration_not_ready:JFOREX_DEMO_PASSWORD").hold).toBe(true);
    expect(schedulerAttention("store_corrupt:store_incomplete_line").hold).toBe(true);
    expect(schedulerAttention("operator_stop")).toMatchObject({ hold: false, notify: true, exitCode: 0 });
    const leaked = schedulerAttention("password=demo-secret");
    expect(leaked.message).not.toContain("demo-secret");
    expect(leaked.hold).toBe(true);
  });

  it("builds a logon task that ignores a second instance and does not embed secrets", () => {
    const xml = buildSupervisorTaskXml(paths);
    expect(xml).toContain(SUPERVISOR_TASK_NAME);
    expect(xml).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
    expect(xml).toContain(`<Interval>${SUPERVISOR_RETRY_INTERVAL}</Interval>`);
    expect(xml).toContain(`<Delay>${SUPERVISOR_LOGON_DELAY}</Delay>`);
    expect(xml).toContain("<LogonType>InteractiveToken</LogonType>");
    expect(xml).toContain(`<ExecutionTimeLimit>${SUPERVISOR_EXECUTION_LIMIT}</ExecutionTimeLimit>`);
    expect(xml).not.toContain("RestartOnFailure");
    expect(xml).toContain("<AllowStartOnDemand>false</AllowStartOnDemand>");
    expect(xml).toContain("<WakeToRun>false</WakeToRun>");
    expect(xml).toContain("C:\\Windows\\System32\\cmd.exe");
    expect(xml).toContain("C:\\Tradexa\\scripts\\run-demo-supervisor.cmd");
    expect(xml).toContain("C:\\Tradexa");
    expect(xml).not.toContain("demo-collection-20261130.ts");
    expect(xml.toLowerCase()).not.toContain("password");
    expect(xml).not.toContain("JFOREX");
    expect(xml).toContain("EXAMPLE\\Operator");
    expect(futureLocalBoundary(Date.UTC(2026, 11, 3, 9, 0, 0), 15 * 60 * 1000)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  });

  it("refuses a notification that is not a fixed sentence", () => {
    const safe = schedulerAttention("restart_limit").message;
    expect(safe).not.toBeNull();
    if (safe === null) {
      return;
    }
    expect(windowsBalloonArguments(safe)?.[0]).toBe("-NoProfile");
    expect(windowsBalloonArguments("password=demo-secret")).toBeNull();
    expect(readFileSync("scripts/run-demo-supervisor.cmd", "utf8")).toContain("C:\\Program Files\\nodejs\\node.exe");
    expect(readFileSync("scripts/run-demo-supervisor.cmd", "utf8")).toContain("demo-collection-supervisor.ts");
    expect(readFileSync("scripts/run-demo-supervisor.cmd", "utf8")).not.toContain("JFOREX_DEMO_PASSWORD");
  });
});
