import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";

/** Existing halt database path. The file is historical safety state, not a trading workflow. */
export const DEFAULT_DEMO_DATABASE_PATH = resolve("data/tradexa-demo.db");

/** Reads the latest halt note without creating or clearing it. Any other state stays fail-closed. */
export function readEmergencyHalt(dbPath: string): "fail_closed" | "separately_cleared" {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 2_000 });
    const row = db.prepare(`
      SELECT detail FROM demo_audit_events WHERE kind = 'emergency_halt' ORDER BY created_at DESC LIMIT 1
    `).get() as { detail: string } | undefined;
    return row?.detail === "separately_authorized_clear" ? "separately_cleared" : "fail_closed";
  } catch {
    return "fail_closed";
  } finally {
    db?.close();
  }
}
