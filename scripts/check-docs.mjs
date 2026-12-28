// Checks the documents:
//
// - Each relative link works. In a README that ships in a package, it stays in
//   the package, because npm shows that file alone.
// - Each Rust and TypeScript example is in one file of examples/guide, with the
//   same lines. `bun run check` compiles or typechecks all of these files, and
//   the tests run most of them. No example ends in the middle of a block.
// - Each code block has a fence and a known language, so no example misses the
//   check above.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(repo, path), "utf8");
const files = (directory) => readdirSync(join(repo, directory)).map((name) => join(directory, name));

const packages = ["crates/rn-ferrum", "modules/image", "packages/cli", "packages/cli/template"];
const documents = [
  "README.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  ...files("guide"),
  ...packages.map((directory) => join(directory, "README.md")),
];
const examples = ["rust/src", "app", "test"]
  .flatMap((directory) => files(`examples/guide/${directory}`))
  .map((path) => ({ extension: extname(path), text: `\n${read(path)}` }));
const extensions = { rust: [".rs"], ts: [".ts", ".mts", ".tsx"], tsx: [".tsx"] };
/** Blocks that are not in a file of examples/guide. */
const otherLanguages = ["mermaid", "properties", "sh", "text"];

/** The template has the names of the module in the examples. */
const readDocument = (path) =>
  read(path).replaceAll("{{name}}", "my-native").replaceAll("{{crate}}", "my_native");

/** Separates code blocks from the text. A block can be in a list, with spaces before it. */
function parse(document) {
  const blocks = [];
  const text = [];
  let block;
  for (const line of document.split("\n")) {
    const [, indent, marks, language] = /^(\s*(?:>\s*)*)(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    // The end can be longer than the start.
    if (block && marks?.startsWith(block.marks) && language.trim() === "") {
      blocks.push(block);
      block = undefined;
    } else if (block) {
      block.code += `${line.startsWith(block.indent) ? line.slice(block.indent.length) : line}\n`;
    } else if (marks) {
      block = { indent, marks, language: language.trim(), code: "" };
    } else {
      text.push(line);
    }
  }
  return { blocks, text: text.join("\n"), open: block };
}

/** The anchors that GitHub makes from the headings. */
const anchors = (path) =>
  [...parse(readFileSync(path, "utf8")).text.matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
    heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replaceAll(" ", "-"),
  );

const problems = [];
for (const path of documents) {
  const report = (problem) => problems.push(`${path}: ${problem}`);
  const { blocks, text, open } = parse(readDocument(path));
  const directory = join(repo, dirname(path));

  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:/.test(link)) continue;
    const [file, anchor] = link.split("#");
    const target = file ? resolve(directory, file) : join(repo, path);
    if (packages.includes(dirname(path)) && relative(directory, target).startsWith("..")) {
      report(`${link} leaves the package`);
    } else if (!existsSync(target)) report(`${link} does not exist`);
    else if (anchor && !anchors(target).includes(anchor)) report(`${link} has no such heading`);
  }

  // Markdown reads 4 spaces as a code block. The documents need them for nothing else.
  for (const [line] of text.matchAll(/^(?: {4}|\t).*\S.*$/gm)) {
    report(`this is a code block without a fence:\n${line}`);
  }
  if (open) report(`this code block has no end:\n${open.code}`);
  for (const { language, code } of blocks) {
    if (otherLanguages.includes(language)) continue;
    if (!Object.hasOwn(extensions, language)) {
      report(`"${language}" is not a language that this script knows:\n${code}`);
      continue;
    }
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
