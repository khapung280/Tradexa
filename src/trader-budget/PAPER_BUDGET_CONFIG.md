# Paper budget configuration

Tradexa does not invent a paper trading budget. `tests/fixtures/trader-budget/config.example.json` contains example values only. Those values are not the user's allocation and must not be copied into `trader/config.json`.

The full Alpaca Paper account balance is never assumed to be available for trading.

## Required fields

Every field below must be supplied by the user in `trader/config.json`:

| Field | Meaning |
| --- | --- |
| `budget` | Paper trading allocation in USD |
| `max_loss_per_trade_usd` | Maximum loss per trade |
| `max_position_pct` | Maximum position allocation as a percent of `budget` |
| `max_order_usd` | Maximum order value |
| `cash_buffer_pct` | Cash buffer percent |
| `min_reward_risk` | Minimum reward:risk |
| `max_daily_loss_usd` | Maximum daily loss |
| `max_trades_per_day` | Maximum trades per day |
| `max_concurrent_positions` | Maximum concurrent positions |
| `allowed_symbols` | Allowed symbols from the existing scanner universe |

Missing or invalid values fail closed. Account buying power remains an independent limit. Whole-share sizing and the existing stop/target rules are unchanged.

A valid configuration does not authorize order submission.

Inspect the current file without writing values:

```text
npx tsx scripts/trader-budget-config.ts
npx tsx scripts/trader-budget-config.ts --network
```

`--write` is refused. This command never invents or saves a trading budget. Supply the required fields yourself in `trader/config.json` after you choose them. The example values in `tests/fixtures/trader-budget/config.example.json` and `tests/fixtures/trader-budget/paper-config.test.json` are test fixtures only.

The live paper allocation is independent of Alpaca buying power and is never set to the full paper account balance.
