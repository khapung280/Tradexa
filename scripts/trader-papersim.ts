import { config as loadDotenv } from "dotenv";
import { runTraderPaperSimCli } from "../src/trader-papersim/cli.js";

loadDotenv();

runTraderPaperSimCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-papersim failed");
  process.exitCode = 1;
});
