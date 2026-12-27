import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

interface CargoPackage {
  manifest_path: string;
  targets: { name: string; kind: string[] }[];
  dependencies: { path?: string }[];
}

export interface Crate {
  package: CargoPackage;
  workspaceDir: string;
  targetDir: string;
}

/** What `cargo metadata` tells about the crate in `crateDir`. It needs no network. */
export function readCrate(crateDir: string): Crate {
  const manifest = join(crateDir, "Cargo.toml");
  const metadata: {
    target_directory: string;
    workspace_root: string;
    packages: CargoPackage[];
  } = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--no-deps", "--format-version", "1", "--manifest-path", manifest],
      {
        // So that cargo reads the toolchain file and the config of the module.
        // Without the directory, cargo itself reports the missing manifest.
        cwd: existsSync(crateDir) ? crateDir : undefined,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      },
    ),
  );
  // In a workspace, the metadata also lists the other members.
  const found = metadata.packages.find((p) => resolve(p.manifest_path) === manifest);
  if (!found) throw new Error(`${manifest} has no [package].`);
  return {
    package: found,
    workspaceDir: metadata.workspace_root,
    targetDir: metadata.target_directory,
  };
}

/** The name of the dynamic library of the crate, without `lib` and the extension. */
export function libraryName(crate: Crate): string {
  const target = crate.package.targets.find((t) => t.kind.includes("cdylib"));
  if (!target) {
    throw new Error(
      `${crate.package.manifest_path} has no cdylib. ` +
        'Add crate-type = ["lib", "cdylib"] under [lib].',
    );
  }
  return target.name.replaceAll("-", "_");
}
