import { describe, expect, it } from "vitest";
import { assessSessionProbe, sessionFailureThreshold } from "../src/jforex/sessionHealth.ts";

describe("session health", () => {
  it("keeps a stable connection and does not exit", () => {
    expect(assessSessionProbe({ connection: "connected" }, 2, 3)).toEqual({
      state: "CONNECTED",
      consecutive: 0,
      exit: false,
      reason: "connected",
    });
  });

  it("treats one missed probe as suspected and waits", () => {
    expect(assessSessionProbe(null, 0, 3).state).toBe("CONNECTION_SUSPECTED");
    expect(assessSessionProbe(null, 0, 3).exit).toBe(false);
    expect(assessSessionProbe({ connection: "disconnected", code: "disconnect" }, 0, 3).exit).toBe(false);
  });

  it("lets the existing adapter reconnect without exiting", () => {
    const reconnecting = assessSessionProbe({ connection: "connecting" }, 1, 3);
    expect(reconnecting.state).toBe("RECONNECTING");
    expect(reconnecting.exit).toBe(false);
    expect(reconnecting.consecutive).toBe(1);
  });

  it("exits only after the bounded failure threshold", () => {
    const second = assessSessionProbe({ connection: "disconnected", code: "disconnect" }, 1, 3);
    expect(second.exit).toBe(false);
    const third = assessSessionProbe({ connection: "disconnected", code: "disconnect" }, 2, 3);
    expect(third).toMatchObject({ state: "BROKER_DISCONNECTED", exit: true, reason: "session_not_connected" });
  });

  it("stops when the adapter reports that its own retries are exhausted", () => {
    expect(assessSessionProbe({ connection: "failed", code: "retries_exhausted" }, 0, 3)).toMatchObject({
      state: "RECONNECTION_FAILED",
      exit: true,
      reason: "reconnection_failed",
    });
  });

  it("does not treat an unknown timeout as a confirmed broker disconnect", () => {
    const missed = assessSessionProbe({ connection: "failed", code: "timeout" }, 2, 3);
    expect(missed.state).toBe("TRANSPORT_UNAVAILABLE");
    expect(missed.reason).toBe("session_not_connected");
  });

  it("clamps the threshold so one probe cannot stop the collector", () => {
    expect(sessionFailureThreshold(undefined)).toBe(3);
    expect(sessionFailureThreshold("1")).toBe(2);
    expect(sessionFailureThreshold("9")).toBe(3);
  });
});
