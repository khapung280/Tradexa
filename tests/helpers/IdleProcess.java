/** Stays alive until the test kills it. No network, files, or broker calls. */
public final class IdleProcess {
    private IdleProcess() {
    }

    public static void main(String[] args) throws InterruptedException {
        Thread.sleep(120_000L);
    }
}
