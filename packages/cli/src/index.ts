#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { cliVersion, createModule, isPacked } from "./create.ts";
import { checkMachine } from "./doctor.ts";
import { thisMachine, type Platform } from "./machine.ts";
import { nodeBindings } from "./node-bindings.ts";
import { checkPackage, recordBuild } from "./package.ts";

const usage = `Usage: ferrum create <name> [--local <path to rn-ferrum>]
       ferrum doctor [--ios] [--android]
       ferrum --version

In the directory of a module, usually from its scripts:
       ferrum node-bindings
       ferrum record-build <ios|android> <build command>
       ferrum check-package`;

const commands: Record<string, (args: string[]) => void> = {
  create,
  doctor,
  "node-bindings": (args) => {
    parseArgs({ args });
    nodeBindings(process.cwd());
  },
  "record-build": ([platform, ...command]) => {
    if ((platform !== "ios" && platform !== "android") || command.length === 0) {
      throw new Error(usage);
    }
    recordBuild(process.cwd(), platform, command);
  },
  "check-package": (args) => {
    parseArgs({ args });
    const problems = checkPackage(process.cwd());
    if (problems.length > 0) throw new Error(problems.join("\n"));
  },
};

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

function main([name, ...args]: string[]): void {
  const isHelp = (arg: string | undefined) => arg === "--help" || arg === "-h";
  // After the platform, the options belong to the build command.
  const own = name === "record-build" ? args.slice(0, 1) : args;
  if (name === "--version") {
    console.log(cliVersion);
  } else if ([name, ...own].some(isHelp)) {
    console.log(usage);
  } else if (name !== undefined && Object.hasOwn(commands, name)) {
    commands[name]!(args);
  } else {
    throw new Error(usage);
  }
}

function create(args: string[]): void {
  const { values, positionals } = parseArgs({
    args,
    options: { local: { type: "string" } },
    allowPositionals: true,
  });
  const [name, ...extra] = positionals;
  if (name === undefined || extra.length > 0) throw new Error(usage);
  const moduleDir = createModule({ name, parentDir: process.cwd(), localRepo: values.local });
  console.log(`Created ${relative(process.cwd(), moduleDir)}. Read its README.md.`);
  if (values.local === undefined) {
    console.log(
      `The module needs rn-ferrum ${cliVersion} from npm and crates.io. ` +
        "If that version is not there, create the module with --local.",
    );
  } else if (isPacked(values.local)) {
    console.log(
      `\nThe module refers to ${values.local} with relative paths. ` +
        "Keep both in the same repository, and commit both.",
    );
  } else {
    console.log(
      `\nThe module refers to a directory on this computer. Before you share it, use the ` +
        `versions of rn-ferrum in place of the paths:\n` +
        `  package.json: "rn-ferrum": "${cliVersion}"\n` +
        `  rust/Cargo.toml: rn-ferrum = "=${cliVersion}"`,
    );
  }
}

function doctor(args: string[]): void {
  const { values } = parseArgs({
    args,
    options: { ios: { type: "boolean" }, android: { type: "boolean" } },
  });
  const platforms = (["ios", "android"] as Platform[]).filter((platform) => values[platform]);
  // A build runs cargo in rust/. That directory can have its own toolchain.
  const inModule = existsSync(join("rust", "Cargo.toml"));
  if (inModule) console.log("Checks the tools for rust/. Run the fixes in that directory.");
  const machine = thisMachine({ cwd: inModule ? "rust" : undefined });
  const results = checkMachine(machine, platforms.length > 0 ? platforms : undefined);
  for (const { name, ok, fix } of results) {
    console.log(`${ok ? "ok  " : "fail"}  ${name}`);
    if (!ok) {
      console.log(`      fix: ${fix}`);
      process.exitCode = 1;
    }
  }
}
