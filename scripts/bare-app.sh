#!/bin/bash
# Proves that an app developer can use the packed modules in a React Native app
# without Expo and without Rust. Makes a new app, installs the image module and
# a module from `ferrum create`, and runs the checks of both on a device.
#
# Usage: FERRUM_DEVICE=<id> scripts/bare-app.sh <ios|android> <new directory>
#
# Build modules/image for iOS and Android and start the device first.
# Exit code 0: each configuration of the app logged FERRUM_OK.
#
#   FERRUM_DEVICE          the UDID of a simulator, or the serial of an Android emulator
#   FERRUM_CONFIGURATIONS  "debug release" if not set. Only debug uses Metro.
#   FERRUM_TIMEOUT         seconds to wait for the result of the app, 240 if not set
#
# The directory keeps the logs, the screenshots and the app, up to 6 GB.
#
# The script stops all processes that it starts, but not the server of adb: that
# stays if it did not run before. On an Android phone, a debug app does not find
# Metro, because the script does not run `adb reverse`.
#
# On a Mac, start an Android emulator with -no-window. macOS slows down an
# emulator with a hidden window, and then the check of the JS thread fails.
set -euo pipefail

app=FerrumBare
module=bare-primes
port=8081

fail() {
  echo "bare-app: $*" >&2
  exit 1
}

# --- Cleanup: only processes that this script started, by process ID ---

remove_app=""

# Another process can get the ID of one that ended, so the start time counts too.
identity() {
  ps -o pid=,lstart= -p "$1" | sed 's/^ *//; s/ *$//'
}

# The shell of the caller can become this script with `exec`. Then the processes
# that it started before are children of this script too. They are not ours.
foreign=$(for child in $(pgrep -P $$ || true); do identity "$child" || true; done)

# True if the process is a child that this script started.
is_ours() {
  [ "$(ps -o ppid= -p "$1" | tr -d ' ')" = $$ ] &&
    ! grep -Fx -e "$(identity "$1")" <<<"$foreign" >/dev/null
}

# Pauses a process and then its descendants, and prints their identities. A
# paused parent starts no new process, so none is missing.
freeze() {
  local child
  kill -STOP "$1" 2>/dev/null || return 0
  identity "$1" || true
  for child in $(pgrep -P "$1" || true); do freeze "$child"; done
}

# Usage: signal <signal> <identities>. False if none of the processes runs.
signal() {
  local process id result=1
  while read -r process; do
    id=${process%% *}
    if [ -n "$id" ] && [ "$(identity "$id")" = "$process" ]; then
      kill "-$1" "$id" 2>/dev/null && result=0
    fi
  done <<<"$2"
  return $result
}

stop() {
  local tree
  is_ours "$1" || return 0
  tree=$(freeze "$1")
  signal TERM "$tree" || true
  signal CONT "$tree" || true
  for _ in $(seq 50); do
    signal 0 "$tree" || break
    sleep 0.2
  done
  # What still runs ignores TERM, and can have new descendants.
  # Without signals: an end of the script here would leave them paused.
  (
    trap '' INT TERM HUP
    rest=""
    while read -r process; do
      if signal 0 "$process"; then rest+=$(freeze "${process%% *}")$'\n'; fi
    done <<<"$tree"
    signal KILL "$rest" || true
  )
  wait "$1" 2>/dev/null || true
}

cleanup() {
  local code=$? child
  trap '' INT TERM HUP
  set +e
  # Not a list of IDs: a signal can come before a new process is in the list.
  for child in $(pgrep -P $$); do stop "$child"; done
  if [ -n "$remove_app" ]; then "$remove_app" >/dev/null 2>&1; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# Runs a command and writes its output to a log. The command runs in the
# background, because bash handles Ctrl-C only after a command in the foreground.
step() {
  local name=$1 code=0 started=$SECONDS pid
  shift
  "$@" >"$logs/$name.log" 2>&1 </dev/null &
  pid=$!
  wait "$pid" || code=$?
  if [ "$code" -ne 0 ]; then
    tail -n 40 "$logs/$name.log" >&2
    fail "$name failed with exit code $code. Log: $logs/$name.log"
  fi
  echo "ok    $name ($((SECONDS - started)) s)"
}

# --- Devices ---

ios_check() {
  xcrun simctl list devices booted | grep -F "($device)" >/dev/null ||
    fail "The simulator $device is not booted."
}
ios_install() {
  xcrun simctl install "$device" "$1"
}
ios_remove() {
  xcrun simctl uninstall "$device" "$app_id"
}
ios_read_log() {
  exec xcrun simctl spawn "$device" log stream --level info --style compact \
    --predicate "subsystem == 'com.facebook.react.log' AND process == '$app'"
}
ios_launch() {
  xcrun simctl launch "$device" "$app_id"
}
ios_screenshot() {
  xcrun simctl io "$device" screenshot "$1"
}

android_check() {
  [ -x "${ANDROID_HOME:-}/platform-tools/adb" ] ||
    fail "ANDROID_HOME is not the directory of an Android SDK: ${ANDROID_HOME:-not set}"
  adb=$ANDROID_HOME/platform-tools/adb
  [ "$("$adb" -s "$device" shell getprop sys.boot_completed </dev/null)" = 1 ] ||
    fail "The Android device $device did not start completely."
}
android_install() {
  "$adb" -s "$device" install "$1"
}
android_remove() {
  "$adb" -s "$device" uninstall "$app_id"
}
android_read_log() {
  # From now on, and only of this installation: another app can log a result too.
  local now uid
  uid=$("$adb" -s "$device" shell pm list packages -U "$app_id" | tr -d '\r' |
    sed -n "s/^package:$app_id uid://p")
  [ -n "$uid" ] || fail "Android has no user ID for $app_id."
  now=$("$adb" -s "$device" shell date "+%m-%d_%H:%M:%S.000")
  echo "The log from $now"
  exec "$adb" -s "$device" logcat --uid="$uid" -T "${now/_/ }" -s "ReactNativeJS:*" "AndroidRuntime:E"
}
android_launch() {
  "$adb" -s "$device" shell am start -W -n "$app_id/.MainActivity"
}
android_screenshot() {
  "$adb" -s "$device" exec-out screencap -p >"$1"
}

# --- Before anything is written ---

[ $# -eq 2 ] || fail "Usage: FERRUM_DEVICE=<id> scripts/bare-app.sh <ios|android> <new directory>"
platform=$1
case $platform in
  ios) app_id=org.reactjs.native.example.$app ;;
  android) app_id=com.ferrumbare ;;
  *) fail "The platform is ios or android, not $platform." ;;
esac
[ ! -e "$2" ] || fail "$2 exists. Give a new directory."
[ -d "$(dirname "$2")" ] || fail "$(dirname "$2") is not a directory. Create it first."
work=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
# The script writes the path into shell and Gradle files.
case $work in
  *[\'\"\$\`\\]* | *$'\n'*) fail "The path must not contain a quote, \$, a backslash or a new line: $work" ;;
esac

device=${FERRUM_DEVICE:-}
[ -n "$device" ] || fail "Set FERRUM_DEVICE. This script never chooses a device."
configurations=${FERRUM_CONFIGURATIONS:-debug release}
[[ $configurations =~ [^[:space:]] ]] || fail "FERRUM_CONFIGURATIONS has no configuration."
for configuration in $configurations; do
  case $configuration in
    debug | release) ;;
    *) fail "A configuration is debug or release, not $configuration." ;;
  esac
done
limit=${FERRUM_TIMEOUT:-240}
[[ $limit =~ ^[1-9][0-9]*$ ]] || fail "FERRUM_TIMEOUT is a number of seconds, not $limit."

repo=$(cd "$(dirname "$0")/.." && pwd)
image=$repo/modules/image
case $platform in
  ios) binary=ios/ferrum_image.xcframework/Info.plist ;;
  android) binary=android/src/main/jniLibs/arm64-v8a/libferrum_image.so ;;
esac
[ -f "$image/$binary" ] || fail "$image/$binary is missing. Run build:$platform in modules/image."

check_port() {
  ! nc -z localhost "$port" >/dev/null 2>&1 ||
    fail "Port $port is in use, and Metro needs it. Stop that program first: lsof -i :$port"
}
case $configurations in *debug*) check_port ;; esac
"${platform}_check"

mkdir "$work"
logs=$work/logs
packed=$work/packed
mkdir "$logs"

# --- The packages ---

pack_demo() {
  cd "$repo/examples/demo"
  npm pack --pack-destination "$packed"
}

# Usage: check_package <package file> <library>
# The package has the native code for the platform, and no Rust code.
check_package() {
  local list file expected
  list=$logs/$(basename "$1").files
  tar -tzf "$1" >"$list"
  case $platform in
    ios) expected="ios-arm64/$2.framework/$2 ios-arm64_x86_64-simulator/$2.framework/$2" ;;
    android) expected="arm64-v8a/lib$2.so x86_64/lib$2.so" ;;
  esac
  for file in $expected; do
    grep -F "/$file" "$list" >/dev/null || fail "$1 does not contain $file."
  done
  if grep -E '^package/rust/|\.rs$|/Cargo\.(toml|lock)$' "$list" >&2; then
    fail "$1 contains Rust files."
  fi
  echo "ok    $(basename "$1") has the $platform libraries and no Rust code"
}

create_module() {
  cd "$work"
  npx --yes --package "$packed/rn-ferrum-$version.tgz" ferrum create "$module" --local "$packed"
}
build_module() {
  cd "$work/$module"
  npm install
  npm run "build:$platform"
  # Without the scripts, because `ferrum check-package` wants both platforms.
  npm pack --ignore-scripts --pack-destination "$packed"
}

version=$(node -p 'require(process.argv[1]).version' "$image/package.json")
step pack "$repo/scripts/pack.sh" "$packed"
step pack-demo pack_demo
check_package "$packed/rn-ferrum-image-$version.tgz" ferrum_image
step create-module create_module
step build-module build_module
check_package "$packed/$module-0.1.0.tgz" "${module//-/_}"

# --- From here on, there is no Rust on this computer ---

without_rust() {
  local directory result="" IFS=:
  for directory in $PATH; do
    if [ -n "$directory" ] && [ ! -e "$directory/cargo" ] && [ ! -e "$directory/rustc" ] &&
      [ ! -e "$directory/rustup" ]; then
      result=$result:$directory
    fi
  done
  echo "${result#:}"
}
PATH=$(without_rust)
# A tool with an absolute path to cargo finds no Rust here, and rustup leaves files.
export PATH CARGO_HOME="$work/no-rust/cargo" RUSTUP_HOME="$work/no-rust/rustup"
command -v node npx >/dev/null || fail "Node is in the same directory as Rust, so the app cannot build."

# Xcode and Gradle can change PATH, so this also runs inside their builds.
cat >"$work/no-rust.sh" <<'EOF'
for tool in cargo rustc rustup; do
  if command -v "$tool"; then
    echo "FERRUM_RUST_FOUND $1: $tool" >&2
    exit 1
  fi
done
echo "FERRUM_NO_RUST $1: no cargo, rustc or rustup in PATH"
echo "PATH in $1: $PATH"
EOF
sh "$work/no-rust.sh" "this script" | tee "$logs/path.log" | grep FERRUM_NO_RUST

# --- The app ---

create_app() {
  cd "$work"
  npx --yes @react-native-community/cli@latest init "$app" --version 0.88.2 --skip-git-init \
    --pm npm --install-pods false
}
install_modules() {
  cd "$work/$app"
  npm install --save-exact "$packed/rn-ferrum-image-$version.tgz" "$packed/$module-0.1.0.tgz" \
    "$packed"/ferrum-demo-*.tgz @ubjs/react-native@0.31.0-8 @ubjs/core@0.31.0-8
}

step create-app create_app
step install-modules install_modules

# DemoScreen logs FERRUM_OK, so it starts only after the checks of the module.
cat >"$work/$app/App.tsx" <<EOF
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { countPrimes, PrimeError } from "$module";
import DemoScreen from "ferrum-demo";

async function checkModule(): Promise<string> {
  const count = await countPrimes(1_000_000);
  if (count !== 78498) throw new Error(\`expected 78498 primes, got \${count}\`);

  const error = await countPrimes(50_000_001).then(
    () => undefined,
    (cause: unknown) => cause,
  );
  if (!PrimeError.LimitTooLarge.instanceOf(error) || error.inner.max !== 50_000_000) {
    throw new Error(\`expected PrimeError.LimitTooLarge, got \${error}\`);
  }
  return \`\${count} primes, PrimeError.LimitTooLarge: \${error.inner.max}\`;
}

export default function App() {
  const [result, setResult] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    checkModule().then(
      (detail) => setResult({ ok: true, text: \`FERRUM_CHECK $module: \${detail}\` }),
      (error) => setResult({ ok: false, text: \`FERRUM_FAIL $module: \${error}\` }),
    );
  }, []);
  useEffect(() => {
    if (result) console.log(result.text);
  }, [result]);

  return (
    <View style={styles.screen}>
      <Text style={styles.result}>{result?.text}</Text>
      {result?.ok && <DemoScreen />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "white" },
  result: { paddingTop: 72, paddingHorizontal: 24 },
});
EOF

install_pods() {
  cd "$work/$app/ios"
  LANG=en_US.UTF-8 pod install
  # React Native reads this file in its build phases.
  echo "sh '$work/no-rust.sh' 'Xcode build phase' || exit 1" >>.xcode.env.local
}

# Usage: ios_build <debug|release>. Sets `built` to the app.
ios_build() {
  local name=Debug
  [ "$1" = debug ] || name=Release
  step "build-$1" xcodebuild -workspace "$work/$app/ios/$app.xcworkspace" -scheme "$app" \
    -configuration "$name" -destination "id=$device" -derivedDataPath "$work/DerivedData" build
  built=$work/DerivedData/Build/Products/$name-iphonesimulator/$app.app
}

prepare_android() {
  local gradle=$work/$app/android/app/build.gradle
  # The release build removes unused Java code, as in most published apps.
  sed 's/^def enableProguardInReleaseBuilds = false$/def enableProguardInReleaseBuilds = true/' \
    "$gradle" >"$work/build.gradle"
  grep -x "def enableProguardInReleaseBuilds = true" "$work/build.gradle"
  cp "$work/build.gradle" "$gradle"
  cat >"$work/no-rust.gradle" <<EOF
settingsEvaluated { settings ->
  println settings.providers.exec { commandLine "sh", "$work/no-rust.sh", "Gradle" }.standardOutput.asText.get()
}
EOF
}
run_gradle() {
  cd "$work/$app/android"
  # Without daemons, which would run on after the build.
  ./gradlew --no-daemon --init-script "$work/no-rust.gradle" "$1" \
    -Pkotlin.compiler.execution.strategy=in-process -PreactNativeArchitectures="$abi"
}
android_build() {
  local task=assembleDebug
  [ "$1" = debug ] || task=assembleRelease
  step "build-$1" run_gradle ":app:$task"
  built=$work/$app/android/app/build/outputs/apk/$1/app-$1.apk
}

case $platform in
  ios)
    step pods install_pods
    ;;
  android)
    step prepare prepare_android
    abi=$("$adb" -s "$device" shell getprop ro.product.cpu.abi </dev/null)
    ;;
esac

# --- Run ---

start_metro() {
  cd "$work/$app"
  exec npx react-native start --port "$port"
}

# Sets `metro`. The answer names the app, so it is not the Metro of another app.
wait_for_metro() {
  local headers=$logs/metro-status.txt
  check_port
  start_metro >"$logs/metro.log" 2>&1 </dev/null &
  metro=$!
  for _ in $(seq 60); do
    is_ours "$metro" || fail "Metro stopped. Log: $logs/metro.log"
    if curl -fsS -m 5 -i "http://localhost:$port/status" >"$headers" 2>/dev/null; then
      grep -F "$work/$app" "$headers" >/dev/null || fail "Another Metro uses port $port."
      echo "ok    metro"
      return
    fi
    sleep 1
  done
  fail "Metro did not start in 60 s. Log: $logs/metro.log"
}

# A busy device pauses the JS thread also without Rust, so wait after a build.
settle() {
  local host device_load=0 cores
  cores=$(getconf _NPROCESSORS_ONLN)
  for _ in $(seq 60); do
    host=$(uptime | sed 's/.*load average[s]*: *//; s/[, ].*//')
    if [ "$platform" = android ]; then
      device_load=$("$adb" -s "$device" shell cat /proc/loadavg </dev/null)
      device_load=${device_load%% *}
    fi
    if awk "BEGIN { exit !($host < $cores / 2 && $device_load < 2) }"; then break; fi
    sleep 3
  done
  echo "load  computer $host, device $device_load"
}

# Usage: run_app <configuration>. Starts the app and waits for its result.
run_app() {
  local log=$logs/app-$1.log result="" reader deadline
  # A new installation, so the app has no data from an earlier run.
  "${platform}_remove" >/dev/null 2>&1 || true
  remove_app=${platform}_remove
  step "install-$1" "${platform}_install" "$built"
  settle

  "${platform}_read_log" >"$log" 2>&1 </dev/null &
  reader=$!
  # Both readers print a line when they are ready.
  for _ in $(seq 100); do
    [ ! -s "$log" ] || break
    sleep 0.1
  done
  step "launch-$1" "${platform}_launch"

  deadline=$((SECONDS + limit))
  while [ -z "$result" ] && [ $SECONDS -lt $deadline ]; do
    is_ours "$reader" || fail "The log of the device stopped. Log: $log"
    if grep -E 'FERRUM_FAIL' "$log" >/dev/null; then
      result=FERRUM_FAIL
    elif grep -E '(^|[^A-Z_])FERRUM_OK *$' "$log" >/dev/null; then
      result=FERRUM_OK
    else
      sleep 1
    fi
  done
  [ -n "$result" ] || echo "      no result in $limit s"
  # The lines after the first one, and the image on the screen.
  sleep 2
  step "screenshot-$1" "${platform}_screenshot" "$work/$platform-$1.png"
  grep -E 'FERRUM_|AndroidRuntime' "$log" || true
  stop "$reader"

  [ -n "$result" ] || fail "$1: the app logged no result in $limit s. A later one does not count. Log: $log"
  [ "$result" = FERRUM_OK ] || fail "$1: the app logged FERRUM_FAIL. Log: $log"
}

for configuration in $configurations; do
  echo "== $platform $configuration"
  "${platform}_build" "$configuration"
  grep -m 1 FERRUM_NO_RUST "$logs/build-$configuration.log" ||
    fail "The build did not run the search for Rust."
  if [ "$configuration" = debug ]; then
    wait_for_metro
    run_app debug
    # A release app must run without Metro.
    stop "$metro"
  else
    run_app release
  fi
done

[ ! -e "$work/no-rust" ] || fail "The app build started Rust: see $work/no-rust"
echo "Passed on $platform: $configurations"
