import { config as loadDotenv } from "dotenv";
import { runTraderBudget } from "../src/trader-budget/cli.js";

loadDotenv();

runTraderBudget(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-budget failed");
  process.exitCode = 1;
});
