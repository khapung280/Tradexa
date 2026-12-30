import { config as loadDotenv } from "dotenv";
import { runTraderRisk } from "../src/trader-risk/cli.js";

loadDotenv();

runTraderRisk(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-risk failed");
  process.exitCode = 1;
});
