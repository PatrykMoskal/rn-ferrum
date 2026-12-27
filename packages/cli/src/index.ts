#!/usr/bin/env node
import { relative } from "node:path";
import { parseArgs } from "node:util";
import { createModule } from "./create.ts";
import { checkMachine, thisMachine } from "./doctor.ts";
import { nodeBindings } from "./node-bindings.ts";

const [command, ...rest] = process.argv.slice(2);

if (command === "node-bindings" && rest.length === 0) {
  try {
    nodeBindings(process.cwd());
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} else if (command === "create") {
  try {
    create(rest);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} else if (command === "doctor" && rest.length === 0) {
  for (const { name, ok, fix } of checkMachine(thisMachine())) {
    console.log(`${ok ? "ok  " : "fail"}  ${name}`);
    if (!ok) {
      console.log(`      fix: ${fix}`);
      process.exitCode = 1;
    }
  }
} else {
  console.error(
    "Usage: ferrum create <name> [--local <path to rn-ferrum>]\n" +
      "       ferrum doctor\n" +
      "       ferrum node-bindings   (run it in the module directory)",
  );
  process.exitCode = 1;
}

function create(args: string[]): void {
  const { values, positionals } = parseArgs({
    args,
    options: { local: { type: "string" } },
    allowPositionals: true,
  });
  const [name, ...extra] = positionals;
  if (name === undefined || extra.length > 0) {
    throw new Error("Usage: ferrum create <name> [--local <path to rn-ferrum>]");
  }
  const moduleDir = createModule({ name, parentDir: process.cwd(), localRepo: values.local });
  console.log(`Created ${relative(process.cwd(), moduleDir)}. Read its README.md.`);
}
