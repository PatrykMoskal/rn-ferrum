import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repo = fileURLToPath(new URL("../../..", import.meta.url));
export const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** A new directory that is removed after the test. Also takes `{ after }` for a whole file. */
export function directory(t: { after(cleanUp: () => void): void }): string {
  const path = mkdtempSync(join(tmpdir(), "ferrum-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** Writes files, given as `{ "path/in/root": "text" }`. */
export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}
