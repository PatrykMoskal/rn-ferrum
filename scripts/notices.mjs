// Writes modules/image/THIRD_PARTY_NOTICES.md: the licenses of all code from
// others in the native library. `--check` only tells if the file is old.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const rust = join(repo, "modules/image/rust");
const output = join(repo, "modules/image/THIRD_PARTY_NOTICES.md");
const targets = [
  "aarch64-apple-ios",
  "aarch64-apple-ios-sim",
  "x86_64-apple-ios",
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

const plain = (html) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(lt|gt|quot|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[name]);

const sysroot = () =>
  execFileSync("rustc", ["--print", "sysroot"], { cwd: rust, encoding: "utf8" }).trim();
const rustNotices = (file) => readFileSync(join(sysroot(), "share/doc/rust", file), "utf8");

/**
 * The crates of the standard library that a linker map of the native library
 * names, and two that have only constants and macros. To make a map, build with
 * the linker argument `-Wl,-Map=<file>` (Android) or `-Wl,-map,<file>` (iOS).
 */
const standardCrates = [
  "addr2line",
  "adler2",
  "cfg-if",
  "gimli",
  "hashbrown",
  "libc",
  "memchr",
  "miniz_oxide",
  "object",
  "rustc-demangle",
];

/** The entries for `standardCrates`, with the texts that rustup installs. */
function standardLibraryCrates() {
  // The notices of the library do not have all crates. Those of all of Rust do,
  // but also with other versions.
  const all = ["COPYRIGHT-library.html", "COPYRIGHT.html"].flatMap((file) =>
    rustNotices(file)
      .split("<h3>📦 ")
      .slice(1)
      .map((part) => {
        const [, name, version] = /^(.*?)-(\d.*?)<\/h3>/.exec(part);
        const license = plain(/<b>License:<\/b>(.*?)<\/p>/s.exec(part)[1]).trim();
        const files = [
          ...part.matchAll(/<summary><code>(.*?)<\/code><\/summary>\s*<pre>(.*?)<\/pre>/gs),
        ].map(([, file, text]) => [file, plain(text)]);
        return { name, version, license, files, isLibrary: file.includes("library") };
      }),
  );
  // The compiled library has the paths of its sources, with the versions.
  const compiled = targets.flatMap((target) => {
    const directory = join(sysroot(), "lib/rustlib", target, "lib");
    return readdirSync(directory)
      .filter((file) => file.endsWith(".rlib"))
      .map((file) => readFileSync(join(directory, file), "latin1"));
  });
  return standardCrates.map((crate) => {
    const newest = (versions) =>
      versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
    const path = new RegExp(`/cargo/registry/\\w+/${crate}-(\\d+\\.\\d+\\.\\d+)`, "g");
    const found = compiled.flatMap((text) => [...text.matchAll(path)].map((match) => match[1]));
    const known = all.filter(({ name }) => name === crate);
    if (known.length === 0) throw new Error(`Rust has no notice for ${crate}.`);
    // Other text can follow the path, also digits. So the shortest one is right.
    // Without code there is no path.
    const inLibrary = known.filter(({ isLibrary }) => isLibrary);
    const candidates = inLibrary.length > 0 ? inLibrary : known;
    const version =
      found.sort((a, b) => a.length - b.length)[0] ??
      newest(candidates.map((entry) => entry.version));
    const notice =
      known.find((entry) => entry.version === version) ??
      known.find((entry) => entry.version === newest(known.map((k) => k.version)));
    const other = notice.version === version ? "" : `, with the text of version ${notice.version}`;
    return {
      line: `- ${crate} ${version}, ${notice.license}${other}: <https://crates.io/crates/${crate}/${version}>`,
      text: licenseText(crate, notice.license, notice.files),
    };
  });
}

/** The parts of the standard library that are not crates from crates.io. */
function standardLibraryParts() {
  const [, html] = /<h2 id="in-tree-files">(.*?)<h2 /s.exec(rustNotices("COPYRIGHT-library.html"));
  const parts = html
    .split("<b>File/Directory:</b>")
    .slice(1)
    .map((part) => {
      const path = plain(/^(.*?)<\/p>/s.exec(part)[1]).trim();
      const license = plain(/<b>License:<\/b>(.*?)<\/p>/s.exec(part)[1]).trim();
      const owners = [...part.matchAll(/<b>Copyright:<\/b>(.*?)<\/p>/gs)].map(([, text]) =>
        plain(text).trim(),
      );
      const names = { ".": "All files without another entry", "": "A part without a path" };
      const name = names[path] ?? path;
      return { path, name, terms: `${license}. Copyright: ${owners.join("; ")}` };
    });
  const isExtra = ({ path, terms }) => !path.includes("fuchsia") && terms !== parts[0].terms;
  return [parts[0], ...parts.filter(isExtra)]
    .map(({ name, terms }) => `- ${name}: ${terms}`)
    .join("\n");
}

/** The directory of the newest NDK, which cargo-ndk uses too. */
function ndk() {
  const { ANDROID_NDK_HOME, ANDROID_HOME, ANDROID_SDK_ROOT } = process.env;
  if (ANDROID_NDK_HOME) return ANDROID_NDK_HOME;
  for (const sdk of [ANDROID_HOME, ANDROID_SDK_ROOT]) {
    if (!sdk || !existsSync(join(sdk, "ndk"))) continue;
    const versions = readdirSync(join(sdk, "ndk")).filter((name) => /^\d/.test(name));
    versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    if (versions.length > 0) return join(sdk, "ndk", versions.at(-1));
  }
  throw new Error("No Android NDK. Set ANDROID_HOME or ANDROID_SDK_ROOT to the directory of the SDK.");
}

/** The code that the linker takes from the NDK, with the license texts of the NDK. */
function ndkText() {
  const directory = ndk();
  const [, version] = /Pkg\.Revision = (\S+)/.exec(readFileSync(join(directory, "source.properties"), "utf8"));
  const prebuilt = join(directory, "toolchains/llvm/prebuilt");
  const toolchain = join(prebuilt, readdirSync(prebuilt).find((name) => /-x86_64$/.test(name)));
  // The file repeats these texts for each part of LLVM.
  const llvm = readFileSync(join(toolchain, "NOTICE"), "utf8").split(
    /^=+\n(?=The LLVM Project is under the Apache License)/m,
  )[1];
  const android = readFileSync(join(toolchain, "sysroot/NOTICE"), "utf8")
    .split(/^-{20,}$/m)
    .find((text) => /^\s*Copyright \(C\) 2012 The Android Open Source Project\nAll rights reserved/.test(text));
  if (!llvm?.includes("LLVM Exceptions") || !llvm.includes("University of Illinois") || !android) {
    throw new Error(`The notices of NDK ${version} have another form. Change scripts/notices.mjs.`);
  }
  return `## Code from the Android NDK

The Android libraries contain code from the Android NDK ${version}.

LLVM libunwind:

\`\`\`text
${llvm.replace(/=+\s*$/, "").trim()}
\`\`\`

The start code of Android, \`crtbegin_so.o\`:

\`\`\`text
${android.trim()}
\`\`\`
`;
}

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
const toolchainTitle = "## Rust standard library\n";

// Not part of the check: these texts depend on the installed versions of Rust
// and of the Android NDK.
const toolchainText = () => `${toolchainTitle}
The native library contains parts of the Rust standard library.
Rust gives these licenses for its files:

${standardLibraryParts()}

This is the text of these licenses.

${["MIT", "Unicode-3.0", "Apache-2.0", "LLVM-exception"]
  .map((name) => `${name}:\n\n\`\`\`text\n${rustNotices(`licenses/${name}.txt`).trim()}\n\`\`\`\n`)
  .join("\n")}
The standard library contains these crates.
Rust does not install a notice for each version, so some texts are from another version of the crate.

${sections(standardLibraryCrates()).join("\n")}
${ndkText()}`;

const text = header + `${sections(crates()).join("\n")}\n`;
if (process.argv.includes("--check")) {
  const [current] = readFileSync(output, "utf8").split(toolchainTitle);
  if (current !== text) {
    console.error("THIRD_PARTY_NOTICES.md is old. Run: bun run notices");
    process.exitCode = 1;
  }
} else {
  writeFileSync(output, text + toolchainText());
}
