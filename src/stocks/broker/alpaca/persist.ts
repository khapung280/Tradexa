import type { StockRiskDecision } from "../../risk/types.js";
import type { StockMarketStore } from "../../storage/store.js";
import type {
  AlpacaPaperAccount,
  AlpacaPaperOrder,
  AlpacaPaperPosition,
  StockHumanApprovalRecord,
  StockOrderProposal,
} from "./types.js";

export function persistPaperPipeline(
  store: StockMarketStore,
  input: {
    account: AlpacaPaperAccount;
    positions: readonly AlpacaPaperPosition[];
    orders: readonly AlpacaPaperOrder[];
    risk: StockRiskDecision;
    proposal?: StockOrderProposal;
    approval?: StockHumanApprovalRecord;
    connectivity: string;
    nowMs: number;
  },
): void {
  const retrievedAtUtc = new Date(input.nowMs).toISOString();
  store.insertBrokerAccountSnapshot(input.account, retrievedAtUtc);
  store.insertBrokerPositionSnapshot(input.positions, retrievedAtUtc);
  store.insertBrokerOpenOrderSnapshot(input.orders, retrievedAtUtc);
  store.insertBrokerConnectivity({
    status: input.connectivity,
    retrievedAtUtc,
    detail: "Alpaca paper GET snapshot. Secrets were not stored.",
  });
  store.insertRiskDecision(input.risk);
  if (input.proposal !== undefined) {
    store.insertOrderProposal(input.proposal);
  }
  if (input.approval !== undefined) {
    store.insertHumanApproval(input.approval);
  }
  store.insertBrokerRequestLog({
    method: "GET",
    path: "/v2/account+/v2/positions+/v2/orders",
    status: 200,
    retrievedAtUtc,
    detail: "Paper broker metadata only. Authorization headers were not stored.",
  });
}
