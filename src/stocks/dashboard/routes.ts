import { readStockDashboardSnapshot, type StockDashboardDeps } from "./snapshot.js";

export type StockRouteRequest = {
  readonly method: string;
  readonly path: string;
  readonly search: URLSearchParams;
  readonly nowMs: number;
  readonly stockDashboard?: Omit<StockDashboardDeps, "nowMs">;
};

export type StockRouteResponse = {
  readonly status: number;
  readonly body: unknown;
};

const ROUTES = new Set([
  "/api/stocks/status",
  "/api/stocks/account",
  "/api/stocks/positions",
  "/api/stocks/orders",
  "/api/stocks/quote",
  "/api/stocks/scanner",
  "/api/stocks/signals",
  "/api/stocks/risk",
  "/api/stocks/approvals",
  "/api/stocks/timemachine",
]);

export async function handleStockDashboardRoute(request: StockRouteRequest): Promise<StockRouteResponse> {
  if (!request.path.startsWith("/api/stocks")) {
    return error(404, "not_found", "That stock route does not exist.");
  }
  if (request.method !== "GET") {
    return error(405, "read_only", "Stock dashboard routes are read-only. No order was sent.");
  }
  if (!ROUTES.has(request.path)) {
    return error(404, "not_found", "That stock route does not exist.");
  }
  const symbol = request.search.get("symbol");
  if (symbol !== null && symbol !== "TSLA") {
    return error(400, "invalid_symbol", "TSLA is the only supported stock symbol.");
  }
  const extras = request.stockDashboard;
  const snapshot = await readStockDashboardSnapshot({
    nowMs: request.nowMs,
    allowNetwork: extras?.allowNetwork === true,
    ...(extras?.env !== undefined ? { env: extras.env } : {}),
    ...(extras?.dbPath !== undefined ? { dbPath: extras.dbPath } : {}),
    ...(extras?.marketData !== undefined ? { marketData: extras.marketData } : {}),
    ...(extras?.broker !== undefined ? { broker: extras.broker } : {}),
  });
  if (request.path === "/api/stocks/status") {
    return ok({
      safety: snapshot.safety,
      labels: snapshot.labels,
      databasePresent: snapshot.databasePresent,
      session: snapshot.session,
      brokerStatus: snapshot.broker.status,
      quoteFreshness: snapshot.quote.freshness,
      timeMachine: snapshot.timeMachine.status,
      execution: snapshot.execution,
    });
  }
  if (request.path === "/api/stocks/account") {
    return ok({ safety: snapshot.safety, origin: snapshot.labels.broker, account: snapshot.broker.account, status: snapshot.broker.status, detail: snapshot.broker.detail });
  }
  if (request.path === "/api/stocks/positions") {
    return ok({ safety: snapshot.safety, origin: snapshot.labels.broker, positions: snapshot.broker.positions });
  }
  if (request.path === "/api/stocks/orders") {
    return ok({ safety: snapshot.safety, origin: snapshot.labels.broker, orders: snapshot.broker.orders });
  }
  if (request.path === "/api/stocks/quote") {
    return ok({ safety: snapshot.safety, session: snapshot.session, quote: snapshot.quote });
  }
  if (request.path === "/api/stocks/scanner") {
    return ok({ safety: snapshot.safety, scanner: snapshot.scanner, origin: snapshot.labels.research });
  }
  if (request.path === "/api/stocks/signals") {
    return ok({ safety: snapshot.safety, signals: snapshot.signals, plans: snapshot.plans, sizes: snapshot.sizes });
  }
  if (request.path === "/api/stocks/risk") {
    return ok({ safety: snapshot.safety, risk: snapshot.risk });
  }
  if (request.path === "/api/stocks/approvals") {
    return ok({
      safety: snapshot.safety,
      approvals: snapshot.approvals,
      note: "Pending approval is not an approved order. Phase 8 cannot submit orders.",
    });
  }
  return ok({ safety: snapshot.safety, timeMachine: snapshot.timeMachine });
}

function ok(body: unknown): StockRouteResponse {
  return { status: 200, body };
}

function error(status: number, code: string, message: string): StockRouteResponse {
  return {
    status,
    body: {
      error: message,
      code,
      ordersEnabled: false,
      orderAuthorized: false,
      stockExecutionEnabled: false,
    },
  };
}
