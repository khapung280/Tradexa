import { config as loadDotenv } from "dotenv";
import { runTraderPaperValidationCli } from "../src/trader-papervalidation/cli.js";

loadDotenv();

runTraderPaperValidationCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-papervalidation failed");
  process.exitCode = 1;
});
