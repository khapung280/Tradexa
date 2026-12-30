# Shared research utilities

Shared files may document calendars, export conventions, and contract rules used by both Forex and Stock research.

Shared code must not:

- import existing Tradexa Forex or Stock modules
- select a market-data provider
- authorize execution
- repair invalid signals

Contract validation lives in `quantconnect/validation/`, not in `src/`.
