import { config as loadDotenv } from "dotenv";
import { runTraderPaperBrokerCli } from "../src/trader-paperbroker/cli.js";

loadDotenv();

runTraderPaperBrokerCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-paperbroker failed");
  process.exitCode = 1;
});
