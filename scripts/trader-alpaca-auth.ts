import { config as loadDotenv } from "dotenv";
import { runTraderAlpacaAuthCli } from "../src/trader-alpaca-auth/cli.js";

loadDotenv();

runTraderAlpacaAuthCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-alpaca-auth failed");
  process.exitCode = 1;
});
