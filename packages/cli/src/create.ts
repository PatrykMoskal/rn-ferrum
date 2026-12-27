import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Beside dist/, in the repository and in the installed package.
const template = fileURLToPath(new URL("../template", import.meta.url));

const namePattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// Names that give a valid npm name but a crate that does not work.
const rustNames = new Set(
  (
    "abstract alloc as async await become box break const continue core crate do dyn else " +
    "enum extern false final fn for gen if impl in let loop macro match mod move mut " +
    "override priv pub ref return self static std struct super test trait true try type " +
    "typeof unsafe unsized use virtual where while yield"
  ).split(" "),
);

// The crates that the template depends on. A module with one of these names does not build.
const dependencyNames = new Set(["rn-ferrum", "uniffi", "thiserror"]);

/**
 * Writes a new module to `<parentDir>/<name>` and returns that directory.
 * `localRepo` is an rn-ferrum repository to depend on, in place of the
 * published packages.
 */
export function createModule(options: {
  name: string;
  parentDir: string;
  localRepo?: string;
}): string {
  const { name, parentDir, localRepo } = options;
  const crate = name.replaceAll("-", "_");
  if (!namePattern.test(name)) {
    throw new Error(
      `Invalid module name "${name}". Use lowercase letters, digits and single hyphens. ` +
        "Start with a letter.",
    );
  }
  if (rustNames.has(crate) || dependencyNames.has(name)) {
    throw new Error(`The name "${name}" is reserved. Choose another name.`);
  }
  const values: Record<string, string> = {
    name,
    crate,
    ...dependencies(localRepo),
  };

  const moduleDir = resolve(parentDir, name);
  try {
    // Fails on an existing directory, so no file is overwritten.
    mkdirSync(moduleDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(`${moduleDir} already exists.`);
  }
  for (const entry of readdirSync(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    // npm does not pack .gitignore files.
    const path = relative(template, source).replace(/^_gitignore$/, ".gitignore");
    const target = join(moduleDir, path);
    const text = readFileSync(source, "utf8").replace(
      /\{\{(\w+)\}\}/g,
      (placeholder, key: string) => values[key] ?? placeholder,
    );
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return moduleDir;
}

/** The values for the dependencies on rn-ferrum, for Cargo.toml and package.json. */
function dependencies(localRepo: string | undefined) {
  if (localRepo === undefined) {
    return { runtimeDependency: '"0.1"', cliDependency: "^0.1.0" };
  }
  const repo = resolve(localRepo);
  const crate = join(repo, "crates", "rn-ferrum");
  const cli = join(repo, "packages", "cli");
  if (!existsSync(join(crate, "Cargo.toml")) || !existsSync(join(cli, "dist", "index.js"))) {
    throw new Error(
      `${repo} is not an rn-ferrum repository with a built CLI. ` +
        "Give its root directory, and run `bun install` there first.",
    );
  }
  // JSON.stringify also gives a valid TOML string. package.json has the quotes already.
  return {
    runtimeDependency: `{ path = ${JSON.stringify(crate)} }`,
    cliDependency: JSON.stringify(`file:${cli}`).slice(1, -1),
  };
}
