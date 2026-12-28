# Use rn-ferrum in your repository

[Terms](how-it-works.md#terms) explains words such as crate and Metro.

The packages are not on npm or crates.io yet.
This guide installs them from files that you keep in your own repository.

The guide uses these directories.
You can use other names.

```text
my-repo/
  vendor/              the packages of rn-ferrum
  modules/my-native/   your module
  app/                 your app
```

## 1. Make the package files

You do this step in the rn-ferrum repository.
You need Node 22.13 or later, and Bun.
To build the image module, you also need a Mac with the tools for iOS and for Android, and several GB of free disk space.

Do this step also if you want only your own module, because `ferrum create` needs these files.
But then you do not need the builds of the image module.
Leave out the steps 3, 4 and 5, and use the option `--no-image` in step 6.

1. Get the repository. Do this in the directory that contains `my-repo`:

   ```sh
   git clone https://github.com/PatrykMoskal/rn-ferrum.git
   ```

2. Run `bun install` in the root of the rn-ferrum repository.
3. In `modules/image`, run `bunx ferrum doctor` and do the fixes that it prints.
4. In `modules/image`, run `bun run build:ios`.
5. When that build is complete, run `bun run build:android`.
6. In the root, run `pack.sh` with the path of a new directory:

```sh
scripts/pack.sh ../my-repo/vendor
```

Without the image module, use this command:

```sh
scripts/pack.sh --no-image ../my-repo/vendor
```

The parent directory must exist, and `vendor` must not exist.
The script writes three things:

| Name | Content |
| --- | --- |
| `rn-ferrum/` | the Rust crate |
| `rn-ferrum-1.0.0-rc.1.tgz` | the command line tool `ferrum` |
| `rn-ferrum-image-1.0.0-rc.1.tgz` | the image module, with its native libraries. Not with `--no-image`. |

You can also copy the directory from a different computer.

## 2. Install the image module in an app

If you need only your own module, go to step 3.

Do this in the directory of the app:

```sh
npm install --save-exact ../vendor/rn-ferrum-image-1.0.0-rc.1.tgz @ubjs/react-native@0.31.0-8
```

The app must list `@ubjs/react-native` in its own `package.json`.
React Native links only native packages that are in that file.
The version must be exactly 0.31.0-8.

Then build the native app again.
A restart of Metro is not enough.

**With Expo:** run `npx expo run:ios` or `npx expo run:android`.
Expo Go does not work.

**Without Expo, on iOS:**

```sh
cd ios
pod install
cd ..
npx react-native run-ios
```

**Without Expo, on Android:** run `npx react-native run-android`.

An app developer needs no Rust.
The `.tgz` file contains the native libraries.
The app can keep the `ndkVersion` that React Native sets.

[Resize images](image.md) shows how to call the module.

### 32-bit Android

The modules contain libraries for `arm64-v8a` and `x86_64` only.
Remove the 32-bit architectures from the app.

Without Expo, set this line in `android/gradle.properties`:

```properties
reactNativeArchitectures=arm64-v8a,x86_64
```

With Expo, set `android.buildArchs` of the plugin `expo-build-properties` to the same two names.

## 3. Create your own module

Do this in `my-repo`:

```sh
mkdir -p modules
cd modules
npx --package ../vendor/rn-ferrum-1.0.0-rc.1.tgz ferrum create my-native --local ../vendor
```

`--local` writes relative paths to `vendor` in the `package.json` and the `Cargo.toml` of the module.
So the module and `vendor` must stay in the same repository.

The example app `examples/expo` of the rn-ferrum repository uses the image module through Bun workspaces.
Nobody has tested npm workspaces.

Then continue in [Your first module](first-module.md), up to a function that the app calls:

1. Do its step 1, which checks your computer.
2. Do not run `ferrum create` again in its step 2. Run only the last two commands: `cd my-native` and `npm install`.
3. Continue with its step 3.

## 4. Decide what to commit

| Path | Commit it? |
| --- | --- |
| `vendor/` | Yes. The module and the app refer to it. |
| `modules/my-native/src`, `android`, the `.podspec` file | Yes. The build writes them, and a review can show what changed. |
| `modules/my-native/rust/Cargo.lock` | Yes. |
| `.xcframework`, `jniLibs/`, `target/`, `.ferrum/` | No. The `.gitignore` file of the module excludes them. |
| The `.tgz` file of your module | See below. |

The app installs the `.tgz` file of your module, and that file contains the native libraries.
You have two choices:

- **Commit the file.** Then app developers and the build server need no Rust.
  Write it to `vendor` with `npm pack --pack-destination ../../vendor`.
- **Do not commit the file.** Then each computer must build the module and run `npm pack` before `npm install` in the app.

Some computers have a global Git rule that ignores `*.tgz`.
Then use `git add -f vendor`.

## 5. Install a new build of your module

Do these steps after each change of the Rust code:

1. In the module, run `npm run build:ios`, and then `npm run build:android`.
2. Run `npm pack --pack-destination ../../vendor`.
3. In the app, run `npm install --save-exact ../vendor/my-native-0.1.0.tgz`.
4. Build the native app again.

Do step 3 also when the version did not change.
The file `package-lock.json` contains a hash of the old file, and this command replaces it.

## 6. Update rn-ferrum

1. Read [CHANGELOG.md](../CHANGELOG.md) of the new version.
2. Make the package files of the new version in a new directory, as in step 1.
3. Replace `vendor` with that directory. Keep the `.tgz` files of your own modules.
4. In the `package.json` of the module, change the file name of `rn-ferrum`.
5. If the changelog names new versions of the packages below, change them [together](how-it-works.md#change-the-versions).
6. In the module, run `npm install`, `npm run test`, `npm run build:ios` and `npm run build:android`.
7. Install the new files in the app, as in step 5.
8. Test the app on iOS and on Android.

`ferrum create` writes files one time and does not update them.
To see what changed, create a module with the new version in a different directory and compare the files.
