#!/bin/sh
# Writes the files that another repository needs to use rn-ferrum before it is
# published. Build modules/image for iOS and Android first, or use --no-image.
#
# Usage: scripts/pack.sh [--no-image] <new directory>
#
#   rn-ferrum/                     the Rust crate, to use by path
#   rn-ferrum-<version>.tgz        the command line tool
#   rn-ferrum-image-<version>.tgz  the image module, not with --no-image
set -eu

usage() {
  echo "Usage: scripts/pack.sh [--no-image] <new directory>" >&2
  exit 1
}

with_image=yes
if [ "${1:-}" = --no-image ]; then
  with_image=no
  shift
fi
[ $# -eq 1 ] || usage
case $1 in
  -*) usage ;;
esac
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
if [ $with_image = yes ]; then
  (cd "$repo/modules/image" && npm pack --silent --pack-destination "$out")
fi

mkdir "$out/rn-ferrum"
(cd "$repo/crates/rn-ferrum" && cp -R Cargo.toml LICENSE README.md src "$out/rn-ferrum")
echo "rn-ferrum/"

mv "$out" "$1"
