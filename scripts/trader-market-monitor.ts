import { config as loadDotenv } from "dotenv";
import { runTraderMarketMonitorCli } from "../src/trader-market-monitor/cli.js";

loadDotenv();

runTraderMarketMonitorCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-market-monitor failed");
  process.exitCode = 1;
});
