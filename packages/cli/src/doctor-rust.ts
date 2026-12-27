import { atLeast, check, type CheckResult } from "./check.ts";
import type { Machine, Platform } from "./machine.ts";

// The code generator, uniffi-bindgen-react-native, needs this version. So does the template.
const minRust = [1, 88] as const;

const installRust = "Install Rust with rustup: https://rustup.rs";

export function checkRust(machine: Machine, platforms: Platform[]): CheckResult[] {
  const targets: string[] = [];
  if (platforms.includes("android")) {
    targets.push("aarch64-linux-android", "x86_64-linux-android");
  }
  if (platforms.includes("ios") && machine.platform === "darwin") {
    const simulator = machine.arch === "x64" ? "x86_64-apple-ios" : "aarch64-apple-ios-sim";
    targets.push("aarch64-apple-ios", simulator);
  }

  const found = findToolchain(machine);
  const toolchain = "name" in found ? found.name : null;
  // Each command names its toolchain. rustup installs a missing toolchain when
  // it has to pick one, and this check must not change the machine.
  const run = (command: string, ...args: string[]) =>
    toolchain && machine.run(command, [`+${toolchain}`, ...args]);
  const checkWith = (name: string, ok: boolean, fix: string) =>
    check(name, ok, toolchain ? fix : `First fix "Rust from rustup". Then run: ${fix}`);

  const version = /^rustc (\d+\.\d+)/.exec(run("rustc", "--version") ?? "")?.[1] ?? "0.0";
  const list =
    toolchain && machine.run("rustup", ["target", "list", "--installed", "--toolchain", toolchain]);
  const installed = new Set(list?.split(/\s+/));
  const results = [
    check("Rust from rustup", toolchain !== null, "fix" in found ? found.fix : ""),
    checkWith(`Rust ${minRust.join(".")} or later`, atLeast(version, minRust), "rustup update"),
    ...targets.map((target) =>
      checkWith(`Rust target ${target}`, installed.has(target), `rustup target add ${target}`),
    ),
  ];
  if (platforms.includes("android")) {
    const ok = Boolean(run("cargo", "ndk", "--version"));
    results.push(checkWith("cargo-ndk", ok, "cargo install cargo-ndk"));
  }
  return results;
}

/** The rustup toolchain that `cargo` uses in this directory. */
function findToolchain(machine: Machine): { name: string } | { fix: string } {
  const toolchains = machine.run("rustup", ["toolchain", "list"]);
  const cargo = machine.run("which", ["cargo"])?.trim();
  const notFromRustup =
    `${cargo} is not from rustup, so it cannot build for phones. ` +
    "Uninstall that Rust (for Homebrew: brew uninstall rust)";
  if (toolchains === null) {
    return { fix: cargo ? `${notFromRustup}. ${installRust}` : installRust };
  }
  // rustup before 1.28 writes "override" and not "active".
  const name = /^(\S+) \(.*\b(?:active|override)\b/m.exec(toolchains)?.[1];
  if (name === undefined) {
    return {
      fix:
        "No installed toolchain is active in this directory. Run: rustup toolchain install. " +
        "If that is not a command of your rustup, run first: rustup self update",
    };
  }
  // Only the cargo of rustup accepts `+toolchain`.
  if (machine.run("cargo", [`+${name}`, "--version"]) === null) {
    return {
      fix: cargo
        ? `${notFromRustup}, or put ~/.cargo/bin before it in PATH.`
        : "Put ~/.cargo/bin in PATH.",
    };
  }
  return { name };
}
