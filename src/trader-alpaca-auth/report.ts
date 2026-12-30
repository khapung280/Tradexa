import type { AlpacaAuthReport } from "./types.js";

export function reportAlpacaAuth(report: AlpacaAuthReport): string[] {
  const diagnostic = report.diagnostic;
  const lines = [
    "Trader Alpaca auth — read-only IEX GET diagnosis.",
    `Credential source ${diagnostic.credentialSource ?? "rejected"}. Provider ${diagnostic.provider}. Feed ${diagnostic.feed}.`,
    `Diagnostic ${diagnostic.symbol} ${diagnostic.timeframe}. HTTP ${diagnostic.httpStatus ?? "n/a"}. Candles ${diagnostic.candleCount}. Error ${diagnostic.errorCode ?? "none"}.`,
    diagnostic.detail,
  ];
  if (report.scan !== null) {
    lines.push(`Scanner ${report.scan.scanStatus}. Symbols scanned ${report.scan.symbolsScanned}/${report.scan.universeSize}. Setups ${report.scan.validSetups}.`);
    for (const item of report.symbols) {
      lines.push(`  ${item.symbol}: ${item.ok ? "ok" : "failed"} candles ${item.candleCount}${item.errorCode ? ` (${item.errorCode})` : ""}`);
    }
  }
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false.");
  return lines;
}
