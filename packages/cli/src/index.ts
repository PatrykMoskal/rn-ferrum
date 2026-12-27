#!/usr/bin/env node
import { relative } from "node:path";
import { parseArgs } from "node:util";
import { cliVersion, createModule } from "./create.ts";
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
  if (name === "--version") {
    console.log(cliVersion);
  } else if (isHelp(name) || (name !== "record-build" && args.some(isHelp))) {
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
  if (values.local !== undefined) {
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
  const results = checkMachine(thisMachine(), platforms.length > 0 ? platforms : undefined);
  for (const { name, ok, fix } of results) {
    console.log(`${ok ? "ok  " : "fail"}  ${name}`);
    if (!ok) {
      console.log(`      fix: ${fix}`);
      process.exitCode = 1;
    }
  }
}
