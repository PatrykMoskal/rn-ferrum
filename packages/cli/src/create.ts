import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nameProblem } from "./names.ts";

// Beside dist/, in the repository and in the installed package.
const template = fileURLToPath(new URL("../template", import.meta.url));

export const cliVersion: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

/**
 * Writes a new module to `<parentDir>/<name>` and returns that directory.
 * `localRepo` is an rn-ferrum repository to depend on, in place of the
 * packages with the version of this CLI.
 */
export function createModule(options: {
  name: string;
  parentDir: string;
  localRepo?: string;
}): string {
  const { name, parentDir, localRepo } = options;
  const problem = nameProblem(name, npmDependencies());
  if (problem !== null) throw new Error(`The name "${name}" does not work. ${problem}`);
  const values: Record<string, string> = {
    name,
    crate: name.replaceAll("-", "_"),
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
  try {
    copyTemplate(moduleDir, values);
  } catch (error) {
    rmSync(moduleDir, { recursive: true, force: true });
    throw error;
  }
  return moduleDir;
}

/** Copies the template and replaces each `{{key}}` with its value. */
function copyTemplate(moduleDir: string, values: Record<string, string>): void {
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
}

function npmDependencies(): string[] {
  const manifest = JSON.parse(readFileSync(join(template, "package.json"), "utf8"));
  return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
}

/** The values for the dependencies on rn-ferrum, for Cargo.toml and package.json. */
function dependencies(localRepo: string | undefined) {
  if (localRepo === undefined) {
    // Exact, because the crate and the CLI are released together.
    return { runtimeDependency: `"=${cliVersion}"`, cliDependency: cliVersion };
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
