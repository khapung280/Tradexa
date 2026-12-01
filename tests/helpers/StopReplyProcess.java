import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/**
 * Answers a stop request read from stdin, then stays alive until the test kills it.
 * No network, files, or broker calls.
 */
public final class StopReplyProcess {
    private StopReplyProcess() {
    }

    public static void main(String[] args) throws Exception {
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = input.readLine()) != null) {
            int at = line.indexOf("\"id\":\"");
            if (at < 0 || !line.contains("\"op\":\"stop\"")) {
                continue;
            }
            String id = line.substring(at + 6, line.indexOf('"', at + 6));
            System.out.println("{\"v\":1,\"kind\":\"response\",\"id\":\"" + id
                    + "\",\"ok\":true,\"code\":\"stopped\",\"connection\":\"stopped\"}");
            System.out.flush();
        }
        Thread.sleep(120_000L);
    }
}
