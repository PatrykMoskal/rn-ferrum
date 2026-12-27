import { atLeast, check, type CheckResult } from "./check.ts";
import { checkAndroid } from "./doctor-android.ts";
import { checkRust } from "./doctor-rust.ts";
import type { Machine, Platform } from "./machine.ts";
import { systemProblem } from "./system.ts";

const minNode = [22, 13] as const;

/**
 * Checks that the machine can build a Rust module for `platforms`. Changes nothing.
 * The default is each platform that this system can build for.
 */
export function checkMachine(machine: Machine, platforms?: Platform[]): CheckResult[] {
  const problem = systemProblem(machine.platform);
  if (problem !== null) return [check("macOS or Linux", false, problem)];

  const mac = machine.platform === "darwin";
  const wanted = platforms ?? (mac ? ["ios", "android"] : ["android"]);
  const results = [checkNode(machine.nodeVersion), checkBun(machine), ...checkRust(machine, wanted)];
  if (wanted.includes("android")) results.push(...checkAndroid(machine));
  if (wanted.includes("ios")) results.push(...(mac ? checkXcode(machine) : [needsMac]));
  return results;
}

function checkNode(version: string): CheckResult {
  const wanted = `Node ${minNode.join(".")} or later`;
  return check(wanted, atLeast(version, minNode), `Install ${wanted}. This is Node ${version}.`);
}

function checkBun(machine: Machine): CheckResult {
  const ok = machine.run("bun", ["--version"]) !== null;
  return check("Bun", ok, "Install Bun: https://bun.sh");
}

const needsMac = check("macOS", false, "Use a Mac. Builds for iOS need Xcode, which needs macOS.");

function checkXcode(machine: Machine): CheckResult[] {
  return [
    check(
      "Xcode",
      machine.run("xcodebuild", ["-version"]) !== null,
      "Install Xcode from the App Store, then run: " +
        "sudo xcode-select -s /Applications/Xcode.app",
    ),
    check("CocoaPods", machine.run("pod", ["--version"]) !== null, "brew install cocoapods"),
  ];
}
