"""Pure EMA 20/50 crossover helpers for the QC3 EUR/USD baseline.

These functions do not import Tradexa `src/` modules and do not place orders.
They operate on completed-bar indicator values only.
"""

from __future__ import annotations

from typing import Optional


FAST_PERIOD = 20
SLOW_PERIOD = 50
SYMBOL = "EURUSD"
TIMEFRAME = "H1"
MODEL_ID = "qc3.eurusd.ema20_50"
MODEL_VERSION = "1.0.0"


def ema_multiplier(period: int) -> float:
    if period < 1:
        raise ValueError("EMA period must be at least 1.")
    return 2.0 / (period + 1.0)


def next_ema(previous: Optional[float], close: float, period: int) -> float:
    if not _finite(close):
        raise ValueError("EMA close must be a finite number.")
    if previous is None:
        return close
    if not _finite(previous):
        raise ValueError("Previous EMA must be a finite number.")
    weight = ema_multiplier(period)
    return (close * weight) + (previous * (1.0 - weight))


def crossover_signal(
    previous_fast: Optional[float],
    previous_slow: Optional[float],
    fast: Optional[float],
    slow: Optional[float],
) -> str:
    """Return buy, sell, or hold using completed-bar EMA values only.

    A bullish cross requires the previous fast-slow difference to be <= 0 and
    the current difference to be > 0. A bearish cross is the reverse. Missing
    warmup values produce hold. This matches the existing Tradexa EMA 20/50
    cross rule without importing that module.
    """
    if previous_fast is None or previous_slow is None or fast is None or slow is None:
        return "hold"
    if not all(_finite(value) for value in (previous_fast, previous_slow, fast, slow)):
        raise ValueError("Crossover inputs must be finite.")
    previous = previous_fast - previous_slow
    current = fast - slow
    if previous <= 0 and current > 0:
        return "buy"
    if previous >= 0 and current < 0:
        return "sell"
    return "hold"


def _finite(value: float) -> bool:
    return value == value and value not in (float("inf"), float("-inf"))
