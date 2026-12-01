package com.tradexa.jforexdemo;

import org.apache.log4j.LogManager;
import org.apache.log4j.PropertyConfigurator;

import java.util.Properties;

/**
 * Keeps JForex SDK logs off the JSON protocol stream.
 * The SDK log4j.xml attaches a console appender to System.out. Protocol messages also use System.out.
 */
public final class LoggingIsolation {
    public static final String CONFIGURATION = "com/tradexa/jforexdemo/log4j-stderr.properties";

    private LoggingIsolation() {}

    public static void install() {
        System.setProperty("log4j.configuration", CONFIGURATION);
        LogManager.getRootLogger();
        Properties properties = new Properties();
        properties.setProperty("log4j.rootLogger", "ERROR, stderr");
        properties.setProperty("log4j.appender.stderr", "org.apache.log4j.ConsoleAppender");
        properties.setProperty("log4j.appender.stderr.Target", "System.err");
        properties.setProperty("log4j.appender.stderr.Threshold", "ERROR");
        properties.setProperty("log4j.appender.stderr.layout", "org.apache.log4j.PatternLayout");
        properties.setProperty("log4j.appender.stderr.layout.ConversionPattern", "%p %c{1}%n");
        LogManager.resetConfiguration();
        PropertyConfigurator.configure(properties);
    }
}
