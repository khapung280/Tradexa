import { config as loadDotenv } from "dotenv";
import { runTraderRiskInputsCli } from "../src/trader-risk/inputsCli.js";

loadDotenv();

runTraderRiskInputsCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-risk-inputs failed");
  process.exitCode = 1;
});
