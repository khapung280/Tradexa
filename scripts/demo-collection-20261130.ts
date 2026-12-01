import { demoSignalStatusReport, runAuthorizedDemoCollection } from "../src/jforex/demoCollectionRun.ts";
import { DEFAULT_DEMO_CANDLE_STORE_PATH } from "../src/jforex/demoSignalPanel.ts";

const storePath = process.env.TRADEXA_DEMO_CANDLE_STORE?.trim() || DEFAULT_DEMO_CANDLE_STORE_PATH;

if (process.argv.includes("--status")) {
  console.log(JSON.stringify(demoSignalStatusReport(storePath, Date.now())));
} else {
  runAuthorizedDemoCollection({ handleSignals: true }).then((code) => {
    process.exit(code);
  });
}
