package com.tradexa.jforexdemo;

import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.Map;

public final class DemoAdapterMain {
    private DemoAdapterMain() {}

    public static void main(String[] args) throws Exception {
        LoggingIsolation.install();
        StartupHandoff.Accepted accepted = StartupHandoff.exchange(args);
        if (accepted == null) {
            System.exit(2);
            return;
        }
        Map<String, String> env = System.getenv();
        DemoConfig config = DemoConfig.fromEnv(env);
        ProtocolServer server = new ProtocolServer(config, new ProtocolServer.SessionFactory() {
            @Override
            public DemoSession open() {
                return new JforexReadOnlySession(config, env, accepted.guard());
            }
        }, new OutputStreamWriter(System.out, StandardCharsets.UTF_8));
        server.serve(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    }
}
