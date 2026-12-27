import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

export type Platform = "ios" | "android";

/** What the checks can learn about a machine. */
export interface Machine {
  platform: NodeJS.Platform;
  arch: string;
  nodeVersion: string;
  env: Record<string, string | undefined>;
  run(command: string, args: string[]): string | null; // null: missing command or failure
  listDir(path: string): string[] | null;              // null: no such directory
  readFile(path: string): string | null;               // null: no such file
}

/**
 * `cwd` is the directory for the commands. `timeout` is in milliseconds. A
 * command that takes longer counts as failed.
 */
export function thisMachine(options: { cwd?: string; timeout?: number } = {}): Machine {
  const { cwd, timeout = 30_000 } = options;
  return {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.versions.node,
    env: process.env,
    run: (command, args) =>
      orNull(() =>
        execFileSync(command, args, {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          // rustup must not install the toolchain of a rust-toolchain.toml.
          // rustup before 1.28.1 ignores this variable, see doctor-rust.ts.
          env: { ...process.env, RUSTUP_AUTO_INSTALL: "0" },
          timeout,
          killSignal: "SIGKILL",
        }),
      ),
    listDir: (path) => orNull(() => readdirSync(path)),
    readFile: (path) => orNull(() => readFileSync(path, "utf8")),
  };
}

function orNull<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}
