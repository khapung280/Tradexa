import { config as loadDotenv } from "dotenv";
import { runTraderExit } from "../src/trader-exit/cli.js";

loadDotenv();

runTraderExit(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-exit failed");
  process.exitCode = 1;
});
