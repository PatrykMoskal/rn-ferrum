#!/usr/bin/env node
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
    "Usage: ferrum doctor\n" +
      "       ferrum node-bindings   (run it in the module directory)",
  );
  process.exitCode = 1;
}
