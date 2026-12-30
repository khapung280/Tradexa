import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve("services/dukascopy-downloader/src/main/java/com/tradexa/dukascopy");

const gated = [
  "DukascopyDownloader.java",
  "nativehist/NativeHistoryDownloader.java",
  "diagnostic/TransportDateProbe.java",
  "diagnostic/ControlDateProbe.java",
  "diagnostic/FinalTwoDatesProbe.java",
  "diagnostic/FinalFourDatesProbe.java",
  "diagnostic/ZeroByteVersion5Probe.java",
  "diagnostic/ZeroByteCacheReproductionProbe.java",
  "diagnostic/HistoryStatusProbe.java",
];

function source(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

describe("standalone broker launch", () => {
  it("refuses every standalone main before ClientFactory and keeps offline downloader checks", () => {
    const gate = source("StandaloneBrokerLaunch.java");
    expect(gate).toContain("return false");
    expect(gate).toContain("standalone_broker_launch_not_authorized");
    for (const path of gated) {
      const text = source(path);
      const refuseAt = text.indexOf("StandaloneBrokerLaunch.refuse()");
      const clientAt = text.indexOf("ClientFactory.getDefaultInstance()");
      expect(refuseAt).toBeGreaterThan(0);
      expect(clientAt).toBeGreaterThan(refuseAt);
    }
    const downloader = source("DukascopyDownloader.java");
    expect(downloader.indexOf("\"plan-test\"")).toBeLessThan(downloader.indexOf("StandaloneBrokerLaunch.refuse()"));
    expect(downloader.indexOf("\"storage-test\"")).toBeLessThan(downloader.indexOf("StandaloneBrokerLaunch.refuse()"));
    expect(downloader.indexOf("\"failure-test\"")).toBeLessThan(downloader.indexOf("StandaloneBrokerLaunch.refuse()"));
    const historical = readFileSync(resolve("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/HistoricalM1Fetch.java"), "utf8");
    expect(historical.indexOf("brokerConnectPermitted()")).toBeLessThan(historical.indexOf("ClientFactory.getDefaultInstance()"));
    const adapter = readFileSync(resolve("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/DemoAdapterMain.java"), "utf8");
    expect(adapter.indexOf("StartupHandoff.exchange")).toBeLessThan(adapter.indexOf("new ProtocolServer"));
    const loose = readFileSync(resolve("services/dukascopy-downloader/DukascopyDownloader.java"), "utf8");
    expect(loose.indexOf("StandaloneBrokerLaunch.refuse()")).toBeGreaterThan(0);
    expect(loose.indexOf("StandaloneBrokerLaunch.refuse()")).toBeLessThan(loose.indexOf("ClientFactory.getDefaultInstance()"));
    const backup = readFileSync(resolve("services/dukascopy-downloader/DukascopyDownloader.backup.java"), "utf8");
    expect(backup).not.toContain("StandaloneBrokerLaunch");
  });
});
