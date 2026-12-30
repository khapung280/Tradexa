import { config as loadDotenv } from "dotenv";
import { runTraderIntegrationCli } from "../src/trader-integration/cli.js";

loadDotenv();

runTraderIntegrationCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-integration failed");
  process.exitCode = 1;
});
