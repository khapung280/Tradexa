import { config as loadDotenv } from "dotenv";
import { runTraderObservationCli } from "../src/trader-observation/cli.js";

loadDotenv();

runTraderObservationCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-observation failed");
  process.exitCode = 1;
});
