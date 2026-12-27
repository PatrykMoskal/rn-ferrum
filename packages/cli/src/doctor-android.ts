import { join, resolve } from "node:path";
import { check, type CheckResult } from "./check.ts";
import type { Machine } from "./machine.ts";

const minNdk = 28;
const ndkName = `NDK ${minNdk} or later`;

export function checkAndroid(machine: Machine): CheckResult[] {
  return [checkSdk(machine), checkNdk(machine)];
}

/**
 * The SDK that Gradle uses for an app without `sdk.dir` in local.properties.
 * As in the Android Gradle Plugin 9.2.1 (SdkLocator): it ignores a variable
 * that names no directory, and stops if the two variables name different ones.
 */
function checkSdk(machine: Machine): CheckResult {
  const { ANDROID_HOME: home, ANDROID_SDK_ROOT: root } = machine.env;
  const homeExists = isDirectory(machine, home);
  const rootExists = isDirectory(machine, root);
  if (homeExists && rootExists && resolve(home!) !== resolve(root!)) {
    const fix =
      `ANDROID_HOME is ${home}, but ANDROID_SDK_ROOT is ${root}. ` +
      "Gradle accepts only one directory. Unset ANDROID_SDK_ROOT, which is the old name.";
    return check("Android SDK", false, fix);
  }
  const fix = home
    ? `Set ANDROID_HOME to your Android SDK directory. It is ${home}, which does not exist.`
    : "Set ANDROID_HOME to your Android SDK directory.";
  return check("Android SDK", homeExists || rootExists, fix);
}

/** The NDK that cargo-ndk uses. */
function checkNdk(machine: Machine): CheckResult {
  const { path, variable } = findNdk(machine);
  const properties = path === null ? null : machine.readFile(join(path, "source.properties"));
  const version = Number(/^Pkg\.Revision = (\d+)/m.exec(properties ?? "")?.[1] ?? 0);
  const fix = variable
    ? `${variable} is ${machine.env[variable]}, which is not ${ndkName}. cargo-ndk uses it ` +
      "before the NDKs of the Android SDK. Unset it, or set it to the directory of such an NDK."
    : (isDirectory(machine, machine.env.ANDROID_HOME)
        ? "In"
        : "Set ANDROID_HOME to your Android SDK directory. If this check still fails, then in") +
      ` Android Studio, install ${ndkName}: SDK Manager > SDK Tools > NDK (Side by side).`;
  return check(`Android ${ndkName}`, version >= minNdk, fix);
}

/** As `derive_ndk_path` in cargo-ndk 4.1.2: in each list, only the first variable that is set. */
function findNdk(machine: Machine): { path: string | null; variable?: string } {
  const { env } = machine;
  const firstSet = (...names: string[]) => names.find((name) => env[name] !== undefined);

  const variable = firstSet("ANDROID_NDK_HOME", "ANDROID_NDK_ROOT", "ANDROID_NDK_PATH", "NDK_HOME");
  if (variable !== undefined) {
    const path = env[variable]!;
    return { path: newestNdk(machine, path) ?? path, variable };
  }
  const sdkVariable = firstSet("ANDROID_HOME", "ANDROID_SDK_ROOT", "ANDROID_SDK_HOME");
  const standardSdk = machine.platform === "darwin" ? "Library/Android/sdk" : "Android/Sdk";
  const path =
    (sdkVariable && newestNdk(machine, join(env[sdkVariable]!, "ndk"))) ??
    newestNdk(machine, join(env.HOME ?? "", standardSdk, "ndk"));
  return { path };
}

/** The NDK with the highest version in a directory with one NDK for each version. */
function newestNdk(machine: Machine, directory: string): string | null {
  const newest = machine
    .listDir(directory)
    ?.filter((name) => /^\d+\.\d+\.\d+/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  return newest === undefined ? null : join(directory, newest);
}

function isDirectory(machine: Machine, path: string | undefined): boolean {
  return Boolean(path) && machine.listDir(path!) !== null;
}
