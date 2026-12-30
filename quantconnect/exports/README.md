# Signal exports

This directory is reserved for future JSON exports that satisfy `tradexa.qc.signal.v1`.

QC2 does not run LEAN and does not write live research output. Sample fixtures live under `quantconnect/contracts/fixtures/`.

Every export must keep `execution_authorized` set to `false`. Invalid files must be rejected, not rewritten.
