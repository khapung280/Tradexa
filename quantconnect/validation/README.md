# Validation

`validateQcSignal()` checks one parsed JSON value against `tradexa.qc.signal.v1`.

It returns either an accepted signal or a list of rejection reasons. It does not repair input.

The validator lives only in this tree. It does not import Tradexa Forex or Stock modules.
