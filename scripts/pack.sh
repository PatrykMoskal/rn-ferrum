#!/bin/sh
# Writes the files that another repository needs to use rn-ferrum before it is
# published. Build modules/image for iOS and Android first.
#
# Usage: scripts/pack.sh <new directory>
#
#   rn-ferrum/                     the Rust crate, to use by path
#   rn-ferrum-<version>.tgz        the command line tool
#   rn-ferrum-image-<version>.tgz  the image module
set -eu

if [ $# -ne 1 ]; then
  echo "Usage: scripts/pack.sh <new directory>" >&2
  exit 1
fi
repo=$(cd "$(dirname "$0")/.." && pwd)

# First, so that a missing or old build leaves no directory behind.
(cd "$repo/modules/image" && npm run --silent prepack)

# Fails if the directory exists, so that it never mixes two versions.
mkdir "$1"
out=$(cd "$1" && pwd)

# npm prints the names of the files that it writes.
(cd "$repo/packages/cli" && npm pack --silent --pack-destination "$out")
(cd "$repo/modules/image" && npm pack --silent --pack-destination "$out")

mkdir "$out/rn-ferrum"
cp -R "$repo/crates/rn-ferrum/Cargo.toml" "$repo/crates/rn-ferrum/src" "$out/rn-ferrum"
echo "rn-ferrum/"
