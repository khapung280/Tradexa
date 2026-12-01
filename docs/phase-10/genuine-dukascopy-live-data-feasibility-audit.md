# Genuine Dukascopy live-data feasibility audit

Audit time: 2026-11-21T02:45Z.

Executive verdict: **BLOCKED**.

GENUINE LIVE PROVENANCE WITHOUT BROKER SESSION: NOT POSSIBLE THROUGH THE INSPECTED JFOREX API.

The installed API can deliver ticks and bars only after `IClient.connect` authenticates to Dukascopy and a strategy or history call runs inside that connection. No inspected market-data type carries a Dukascopy signature, session attestation, or source certificate. A content digest created by Tradexa proves only that Tradexa has not changed the bytes since it hashed them. It does not prove that Dukascopy produced them unless the hash is made inside the process that actually received the callback, and that process was not started in this audit.

Stage 2B remains **NOT READY**. The recorded strategy state remains **NO VALID SIGNAL**.

## SDK and API evidence

| Artifact | Evidence |
|---|---|
| API | `com.dukascopy.api:JForex-API:2.13.99`, 986,533 bytes, pinned in `services/dukascopy-demo-adapter/pom.xml` |
| Client | `com.dukascopy.dds2:DDS2-jClient-JForex:3.6.51`, 10,115,807 bytes, same POM |
| Class files | `javap` on the installed API jar |
| Javadoc | API 2.13.99 sources already extracted for inspection. Javadoc is source evidence, not a live call |

`IClient` is documented as the main entry point for the connection to the server.

| Method | Read-only | Requires a connection | Provenance value |
|---|---|---|---|
| `void connect(String jnlp, String username, String password)` | No. It authenticates | It is the connection | Opens DEMO or LIVE according to the JNLP and account. Not called |
| `void connect(String jnlp, String username, String password, String pin)` | No | It is the connection | Same, with captcha pin. Not called |
| `boolean isConnected()` | Yes | Reports transport state | A boolean, not a data signature |
| `long startStrategy(IStrategy strategy)` | No | Javadoc: `IllegalStateException` if not connected | Strategy id only. Not a market-data attestation |
| `void setSubscribedInstruments(Set<Instrument> instruments)` | No | Subscription is useful only on a connected client | Does not identify the source of later ticks |
| `void disconnect()` | No | Tears the connection down | Not a provenance token |

`IStrategy`, compiled from `IStrategy.java` in the same jar:

- `void onStart(IContext context)`
- `void onTick(Instrument instrument, ITick tick)`
- `void onBar(Instrument instrument, Period period, IBar askBar, IBar bidBar)`
- `void onMessage(IMessage message)`
- `void onAccount(IAccount account)`
- `void onStop()`

The javadoc says `onTick` is called on every tick of every subscribed instrument, and `onBar` is called on every bar for every basic period and subscribed instrument. Both callbacks exist only after a strategy has been started on a connected client.

`IContext` supplies `IHistory getHistory()` and `IAccount getAccount()`. `getAccount` is documented as the last known account state, updated about once every five seconds. `IContext` also has `subscribeToTicksFeed` and `subscribeToBarsFeed`. Those subscriptions are strategy-context operations. They were not invoked.

`IHistory` methods confirmed on the installed class include:

- `ITick getLastTick(Instrument instrument)`
- `long getStartTimeOfCurrentBar(Instrument instrument, Period period)`
- `IBar getBar(Instrument instrument, Period period, OfferSide side, int shift)`
- `List<IBar> getBars(Instrument instrument, Period period, OfferSide side, long from, long to)`
- `void readFeedData(...)` overloads that take a feed descriptor and a listener

The javadoc for `getBar` says shift `0` is the current bar being generated from ticks and shift `1` is the last formed bar. `getStartTimeOfCurrentBar` returns the start of the bar currently generated from ticks, or `-1` when no tick has been received. `getLastTick` throws when the instrument is not active in the platform. These calls need the history service of a connected platform. They were not called.

`ITick` exposes `getBid`, `getAsk`, `getBidVolume`, `getAskVolume`, and the depth arrays `getBids`, `getAsks`, `getBidVolumes`, and `getAskVolumes`. `getTime()` comes from `ITimedData`. The javadoc says a depth count greater than one occurs for live data, while history and backtesting return one level. That is a shape hint. A caller can build the same arrays. It is not a signature.

`IBar` exposes `getOpen`, `getClose`, `getLow`, `getHigh`, `getVolume`, and `getTime()`. It has no instrument, no period, no session id, and no source field. Instrument and period arrive as separate callback arguments.

No `signature`, HMAC, provenance, or certificate method was found on `ITick`, `IBar`, `IHistory`, `ITimedData`, or `IAccount`.

## Live data versus historical data

Live delivery is the subscription callback path: `connect`, then `startStrategy` or an equivalent feed subscription, then `onTick` or `onBar`.

Historical retrieval is `IHistory.getBars`, `getTicks`, and `readFeedData`. The same connected history service also returns the forming bar at shift `0`. A successful history read is not a live callback. The downloader's `.bi5` files are cached historical candles. `NativeHistoryDownloader` and `DukascopyDownloader` obtain them through `IClient.connect`. They are not a sessionless live feed, and this audit did not run them.

A recent candle timestamp does not identify the source. `IHistory` can return a bar whose time is recent. Cached bars can also look recent. DEMO and LIVE are selected by the JNLP and the account used at `connect`. The bar itself does not say which environment produced it.

## Session requirement

Live callbacks and trustworthy source identity cannot be obtained without starting a JForex client session. The API does not expose an unauthenticated live-data socket, a signed public market-data feed, or a callback that can be verified offline.

Even after a session, the platform does not sign the tick or bar. The strongest honest statement is: these bytes were copied inside the connected process from an `IStrategy` or `IHistory` call. That is process custody, not a Dukascopy cryptographic proof.

## Proposed architecture

Do not accept a caller-supplied `DUKASCOPY_LIVE` string. The existing `ClosedBarSeries.PROVENANCE` constant is that kind of string, and Node already ignores it.

A future acquisition boundary, used only when a read-only DEMO session is explicitly requested, would:

1. Connect only through the existing read-only adapter. It would not construct `JForexArmedSubmit` or call `IEngine.submitOrder`.
2. Subscribe to EURUSD and copy completed H1 and H4 bid bars from the connected history or `onBar` callback. Shift `0` and any bar whose close is still in the future stay excluded.
3. Inside that Java process, freeze the bytes and compute a digest over instrument, period, offer side, bar time, OHLCV, the JNLP environment class (`DEMO` or `LIVE`), the account fingerprint already produced inside the JVM, the strategy process id returned by `startStrategy`, and the local receipt time.
4. Put a private brand on the object before it crosses into Node. Node verifies the brand and recomputes the digest. Node still has no function that can set the classification to live.
5. Treat the object as current only until the connection generation ends. A restart, a new `connect`, or a digest mismatch makes it historical evidence of a past read, not a fresh live dataset.
6. Keep `evaluateSignalReadiness` as the only promotion gate. A sealed live dataset can become a candidate. It still cannot authorize an order.

Persisting the digest is useful for replay detection. Persisting the private brand is not. After a restart the brand is gone, so the file cannot re-enter the live state by itself.

## Current Tradexa boundary

`sealObservedDataset` seals only `historical_file`, `backtest`, `mock`, and `fixture`. `verifyCandleDataset` rejects a missing brand, a copied live label, a digest mismatch, a session id, and an unknown lineage. `evaluateSignalReadiness` reruns the closed-candle strategy and stays on `STANDBY_NO_VALID_SIGNAL` unless the classification is `DUKASCOPY_LIVE`. Nothing in the process mints that classification.

`demoClient.readBars` sets `provenance` to `null`. The dashboard passes `dataset: null`, so the reason is `candles_not_supplied`.

`validateLiveClosedBars` still accepts the strings `DUKASCOPY_LIVE` and `MOCK` when a caller invokes it directly. Readiness does not use that string. The direct validator is not a live credential.

No caller-controlled field can currently create a verified live dataset. The unresolved gap is the opposite one: a genuine callback also cannot create one, because the sealer that would run inside the connected JVM does not exist.

## Adversarial matrix

| Scenario | Current result | After the proposed session seal |
|---|---|---|
| 1. Historical candles labeled live | Rejected. The sealer cannot emit live | Still rejected unless the bars came from the connected fetch |
| 2. OHLC changed after sealing | Digest mismatch | Same |
| 3. Replay of an older live candle | No live object exists to replay. A stored snapshot is not sealed | Rejected after the connection generation ends |
| 4. Instrument changed | Verifier requires EURUSD | Digest and callback instrument must match |
| 5. Timeframe changed | H1/H4 are fixed in the seal | Period is part of the digest |
| 6. Future timestamp | Closed-bar check rejects it | Same, before sealing |
| 7. Incomplete candle | Structural check rejects it | Same |
| 8. Historical mixed with live | Mixed lineage fails verification | One fetch, one digest. Concatenation fails |
| 9. Fake session fingerprint | A non-null session id is refused | Session id comes from `startStrategy` inside the JVM, not from Node |
| 10. Adapter provenance string | Ignored | Ignored |
| 11. Restart reuses an in-memory object | The brand dies with the process | A persisted file cannot re-enter the live state |
| 12. Valid-looking candles with no callback | Cannot receive the live classification | Still cannot. No public mint |

Fixture tests are not broker evidence.

## Options

| Option | Session required | Fits Tradexa |
|---|---|---|
| 1. Read-only live adapter | Yes | This is the smallest fit. It already has a separate JVM and a read-only protocol. The missing piece is a seal created beside the history read, not a new order path |
| 2. Separate acquisition process | Yes | Same trust idea, more moving parts. Not needed while the demo adapter is already isolated |
| 3. Java component emits digest-bound events | Yes | This is the mechanism inside option 1. Node verifies. Node does not classify |
| 4. Process-local brand only | No | Already implemented for non-live data. It cannot become live without a callback |
| 5. Persisted signed evidence | Yes, at creation | Safe as a record of a past read. Unsafe if a restart treats the file as current live data |

Recommendation: option 1, using the sealing rule in option 3, with option 5 stored only as expired evidence. Do not build it until a read-only DEMO session is explicitly requested.

## Risks

A connected history read can still be confused with a live callback if the seal does not record which method produced the bars. The seal must record `onBar` or `getBar` shift `1`, and it must exclude shift `0`.

`IAccount` is not a market-data signature. Account mode and the JNLP class are environment labels. They belong in the digest, but they do not sign the price.

The depth-array hint in `ITick` must not be used as proof of a live tick.

The dashboard was not reachable on `127.0.0.1:8787` during this audit. It was not restarted.

## Next step

Do not connect. The one safe next task is a design-only patch, still with no session, that makes `validateLiveClosedBars` stop treating the string `DUKASCOPY_LIVE` as structurally privileged. Readiness already ignores that string. The direct validator should not keep a second, weaker gate.

## Not performed

- No `IClient.connect`, `reconnect`, or `startStrategy`.
- No feed subscription and no `IHistory` call.
- No `IEngine.submitOrder`.
- No order, authorization id, or position.
- No downloader job.
- No dashboard restart.
- No test suite, typecheck, or production build in this audit. The previous audit recorded 52 files and 480 tests, plus a passing typecheck and build. Those results were not reproduced here.
- No live-data verification. Static inspection is not broker verification.

## Integrity

Branch `main`. The working tree was already dirty before this audit. This audit added this report and did not modify source, `.env`, credentials, the ledger, the scheduler, databases, or the native session.

Protected hashes:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.

Execution flags were not changed. The halt was not changed. No commit or push was made.
