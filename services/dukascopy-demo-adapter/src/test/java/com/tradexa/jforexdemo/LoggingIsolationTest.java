package com.tradexa.jforexdemo;

import org.apache.log4j.Appender;
import org.apache.log4j.ConsoleAppender;
import org.apache.log4j.Logger;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.util.Enumeration;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class LoggingIsolationTest {
    @Test
    public void sdkLogsStayOffTheProtocolStreamAndOmitTheMessage() throws Exception {
        PrintStream originalOut = System.out;
        PrintStream originalErr = System.err;
        ByteArrayOutputStream outBytes = new ByteArrayOutputStream();
        ByteArrayOutputStream errBytes = new ByteArrayOutputStream();
        System.setOut(new PrintStream(outBytes, true, "UTF-8"));
        System.setErr(new PrintStream(errBytes, true, "UTF-8"));
        try {
            LoggingIsolation.install();
            outBytes.reset();
            errBytes.reset();
            Logger logger = Logger.getLogger("com.dukascopy.api.impl.connect");
            logger.info("user secret-value");
            logger.error("user secret-value");
            String stdout = outBytes.toString("UTF-8");
            String stderr = errBytes.toString("UTF-8");
            assertEquals("", stdout);
            assertFalse(stderr.contains("secret-value"));
            assertTrue(stderr.contains("ERROR"));
            Enumeration<?> appenders = Logger.getRootLogger().getAllAppenders();
            int count = 0;
            while (appenders.hasMoreElements()) {
                Appender appender = (Appender) appenders.nextElement();
                assertTrue(appender instanceof ConsoleAppender);
                assertEquals(ConsoleAppender.SYSTEM_ERR, ((ConsoleAppender) appender).getTarget());
                count++;
            }
            assertEquals(1, count);
        } finally {
            System.setOut(originalOut);
            System.setErr(originalErr);
        }
    }
}
