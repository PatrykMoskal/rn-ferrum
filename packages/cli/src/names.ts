import { builtinModules } from "node:module";
import { iosFrameworks } from "./ios-frameworks.ts";

const pattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const words = (text: string) => new Set(text.split(" "));

// Reserved words, and names of crates that each Rust program has.
const rust = words(
  "abstract alloc as async await become box break const continue core crate do dyn else " +
    "enum extern false final fn for gen if impl in let loop macro match mod move mut " +
    "override priv pub ref return self static std struct super test trait true try type " +
    "typeof unsafe unsized use virtual where while yield",
);

// The words that are not in the Rust list.
const javaScript = words(
  "arguments case catch class debugger default delete eval export finally function import " +
    "instanceof new null switch this throw var void with",
);
const java = words(
  "abstract assert boolean break byte case catch char class const continue default do double " +
    "else enum extends false final finally float for goto if implements import instanceof int " +
    "interface long native new null package private protected public return short static " +
    "strictfp super switch synchronized this throw throws transient true try void volatile while",
);

const crates = words("rn-ferrum thiserror uniffi");

// The libraries of the Android NDK, without "lib". The file systems of macOS
// ignore case, so `egl` also hides `libEGL.so`.
const androidLibraries = words(
  "aaudio amidi android binder_ndk c camera2ndk dl egl glesv1_cm glesv2 glesv3 icu jnigraphics " +
    "log m mediandk nativehelper nativewindow neuralnetworks openmaxal opensles sync vulkan z",
);

// CocoaPods pods and Android libraries that a React Native or Expo app has already.
const appLibraries = words(
  "appmodules expo fbjni hermes hermestooling hermesvm jsctooling jsi react reactnative " +
    "ubjs_react_native ubrn_jsi_player yoga",
);

/**
 * Why a module cannot have this name, or null. The rules follow the names that
 * uniffi-bindgen-react-native 0.31.0-8 generates from the name of the package.
 */
export function nameProblem(name: string, npmDependencies: string[]): string | null {
  if (!pattern.test(name)) {
    return "Use lowercase letters, digits and single hyphens. Start with a letter.";
  }
  const crate = name.replaceAll("-", "_");
  if (crates.has(name) || npmDependencies.includes(name)) {
    return "The module depends on a package with this name.";
  }
  if (name.startsWith("react-native")) {
    return 'The code generator removes "react-native" from the start of the native names.';
  }
  if (rust.has(crate)) return "It is a reserved name in Rust.";
  // The generated index.ts has `import * as <crate>`.
  if (javaScript.has(crate)) return "It is a reserved word in JavaScript.";
  // The Android package is `com.<name without hyphens>`.
  if (java.has(name.replaceAll("-", ""))) {
    return "It is a Java keyword, and the name without hyphens is part of the Android package.";
  }
  if (name === "index" || name === "initialized") {
    return "The generated index.ts uses this name itself.";
  }
  if (builtinModules.includes(name)) {
    return "Node has a built-in module with this name, and an import finds that one first.";
  }
  // The Rust code becomes <crate>.framework. The file system of macOS ignores
  // case, so an include of <Security/Security.h> would search security.framework.
  if (iosFrameworks.has(crate)) {
    return `iOS has a framework with this name. Use a different name, such as my-${name}.`;
  }
  // The Rust code becomes lib<crate>.so.
  if (androidLibraries.has(crate)) return "Android has a system library with this name.";
  if (appLibraries.has(crate)) return "React Native or Expo has a native library with this name.";
  return null;
}
