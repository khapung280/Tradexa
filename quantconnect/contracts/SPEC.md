# tradexa.qc.signal.v1

Versioned research-signal contract. A valid object is an observation. It is not an order.

## Required fields

| Field | Rule |
| --- | --- |
| `contract_version` | Exactly `tradexa.qc.signal.v1` |
| `symbol` | Allowed symbol for the asset class |
| `asset_class` | `forex` or `us_equity` |
| `timeframe` | Must match the asset class |
| `signal` | `BUY`, `SELL`, or `WAIT` |
| `model_id` | Non-empty string |
| `model_version` | Non-empty string |
| `signal_timestamp` | UTC ISO-8601 instant |
| `data_timestamp` | UTC ISO-8601 instant, not after `signal_timestamp` |
| `data_source` | Non-empty source identifier |
| `validation_status` | One of the statuses below |
| `evidence` | Non-empty object or non-empty array |
| `execution_authorized` | Boolean `false` only |

## Asset class and timeframe

- `forex`: `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`
- `us_equity`: `1m`, `5m`, `1d`

## Symbols

- `forex`: `EURUSD`, `GBPUSD`, `USDJPY`, `AUDUSD`, `USDCHF`, `USDCAD`
- `us_equity`: `TSLA`

## Validation status

- `UNVALIDATED`
- `INSUFFICIENT_DATA`
- `INSUFFICIENT_EVIDENCE`
- `NEGATIVE_HISTORICAL_RESULT`
- `MIXED_HISTORICAL_RESULT`
- `POSITIVE_HISTORICAL_RESULT`

## Confidence

Do not invent a confidence score. Omit `confidence` unless it is calibrated and validated.

If `confidence` is present:

- `confidence_calibrated` must be `true`
- `confidence` must be a finite number from 0 to 1 inclusive

## Rejection

Invalid signals are rejected. Validators must not fill missing fields, coerce types, or rewrite `execution_authorized`.

Unknown fields are rejected, except the optional calibrated-confidence pair.
