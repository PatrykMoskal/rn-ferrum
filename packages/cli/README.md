# rn-ferrum

This package contains `ferrum`, the command line tool for React Native modules written in Rust.
It needs Node 22.13 or later, on macOS or Linux.
Builds for iOS need a Mac.
Nobody has tested a build on Linux.

## Commands

| Command | Task |
| --- | --- |
| `ferrum create <name>` | makes a new module in the current directory |
| `ferrum doctor` | checks the tools on your computer and prints a fix for each problem |
| `ferrum --version` | prints the version |

Add `--ios` or `--android` to `ferrum doctor` to check for one platform only.

These commands run in the directory of a module.
The scripts in its `package.json` use them:

| Command | Task |
| --- | --- |
| `ferrum node-bindings` | makes the TypeScript API for tests in Node |
| `ferrum record-build <ios\|android> <build command>` | runs a build and records what it used |
| `ferrum check-package` | stops `npm pack` if a build is missing or old |

`ferrum check-package` needs a build for iOS and a build for Android.
So it cannot pass for an author who has only Linux, or for a module that is only for Android.
`npm pack --ignore-scripts` leaves the check out.

## Create a module

rn-ferrum is not on npm or crates.io yet.
So `ferrum create` needs `--local` and a directory with the package files.
The script `scripts/pack.sh` in the rn-ferrum repository writes that directory.

```sh
npx --package ../vendor/rn-ferrum-1.0.0-rc.1.tgz ferrum create my-native --local ../vendor
```

Then read `my-native/README.md`.
It lists the tools, the commands and the rules for the Rust code.
The [guides](https://github.com/PatrykMoskal/rn-ferrum/tree/master/guide) explain each step.

The name can contain lowercase letters, digits and single hyphens, and starts with a letter.
Some names do not work, such as names of system libraries. The command prints the reason.

## License

This package has the MIT license. See `LICENSE`.
A module that you create says `UNLICENSED`. You choose its license.
