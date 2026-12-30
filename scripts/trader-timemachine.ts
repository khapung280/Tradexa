import { config as loadDotenv } from "dotenv";
import { runTraderTimemachine } from "../src/trader-timemachine/cli.js";

loadDotenv();

runTraderTimemachine(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-timemachine failed");
  process.exitCode = 1;
});
