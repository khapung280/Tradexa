import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tokenRef, type PushMessage, type PushTransport } from "./pushTransport.js";

export const PUSH_REGISTRATION_FILE = "push-registrations.json";

type StoredRegistration = { tokenRef: string; token: string; updatedAtMs: number };

export function registerDevice(outputRoot: string, token: string, nowMs: number): { ok: true; tokenRef: string } | { ok: false; reason: string } {
  if (token.trim().length < 20 || /\s/.test(token)) return { ok: false, reason: "invalid_device_token" };
  const file = join(outputRoot, PUSH_REGISTRATION_FILE);
  const current = readRegistrations(file);
  const ref = tokenRef(token);
  const next = current.filter((item) => item.tokenRef !== ref);
  next.push({ tokenRef: ref, token, updatedAtMs: nowMs });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ registrations: next })}\n`);
  return { ok: true, tokenRef: ref };
}

export async function notifyRegistrations(outputRoot: string, transport: PushTransport, message: Omit<PushMessage, "token">): Promise<string[]> {
  const results: string[] = [];
  for (const item of readRegistrations(join(outputRoot, PUSH_REGISTRATION_FILE))) {
    const result = await transport.send({ ...message, token: item.token });
    results.push(`${item.tokenRef}:${result.status}`);
  }
  return results;
}

export function registrationRefs(outputRoot: string): string[] {
  return readRegistrations(join(outputRoot, PUSH_REGISTRATION_FILE)).map((item) => item.tokenRef);
}

function readRegistrations(file: string): StoredRegistration[] {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { registrations?: StoredRegistration[] };
    return Array.isArray(parsed.registrations) ? parsed.registrations.filter((item) => typeof item.token === "string" && typeof item.tokenRef === "string") : [];
  } catch {
    return [];
  }
}
