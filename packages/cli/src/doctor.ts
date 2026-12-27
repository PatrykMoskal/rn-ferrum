import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** What the checks can learn about a machine. */
export interface Machine {
  platform: NodeJS.Platform;
  nodeVersion: string;
  env: Record<string, string | undefined>;
  run(command: string, args: string[]): string | null; // null: missing command or failure
  listDir(path: string): string[] | null;              // null: no such directory
}

export interface CheckResult {
  name: string;
  ok: boolean;
  fix?: string;
}

const minNode = [22, 13] as const;
const minNdk = 28;
const androidTargets = ["aarch64-linux-android", "x86_64-linux-android"];
const iosTargets = ["aarch64-apple-ios", "aarch64-apple-ios-sim"];

export function thisMachine(): Machine {
  return {
    platform: process.platform,
    nodeVersion: process.versions.node,
    env: process.env,
    run(command, args) {
      try {
        return execFileSync(command, args, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        return null;
      }
    },
    listDir(path) {
      try {
        return readdirSync(path);
      } catch {
        return null;
      }
    },
  };
}

/** Checks that the machine can build a Rust module. Changes nothing. */
export function checkMachine(machine: Machine): CheckResult[] {
  const mac = machine.platform === "darwin";
  const works = (command: string, ...args: string[]) => machine.run(command, args) !== null;
  return [
    checkNode(machine.nodeVersion),
    check("cargo", works("cargo", "--version"), "Install Rust with rustup: https://rustup.rs"),
    check("cargo-ndk", works("cargo", "ndk", "--version"), "cargo install cargo-ndk"),
    ...checkAndroid(machine),
    ...checkRustTargets(machine, mac ? [...androidTargets, ...iosTargets] : androidTargets),
    ...(mac
      ? [
          check(
            "Xcode",
            works("xcodebuild", "-version"),
            "Install Xcode from the App Store, then run: " +
              "sudo xcode-select -s /Applications/Xcode.app",
          ),
          check("CocoaPods", works("pod", "--version"), "brew install cocoapods"),
        ]
      : []),
  ];
}

function check(name: string, ok: boolean, fix: string): CheckResult {
  return ok ? { name, ok } : { name, ok, fix };
}

function checkNode(version: string): CheckResult {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  const ok = major > minNode[0] || (major === minNode[0] && minor >= minNode[1]);
  const wanted = `Node ${minNode.join(".")} or later`;
  return check(wanted, ok, `Install ${wanted}. This is Node ${version}.`);
}

/** The SDK directory and the NDK in it. */
function checkAndroid(machine: Machine): CheckResult[] {
  const sdkName = "Android SDK";
  const ndkName = `Android NDK ${minNdk} or later`;
  const install =
    `install NDK ${minNdk} or later in Android Studio: ` +
    "SDK Manager > SDK Tools > NDK (Side by side)";
  const sdk = machine.env.ANDROID_HOME;
  if (!sdk || machine.listDir(sdk) === null) {
    const fix = sdk
      ? `ANDROID_HOME is wrong: ${sdk} does not exist. Set it to your Android SDK directory.`
      : "Set ANDROID_HOME to your Android SDK directory.";
    return [
      check(sdkName, false, fix),
      check(ndkName, false, `Set ANDROID_HOME, then ${install}.`),
    ];
  }
  // Each directory in ndk/ has a version as its name, such as 28.2.13676358.
  // Only the major version matters here.
  const versions = machine.listDir(join(sdk, "ndk")) ?? [];
  const ok = versions.some((version) => Number.parseInt(version, 10) >= minNdk);
  return [
    check(sdkName, true, ""),
    check(ndkName, ok, `In Android Studio, ${install}.`),
  ];
}

function checkRustTargets(machine: Machine, targets: string[]): CheckResult[] {
  const output = machine.run("rustup", ["target", "list", "--installed"]);
  const installed = new Set(output?.split(/\s+/));
  const rustup = output === null ? "Install rustup from https://rustup.rs, then run: " : "";
  return targets.map((target) =>
    check(`Rust target ${target}`, installed.has(target), `${rustup}rustup target add ${target}`),
  );
}
