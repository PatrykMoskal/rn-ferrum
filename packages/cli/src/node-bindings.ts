import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

interface CargoMetadata {
  target_directory: string;
  packages: { manifest_path: string; targets: { name: string; kind: string[] }[] }[];
}

/**
 * Builds the Rust crate in `<moduleDir>/rust` for this machine and writes its
 * Node bindings to `<moduleDir>/.ferrum/node`.
 */
export function nodeBindings(moduleDir: string): void {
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
  const manifest = join(rustDir, "Cargo.toml");
  const metadata: CargoMetadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--no-deps", "--format-version", "1", "--manifest-path", manifest],
      {
        // So that cargo reads the toolchain file and the config of the module.
        // Without the directory, cargo itself reports the missing manifest.
        cwd: existsSync(rustDir) ? rustDir : undefined,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      },
    ),
  );
  // In a workspace, the metadata also lists the other members.
  const target = metadata.packages
    .find((p) => resolve(p.manifest_path) === manifest)
    ?.targets.find((t) => t.kind.includes("cdylib"));
  if (!target) {
    throw new Error(`${manifest} has no cdylib. Add crate-type = ["lib", "cdylib"] under [lib].`);
  }
  const extension = process.platform === "darwin" ? "dylib" : "so";
  const name = target.name.replaceAll("-", "_");
  return join(metadata.target_directory, "debug", `lib${name}.${extension}`);
}

function cargo(cwd: string, args: string[]): void {
  execFileSync("cargo", args, { cwd, stdio: "inherit" });
}
