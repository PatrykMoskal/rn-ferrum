import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { libraryName, readCrate } from "./cargo.ts";
import { systemProblem } from "./system.ts";

/**
 * Builds the Rust crate in `<moduleDir>/rust` for this machine and writes its
 * Node bindings to `<moduleDir>/.ferrum/node`.
 */
export function nodeBindings(moduleDir: string): void {
  const problem = systemProblem(process.platform);
  if (problem !== null) throw new Error(problem);
  const root = resolve(moduleDir);
  const rustDir = join(root, "rust");
  const library = hostLibrary(rustDir);
  cargo(rustDir, ["build"]);

  const require = createRequire(join(root, "package.json"));
  const ubrn = dirname(require.resolve("uniffi-bindgen-react-native/package.json"));
  // Not ubrn's bin/cli.cjs: it breaks paths that contain a space.
  // The generator works only when it runs in the Rust directory.
  cargo(rustDir, [
    "run",
    "--quiet",
    "--manifest-path",
    join(ubrn, "crates", "ubrn_cli", "Cargo.toml"),
    "--",
    "generate",
    "napi",
    "bindings",
    "--library",
    library,
    "--lib-absolute",
    "--no-format",
    "--ts-dir",
    join(root, ".ferrum", "node"),
  ]);
}

/** The path where `cargo build` puts the dynamic library of the crate. */
function hostLibrary(rustDir: string): string {
  const crate = readCrate(rustDir);
  const extension = process.platform === "darwin" ? "dylib" : "so";
  return join(crate.targetDir, "debug", `lib${libraryName(crate)}.${extension}`);
}

function cargo(cwd: string, args: string[]): void {
  execFileSync("cargo", args, { cwd, stdio: "inherit" });
}
