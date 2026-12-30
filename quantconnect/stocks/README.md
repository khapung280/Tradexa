# Stock research

This directory is reserved for isolated stock research.

Allowed v1 contract values:

- `asset_class`: `us_equity`
- symbols: `TSLA`
- timeframes: `1m`, `5m`, `1d`

The current Tradexa stock path is IEX-only. A later export must label `data_source` accurately. Do not relabel another equity feed as IEX.

Do not place Forex research here. Do not import `src/stocks/` strategy or scanner modules. Do not write `data/tradexa-stocks.db` from this tree.

QC2 does not add algorithms or notebooks.
