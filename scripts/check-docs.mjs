// Checks the documents: each relative link works, and the Rust and TypeScript
// examples are in examples/guide, where the tests run them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(path, "utf8");
const files = (directory) => readdirSync(join(repo, directory)).map((name) => join(repo, directory, name));

const documents = [
  ...["README.md", "CHANGELOG.md", "modules/image/README.md", "packages/cli/README.md"].map((path) =>
    join(repo, path),
  ),
  ...files("guide"),
];
const examples = ["rust/src", "app", "test"]
  .flatMap((directory) => files(`examples/guide/${directory}`))
  .map(read)
  .join("\n");

const withoutCode = (text) => text.replace(/^```.*?^```$/gms, "");

/** The anchors that GitHub makes from the headings. */
const anchors = (path) =>
  [...withoutCode(read(path)).matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
    heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replaceAll(" ", "-"),
  );

const problems = [];
for (const path of documents) {
  const report = (problem) => problems.push(`${relative(repo, path)}: ${problem}`);
  const text = read(path);

  for (const [, link] of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:/.test(link)) continue;
    const [file, anchor] = link.split("#");
    const target = file ? resolve(dirname(path), file) : path;
    if (!existsSync(target)) report(`${link} does not exist`);
    else if (anchor && !anchors(target).includes(anchor)) report(`${link} has no such heading`);
  }

  // A document can leave out code between two empty lines.
  for (const [, code] of text.matchAll(/^```(?:rust|tsx?)\n(.*?)^```$/gms)) {
    for (const part of code.trimEnd().split(/\n{2,}/)) {
      if (!examples.includes(part)) report(`this code is not in examples/guide:\n${part}`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
