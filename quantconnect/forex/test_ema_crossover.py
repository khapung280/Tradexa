"""Local logic checks for the QC3 EUR/USD EMA helper. No LEAN runtime required."""

from ema_crossover import crossover_signal, next_ema


def test_warmup_holds() -> None:
    assert crossover_signal(None, None, 1.1, 1.0) == "hold"


def test_bullish_cross() -> None:
    assert crossover_signal(1.0, 1.1, 1.2, 1.1) == "buy"


def test_bearish_cross() -> None:
    assert crossover_signal(1.2, 1.1, 1.0, 1.1) == "sell"


def test_touch_then_cross_counts() -> None:
    assert crossover_signal(1.1, 1.1, 1.2, 1.1) == "buy"
    assert crossover_signal(1.1, 1.1, 1.0, 1.1) == "sell"


def test_hold_between_crosses() -> None:
    assert crossover_signal(1.2, 1.1, 1.3, 1.15) == "hold"


def test_ema_seeds_on_first_close() -> None:
    assert next_ema(None, 1.0850, 20) == 1.0850


if __name__ == "__main__":
    test_warmup_holds()
    test_bullish_cross()
    test_bearish_cross()
    test_touch_then_cross_counts()
    test_hold_between_crosses()
    test_ema_seeds_on_first_close()
    print("ema_crossover helper checks passed")
