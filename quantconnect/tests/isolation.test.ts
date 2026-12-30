import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORBIDDEN = [
  /from\s+["'][^"']*src\//,
  /from\s+["']\.\.\/\.\.\/src\//,
  /from\s+["'][^"']*\/forex\//,
  /from\s+["'][^"']*stocks\//,
  /from\s+["'][^"']*oanda\//,
  /from\s+["'][^"']*jforex\//,
];

function walk(directory: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      found.push(...walk(path));
      continue;
    }
    if (path.endsWith(".ts") || path.endsWith(".js")) {
      found.push(path);
    }
  }
  return found;
}

describe("quantconnect isolation", () => {
  it("does not import existing Tradexa Forex or Stock modules", () => {
    const files = walk(ROOT);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const pattern of FORBIDDEN) {
        expect(text, file).not.toMatch(pattern);
      }
    }
  });
});
