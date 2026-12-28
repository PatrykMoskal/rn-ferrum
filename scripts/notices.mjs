// Writes modules/image/THIRD_PARTY_NOTICES.md: the licenses of all code from
// others in the native library. `--check` only tells if the file is old.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const rust = join(repo, "modules/image/rust");
const output = join(repo, "modules/image/THIRD_PARTY_NOTICES.md");
const targets = [
  "aarch64-apple-ios",
  "aarch64-apple-ios-sim",
  "aarch64-linux-android",
  "x86_64-linux-android",
];

/** The crates that can be in the library for `target`: no build tools, macros or tests. */
function linkedCrates(target) {
  const args = ["metadata", "--format-version", "1", "--locked", "--filter-platform", target];
  const metadata = JSON.parse(
    execFileSync("cargo", args, { cwd: rust, encoding: "utf8", maxBuffer: Infinity }),
  );
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const isMacro = (id) => packages.get(id).targets.some(({ kind }) => kind.includes("proc-macro"));
  const linked = new Set([metadata.resolve.root]);
  for (const id of linked) {
    for (const { pkg, dep_kinds } of nodes.get(id).deps) {
      if (dep_kinds.some(({ kind }) => kind === null) && !isMacro(pkg)) linked.add(pkg);
    }
  }
  // The crates of this repository have no source.
  return [...linked].map((id) => packages.get(id)).filter(({ source }) => source !== null);
}

/** The license text to include. With a choice of licenses, it is MIT if possible. */
function licenseText(name, license, files) {
  const mit = files.find(([file]) => /mit/i.test(file));
  const general = files.find(([file]) => /^(licen[cs]e|copying)(\.\w+)?$/i.test(file));
  const chosen = (/\bMIT\b/.test(license) && mit) || general || files[0];
  if (chosen) return chosen[1].replaceAll("\r\n", "\n").trim();
  if (license === "MPL-2.0") return mpl;
  throw new Error(`${name} (${license}) has no license file. Add its text to scripts/notices.mjs.`);
}

const mpl = `This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.`;

function crateEntry({ name, version, license, repository, manifest_path }) {
  const directory = dirname(manifest_path);
  const files = readdirSync(directory)
    .filter((file) => /^(licen[cs]e|copying|unlicense)/i.test(file))
    .sort()
    .map((file) => [file, readFileSync(join(directory, file), "utf8")]);
  const source = `https://crates.io/crates/${name}/${version}`;
  return {
    line: `- ${name} ${version}, ${license}: <${repository ?? source}>`,
    text: licenseText(name, license, files),
  };
}

/** Lists the entries, and each license text one time. */
function sections(entries) {
  const byText = Map.groupBy(entries, ({ text }) => text);
  return [...byText].map(
    ([text, group]) => `${group.map(({ line }) => line).join("\n")}\n\n\`\`\`text\n${text}\n\`\`\`\n`,
  );
}

function crates() {
  const all = new Map(targets.flatMap(linkedCrates).map((p) => [`${p.name} ${p.version}`, p]));
  return [...all.keys()].sort().map((key) => crateEntry(all.get(key)));
}

/** The Rust standard library, from the notices that rustup installs with it. */
function standardLibrary() {
  const sysroot = execFileSync("rustc", ["--print", "sysroot"], { cwd: rust, encoding: "utf8" }).trim();
  const html = readFileSync(join(sysroot, "share/doc/rust/COPYRIGHT-library.html"), "utf8");
  const plain = (text) =>
    text
      .replace(/<[^>]*>/g, "")
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/&(lt|gt|quot|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[name]);
  // The other crates in the list are for tests, tools or other systems.
  const used =
    /^(addr2line|adler2|cfg-if|foldhash|gimli|hashbrown|libc|memchr|miniz_oxide|object|rustc-demangle) /;
  return html
    .split("<h3>📦 ")
    .slice(1)
    .map((part) => {
      const [, name, version] = /^(.*?)-(\d.*?)<\/h3>/.exec(part);
      const license = plain(/<b>License:<\/b>(.*?)<\/p>/s.exec(part)[1]).trim();
      const files = [
        ...part.matchAll(/<summary><code>(.*?)<\/code><\/summary>\s*<pre>(.*?)<\/pre>/gs),
      ].map(([, file, text]) => [file, plain(text)]);
      return { name, version, license, files };
    })
    .filter(({ name }) => used.test(`${name} `))
    .map(({ name, version, license, files }) => ({
      line: `- ${name} ${version}, ${license}: <https://crates.io/crates/${name}/${version}>`,
      text: licenseText(name, license, files),
    }));
}

const mit = `Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`;

const { devDependencies } = JSON.parse(
  readFileSync(join(repo, "modules/image/package.json"), "utf8"),
);
const generator = devDependencies["uniffi-bindgen-react-native"];

const header = `# Third-party notices

<!-- Written by scripts/notices.mjs. Do not edit. -->

This package contains code from other projects.
Each project keeps its own license.
Where a project gives a choice of licenses, this file has the text of one of them.

## Generated code

uniffi-bindgen-react-native ${generator} wrote the files in \`src\`, the build files in \`android\`, and the \`.podspec\` file.
Its license is MPL-2.0.
The source code is at <https://github.com/jhugman/uniffi-bindgen-react-native>.

## Rust crates in the native library

The list comes from \`cargo metadata\`.
It can contain crates that the linker removed from the library.

`;
const standardLibraryTitle = "## Rust standard library\n";

// Not part of the check: this text depends on the installed version of Rust.
const standardLibraryText = () => `${standardLibraryTitle}
The native library contains parts of the Rust standard library, which has the license Apache-2.0 OR MIT.
Copyright: The Rust Project Developers, see <https://thanks.rust-lang.org>.

\`\`\`text
${mit}
\`\`\`

The standard library contains these crates:

${sections(standardLibrary()).join("\n")}`;

const text = header + `${sections(crates()).join("\n")}\n`;
if (process.argv.includes("--check")) {
  const [current] = readFileSync(output, "utf8").split(standardLibraryTitle);
  if (current !== text) {
    console.error("THIRD_PARTY_NOTICES.md is old. Run: bun run notices");
    process.exitCode = 1;
  }
} else {
  writeFileSync(output, text + standardLibraryText());
}
