# Contributing

[How it works](guide/how-it-works.md) explains the parts of rn-ferrum.
The [README](README.md#architecture) lists the directories.

## Build

You need Node 22.13 or later, Bun, and Rust 1.88 or later from rustup.
The authors of modules do not need Bun. Only this repository uses it.

1. Run `bun install` in the root. This also builds the tool `ferrum`.
2. Run `bunx ferrum doctor` in `modules/image`, and do the fixes that it prints.
3. In `modules/image`, run `bun run build:ios`, and then `bun run build:android`.

Run the two builds again after each change in `crates/rn-ferrum` or `modules/image/rust`.
Commit the generated files, but not the native libraries. `.gitignore` excludes them.

## Check

| Command | When |
| --- | --- |
| `bun run check` | Before each commit. It needs no phone and no simulator. |
| `bun run notices` | After a change of the Rust dependencies of the image module, or of the Rust or NDK version. It writes `modules/image/THIRD_PARTY_NOTICES.md` again. |
| `scripts/bare-app.sh` | Before a release, for iOS and for Android. It tests the packed modules in a new app without Expo. |

`bare-app.sh` needs both builds of the image module, and a simulator or an emulator that runs:

```sh
FERRUM_DEVICE=<id> scripts/bare-app.sh <ios|android> <new directory>
```

The first lines of the script explain its settings.
The new directory needs up to 6 GB.

Write a test for each change of behavior.
Each Rust and TypeScript example in a document must also be in a file of `examples/guide`. `bun run check` compares them.

## Release

The crate, the tool and the image module always have the same version.
Publish the crate first, then the tool, and then the image module. A module from `ferrum create` needs the crate and the tool.

1. Change the sentences that say that the packages are not on npm or crates.io. Search all documents for `not on npm`.
   Also change the commands that install `.tgz` files. Do this first, because the packages contain some of these documents.
2. Set the new version in the crates, the `package.json` files and the documents. Describe it in [CHANGELOG.md](CHANGELOG.md).
3. Build the image module for iOS and for Android.
4. Run `bun run notices`, `bun run check`, and `scripts/bare-app.sh` for both platforms.
5. Commit the changes.
6. In `crates/rn-ferrum`, run `cargo publish`.
7. In `packages/cli`, run `npm publish`.
8. In `modules/image`, run `npm publish`.

For a pre-release, such as 1.0.0-rc.1, use `npm publish --tag next` in the steps 7 and 8.
The default tag, `latest`, is for the version that people get if they install the package without a version.
