// Checks the documents:
//
// - Each relative link works. In a README that ships in a package, it stays in
//   the package, because npm shows that file alone.
// - Each Rust and TypeScript example is in one file of examples/guide, with the
//   same lines. `bun run check` compiles or typechecks all of these files, and
//   the tests run most of them. No example ends in the middle of a block.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(repo, path), "utf8");
const files = (directory) => readdirSync(join(repo, directory)).map((name) => join(directory, name));

const packages = ["modules/image", "packages/cli", "packages/cli/template"];
const documents = [
  "README.md",
  "CHANGELOG.md",
  ...files("guide"),
  ...packages.map((directory) => join(directory, "README.md")),
];
const examples = ["rust/src", "app", "test"]
  .flatMap((directory) => files(`examples/guide/${directory}`))
  .map((path) => ({ extension: extname(path), text: `\n${read(path)}` }));
const extensions = { rust: [".rs"], ts: [".ts", ".mts", ".tsx"], tsx: [".tsx"] };

/** The template has the names of the module in the examples. */
const readDocument = (path) =>
  read(path).replaceAll("{{name}}", "my-native").replaceAll("{{crate}}", "my_native");
const withoutCode = (text) => text.replace(/^```.*?^```$/gms, "");

/** The anchors that GitHub makes from the headings. */
const anchors = (path) =>
  [...withoutCode(readFileSync(path, "utf8")).matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
    heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replaceAll(" ", "-"),
  );

const problems = [];
for (const path of documents) {
  const report = (problem) => problems.push(`${path}: ${problem}`);
  const text = readDocument(path);
  const directory = join(repo, dirname(path));

  for (const [, link] of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:/.test(link)) continue;
    const [file, anchor] = link.split("#");
    const target = file ? resolve(directory, file) : join(repo, path);
    if (packages.includes(dirname(path)) && relative(directory, target).startsWith("..")) {
      report(`${link} leaves the package`);
    } else if (!existsSync(target)) report(`${link} does not exist`);
    else if (anchor && !anchors(target).includes(anchor)) report(`${link} has no such heading`);
  }

  for (const [, language, code] of text.matchAll(/^```(rust|tsx?)\n(.*?)^```$/gms)) {
    const isExample = ({ extension, text }) =>
      extensions[language].includes(extension) && text.includes(`\n${code}`);
    if (!examples.some(isExample)) {
      report(`no ${language} file in examples/guide has these lines:\n${code}`);
    }
    if (code.split("{").length !== code.split("}").length) {
      report(`this example has an open or a missing brace:\n${code}`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
