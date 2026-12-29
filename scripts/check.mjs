// `bun run check`: all checks that need no phone and no simulator.
// The groups run at the same time, and the steps of a group one after the other.
// `bun run check <group> ...` runs only these groups, for a computer with few processors.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));

const runtime = "crates/rn-ferrum";
const image = "modules/image";
const imageCrate = "modules/image/rust";
const cli = "packages/cli";
const guide = "examples/guide";
const guideCrate = "examples/guide/rust";

/** Each step is a directory and a command. */
const first = [[cli, "bun run build"]];
const groups = {
  runtime: [
    [runtime, "cargo fmt --check"],
    [runtime, "cargo clippy --locked --quiet --all-targets -- -D warnings"],
    [runtime, "cargo test --locked --quiet"],
  ],
  image: [
    [imageCrate, "cargo fmt --check"],
    [imageCrate, "cargo clippy --locked --quiet --all-targets -- -D warnings"],
    [image, "bun run test"],
    // The guide uses the bindings that the tests of the image module make.
    [guideCrate, "cargo fmt --check"],
    [guideCrate, "cargo clippy --locked --quiet --all-targets -- -D warnings"],
    [guide, "bun run test"],
    [guide, "bun run typecheck"],
  ],
  cli: [[cli, "bun run test"]],
  other: [
    [cli, "rustfmt --check --edition 2021 template/rust/src/lib.rs test/fixtures/add/src/lib.rs"],
    [image, "bun run typecheck"],
    ["examples/expo", "bun run typecheck"],
    [".", "node scripts/notices.mjs --check"],
    [".", "node scripts/check-docs.mjs"],
  ],
};

const names = process.argv.slice(2);
const unknown = names.filter((name) => !Object.hasOwn(groups, name));
if (unknown.length > 0) {
  console.error(`No group ${unknown.join(", ")}. The groups are: ${Object.keys(groups).join(", ")}.`);
  process.exit(1);
}
const chosen = Object.entries(groups).filter(([name]) => names.length === 0 || names.includes(name));

const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)} s`;

/** Prints the output of a step only if the step fails. */
function run(group, [directory, command]) {
  const start = performance.now();
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(command, { cwd: join(repo, directory), shell: true });
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    child.on("close", (code) => {
      const ok = code === 0;
      console.log(`${ok ? "ok  " : "FAIL"}  ${group}: ${command}, in ${directory} (${seconds(start)})`);
      if (!ok) console.log(output);
      resolve(ok);
    });
  });
}

async function runGroup([group, steps]) {
  let ok = true;
  for (const step of steps) ok = (await run(group, step)) && ok;
  return ok;
}

const start = performance.now();
const isBuilt = await runGroup(["cli", first]);
const results = isBuilt ? await Promise.all(chosen.map(runGroup)) : [false];
const failed = results.includes(false);
console.log(`${failed ? "Some checks failed" : "All checks passed"} in ${seconds(start)}.`);
process.exitCode = failed ? 1 : 0;
