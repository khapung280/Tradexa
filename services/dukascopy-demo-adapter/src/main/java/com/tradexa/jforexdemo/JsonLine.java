package com.tradexa.jforexdemo;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Flat JSON object codec for the read-only adapter protocol. Nested objects and arrays are rejected. */
public final class JsonLine {
    private JsonLine() {}

    public static final class ParseException extends Exception {
        public ParseException(String message) {
            super(message);
        }
    }

    public static Map<String, Object> parse(String line) throws ParseException {
        if (line == null) {
            throw new ParseException("empty");
        }
        Parser parser = new Parser(line.trim());
        Map<String, Object> value = parser.parseObject();
        parser.skipSpace();
        if (!parser.done()) {
            throw new ParseException("trailing");
        }
        return value;
    }

    public static String stringify(Map<String, Object> fields) {
        StringBuilder out = new StringBuilder();
        out.append('{');
        boolean first = true;
        for (Map.Entry<String, Object> entry : fields.entrySet()) {
            if (!first) {
                out.append(',');
            }
            first = false;
            out.append('"').append(escape(entry.getKey())).append('"').append(':');
            appendValue(out, entry.getValue());
        }
        out.append('}');
        return out.toString();
    }

    private static void appendValue(StringBuilder out, Object value) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof Boolean) {
            out.append(((Boolean) value).booleanValue() ? "true" : "false");
        } else if (value instanceof Integer || value instanceof Long) {
            out.append(value.toString());
        } else if (value instanceof Double) {
            Double number = (Double) value;
            if (number.isNaN() || number.isInfinite()) {
                out.append("null");
            } else {
                out.append(number.toString());
            }
        } else {
            out.append('"').append(escape(String.valueOf(value))).append('"');
        }
    }

    static String escape(String value) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            switch (ch) {
                case '"':
                    out.append("\\\"");
                    break;
                case '\\':
                    out.append("\\\\");
                    break;
                case '\n':
                    out.append("\\n");
                    break;
                case '\r':
                    out.append("\\r");
                    break;
                case '\t':
                    out.append("\\t");
                    break;
                default:
                    if (ch < 0x20) {
                        out.append(String.format("\\u%04x", (int) ch));
                    } else {
                        out.append(ch);
                    }
            }
        }
        return out.toString();
    }

    private static final class Parser {
        private final String text;
        private int index;

        Parser(String text) {
            this.text = text;
        }

        Map<String, Object> parseObject() throws ParseException {
            skipSpace();
            expect('{');
            skipSpace();
            Map<String, Object> fields = new LinkedHashMap<String, Object>();
            if (peek('}')) {
                index++;
                return fields;
            }
            while (true) {
                skipSpace();
                String key = parseString();
                if (fields.containsKey(key)) {
                    throw new ParseException("duplicate key");
                }
                skipSpace();
                expect(':');
                skipSpace();
                fields.put(key, parseValue());
                skipSpace();
                if (peek('}')) {
                    index++;
                    return Collections.unmodifiableMap(fields);
                }
                expect(',');
            }
        }

        private Object parseValue() throws ParseException {
            skipSpace();
            if (index >= text.length()) {
                throw new ParseException("truncated");
            }
            char ch = text.charAt(index);
            if (ch == '"') {
                return parseString();
            }
            if (ch == '{') {
                throw new ParseException("nested object");
            }
            if (ch == '[') {
                throw new ParseException("array");
            }
            if (text.startsWith("true", index)) {
                index += 4;
                return Boolean.TRUE;
            }
            if (text.startsWith("false", index)) {
                index += 5;
                return Boolean.FALSE;
            }
            if (text.startsWith("null", index)) {
                index += 4;
                return null;
            }
            return parseNumber();
        }

        private String parseString() throws ParseException {
            expect('"');
            StringBuilder out = new StringBuilder();
            while (index < text.length()) {
                char ch = text.charAt(index++);
                if (ch == '"') {
                    return out.toString();
                }
                if (ch == '\\') {
                    if (index >= text.length()) {
                        throw new ParseException("bad escape");
                    }
                    char escaped = text.charAt(index++);
                    switch (escaped) {
                        case '"':
                        case '\\':
                        case '/':
                            out.append(escaped);
                            break;
                        case 'b':
                            out.append('\b');
                            break;
                        case 'f':
                            out.append('\f');
                            break;
                        case 'n':
                            out.append('\n');
                            break;
                        case 'r':
                            out.append('\r');
                            break;
                        case 't':
                            out.append('\t');
                            break;
                        case 'u':
                            if (index + 4 > text.length()) {
                                throw new ParseException("bad escape");
                            }
                            int code = Integer.parseInt(text.substring(index, index + 4), 16);
                            out.append((char) code);
                            index += 4;
                            break;
                        default:
                            throw new ParseException("bad escape");
                    }
                } else if (ch < 0x20) {
                    throw new ParseException("control");
                } else {
                    out.append(ch);
                }
            }
            throw new ParseException("unterminated string");
        }

        private Object parseNumber() throws ParseException {
            int start = index;
            if (peek('-')) {
                index++;
            }
            if (index >= text.length() || !isDigit(text.charAt(index))) {
                throw new ParseException("bad number");
            }
            while (index < text.length() && isDigit(text.charAt(index))) {
                index++;
            }
            boolean decimal = false;
            if (peek('.')) {
                decimal = true;
                index++;
                if (index >= text.length() || !isDigit(text.charAt(index))) {
                    throw new ParseException("bad number");
                }
                while (index < text.length() && isDigit(text.charAt(index))) {
                    index++;
                }
            }
            if (index < text.length() && (text.charAt(index) == 'e' || text.charAt(index) == 'E')) {
                decimal = true;
                index++;
                if (peek('+') || peek('-')) {
                    index++;
                }
                if (index >= text.length() || !isDigit(text.charAt(index))) {
                    throw new ParseException("bad number");
                }
                while (index < text.length() && isDigit(text.charAt(index))) {
                    index++;
                }
            }
            String literal = text.substring(start, index);
            if (!decimal) {
                try {
                    return Long.valueOf(literal);
                } catch (NumberFormatException ex) {
                    throw new ParseException("bad number");
                }
            }
            try {
                Double value = Double.valueOf(literal);
                if (value.isNaN() || value.isInfinite()) {
                    throw new ParseException("bad number");
                }
                return value;
            } catch (NumberFormatException ex) {
                throw new ParseException("bad number");
            }
        }

        private void expect(char ch) throws ParseException {
            if (!peek(ch)) {
                throw new ParseException("expected " + ch);
            }
            index++;
        }

        private boolean peek(char ch) {
            return index < text.length() && text.charAt(index) == ch;
        }

        private void skipSpace() {
            while (index < text.length()) {
                char ch = text.charAt(index);
                if (ch != ' ' && ch != '\n' && ch != '\r' && ch != '\t') {
                    return;
                }
                index++;
            }
        }

        private boolean done() {
            return index >= text.length();
        }

        private static boolean isDigit(char ch) {
            return ch >= '0' && ch <= '9';
        }
    }
}
