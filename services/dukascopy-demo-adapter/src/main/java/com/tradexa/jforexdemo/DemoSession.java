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

        /**
         * Optional detail for a failure the SDK already classified.
         * The class is a simple name. The message is already sanitized.
         * Sessions that have no exception leave this unset.
         */
        default void onFailureDetail(String exceptionClass, String sanitizedMessage) {
        }
    }
}
