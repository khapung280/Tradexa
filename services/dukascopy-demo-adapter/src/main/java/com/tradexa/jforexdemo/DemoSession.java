package com.tradexa.jforexdemo;

import java.util.Map;

public interface DemoSession {
    void open(SessionEvents events);

    void close();

    interface SessionEvents {
        void onStatus(String connection, String accountType, Boolean global, String code);

        void onQuote(QuoteCheck quote);

        void onAccount(AccountSnapshot snapshot);

        void onInstrument(EurusdFacts facts);

        void onBars(LiveBars bars);

        void onClosedBar(ClosedBarEvent bar);

        void onDiagnostics(Map<String, Object> fields);
    }
}
