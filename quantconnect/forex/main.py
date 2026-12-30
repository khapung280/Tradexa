# QC3 EUR/USD EMA 20/50 crossover baseline.
# Historical research only. This file must not be deployed live.
# It does not connect a broker and does not authorize Tradexa execution.
# QuantConnect Cloud entry point: main.py. Also upload ema_crossover.py.
# Cloud does not read config.json. Set project parameter period=in_sample.

from AlgorithmImports import *

from ema_crossover import FAST_PERIOD, SLOW_PERIOD, crossover_signal


IN_SAMPLE_START = (2023, 11, 16)
IN_SAMPLE_END = (2025, 11, 15)
OUT_OF_SAMPLE_START = (2025, 11, 16)
OUT_OF_SAMPLE_END = (2026, 11, 16)
SLIPPAGE_PIPS = 0.2
PIP_SIZE = 0.0001
TARGET_WEIGHT = 0.10


class FixedPipSlippageModel:
    """Apply a constant 0.2 pip adverse slip on top of QuoteBar spread."""

    def __init__(self, slippage_pips: float, pip_size: float) -> None:
        self._slippage = slippage_pips * pip_size

    def get_slippage_approximation(self, asset: Security, order: Order) -> float:
        return self._slippage


class EurusdEma2050Baseline(QCAlgorithm):
    def initialize(self) -> None:
        if self.live_mode:
            raise Exception("QC3 baseline is historical backtest only. Live mode is refused.")

        period = (self.get_parameter("period", "in_sample") or "in_sample").strip().lower()
        start, end = _period_bounds(period)
        self.set_start_date(*start)
        self.set_end_date(*end)
        self.set_cash(10000)
        self.set_brokerage_model(BrokerageName.OANDA_BROKERAGE, AccountType.MARGIN)
        self.set_benchmark(lambda _: 0)

        self._symbol = self.add_forex("EURUSD", Resolution.HOUR, Market.OANDA).symbol
        security = self.securities[self._symbol]
        security.set_slippage_model(FixedPipSlippageModel(SLIPPAGE_PIPS, PIP_SIZE))

        self._fast = self.ema(self._symbol, FAST_PERIOD, Resolution.HOUR)
        self._slow = self.ema(self._symbol, SLOW_PERIOD, Resolution.HOUR)
        self.set_warm_up(SLOW_PERIOD, Resolution.HOUR)

        self._previous_fast = None
        self._previous_slow = None
        self._period = period
        self.debug(
            "QC3 EURUSD EMA 20/50 baseline. period=%s start=%s end=%s "
            "resolution=HOUR timezone=UTC completed_bars_only=true live=false"
            % (period, start, end)
        )

    def on_data(self, slice: Slice) -> None:
        if self.is_warming_up:
            return
        if self._symbol not in slice.quote_bars:
            return
        if not self._fast.is_ready or not self._slow.is_ready:
            return

        fast = float(self._fast.current.value)
        slow = float(self._slow.current.value)
        signal = crossover_signal(self._previous_fast, self._previous_slow, fast, slow)
        self._previous_fast = fast
        self._previous_slow = slow

        if signal == "buy":
            self.set_holdings(self._symbol, TARGET_WEIGHT)
        elif signal == "sell":
            self.set_holdings(self._symbol, -TARGET_WEIGHT)

    def on_end_of_algorithm(self) -> None:
        self.debug(
            "QC3 finished period=%s. Results are research observations only. "
            "execution_authorized remains false."
            % self._period
        )


def _period_bounds(period: str):
    if period == "in_sample":
        return IN_SAMPLE_START, IN_SAMPLE_END
    if period == "out_of_sample":
        return OUT_OF_SAMPLE_START, OUT_OF_SAMPLE_END
    if period == "full":
        return IN_SAMPLE_START, OUT_OF_SAMPLE_END
    raise ValueError("period must be in_sample, out_of_sample, or full.")
