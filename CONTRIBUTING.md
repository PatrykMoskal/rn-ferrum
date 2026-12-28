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

GitHub runs these checks for each pull request and for `master`: see `.github/workflows/ci.yml`.
It runs `bun run check` on macOS and Linux, and builds the image module for iOS and Android.
Then it runs `bare-app.sh` with a release build on a simulator and on an emulator.
The build fails if the generated files or the notices in Git are old.
The workflow has the versions of Rust and of the NDK. Use the same versions for `bun run notices`.

## Release

The crate, the tool and the image module always have the same version.

1. Set the new version in the crates, the `package.json` files and the documents. Describe it in [CHANGELOG.md](CHANGELOG.md) below a heading with only the version.
2. Before the first version on crates.io and npm, change the sentences that say that the packages are not there. Search all documents for `not on npm`.
   Also change the commands that install `.tgz` files. The packages contain some of these documents.
3. Build the image module for iOS and for Android.
4. Run `bun run notices`, `bun run check`, and `scripts/bare-app.sh` for both platforms. On GitHub, this script does not test a debug build.
5. Merge the changes into `master`.
6. Push a tag with the version, such as `v1.0.0-rc.1`, for a commit of `master`.

The tag starts `.github/workflows/release.yml`. It runs all checks again, and makes a GitHub release with the packages.

### Publish to crates.io and npm

The workflow publishes the packages only if the variable `PUBLISH_PACKAGES` of the repository is `true`.
It publishes the crate first, then the tool, and then the image module. A module from `ferrum create` needs the crate and the tool.
The crate and the npm packages each wait for an approval in the environment `publish`. Only tags that start with `v` can use this environment.
A version with a hyphen gets the npm tag `next`. All other versions get `latest`, the version that people get if they do not name one.

The workflow has no password or token. crates.io and npm must know it as a trusted publisher, and this needs packages that exist.
So publish the first version by hand, after the GitHub release:

1. Check out the tag. Run `cargo login`, and then `cargo publish` in `crates/rn-ferrum`.
2. Download the two `.tgz` files of the GitHub release. Run `npm login`, and then `npm publish <file> --tag next` for `rn-ferrum` and for `rn-ferrum-image`.
   npm can also give the tag `latest` to the first version of a package. Check it with `npm dist-tag ls <package>`.
3. On crates.io and npm, add a trusted publisher to each package: this repository, the workflow `release.yml` and the environment `publish`.
4. Set the variable `PUBLISH_PACKAGES` to `true`.
