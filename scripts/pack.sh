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

# Never mixes two versions in one directory.
if [ -e "$1" ]; then
  echo "$1 exists. Give a new directory." >&2
  exit 1
fi
parent=$(dirname "$1")
if [ ! -d "$parent" ]; then
  echo "$parent is not a directory. Create it first." >&2
  exit 1
fi

# A failure leaves only a temporary directory behind.
out=$(mktemp -d)/files
mkdir "$out"

# npm prints the names of the files that it writes.
(cd "$repo/packages/cli" && npm pack --silent --pack-destination "$out")
(cd "$repo/modules/image" && npm pack --silent --pack-destination "$out")

mkdir "$out/rn-ferrum"
cp -R "$repo/crates/rn-ferrum/Cargo.toml" "$repo/crates/rn-ferrum/src" "$out/rn-ferrum"
cp "$repo/LICENSE" "$out/rn-ferrum"
echo "rn-ferrum/"

mv "$out" "$1"
