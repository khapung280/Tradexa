import { config as loadDotenv } from "dotenv";
import { runTraderPaperReadinessCli } from "../src/trader-paperreadiness/cli.js";

loadDotenv();

runTraderPaperReadinessCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-paperreadiness failed");
  process.exitCode = 1;
});
