/**
 * TypeScript port of the trader-budget skill.
 * Original skill and size.py: Copyright (c) 2026 Jake Schincariol, MIT License.
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */

export { runTraderBudget } from "./cli.js";
export { loadConfig, CONFIG_DEFAULTS } from "./config.js";
export { inspectPaperBudgetConfig, validatePaperBudgetDocument, PAPER_BUDGET_REQUIRED_FIELDS } from "./paperConfig.js";
export { applyPaperBudgetToBudgetConfig, applyPaperBudgetToRiskConfig, paperSymbolAllowed } from "./paperApply.js";
export { runPaperBudgetConfiguration } from "./paperRun.js";
export { loadTraderPaperBudgetDashboard } from "./paperDashboard.js";
export { sizeTrade, bracketOrder } from "./sizeTrade.js";
export { sizeWeights, parseWeights, weightsFromArg, ordersFrom } from "./weights.js";
export { writeOrders } from "./persist.js";
export { TraderBudgetError } from "./errors.js";
