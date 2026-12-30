import { config as loadDotenv } from "dotenv";
import { runPaperBudgetCli } from "../src/trader-budget/paperCli.js";

loadDotenv();

runPaperBudgetCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-budget-config failed");
  process.exitCode = 1;
});
