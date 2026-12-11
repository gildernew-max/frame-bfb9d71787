#!/bin/sh
# Package this folder into Daybreak.wgt, signed with a Tizen Studio security profile.
# Usage: ./build.sh PROFILE
# PROFILE is the profile name from Certificate Manager (the -s value).
set -eu
cd "$(dirname "$0")"

if [ $# -ne 1 ] || [ -z "$1" ]; then
  echo "Usage: ./build.sh PROFILE" >&2
  exit 1
fi

if ! command -v tizen >/dev/null 2>&1; then
  if [ -x "$HOME/tizen-studio/tools/ide/bin/tizen" ]; then
    PATH="$HOME/tizen-studio/tools/ide/bin:$PATH"
    export PATH
  else
    echo "tizen CLI not on PATH and not at ~/tizen-studio/tools/ide/bin/tizen" >&2
    exit 1
  fi
fi

rm -f ./*.wgt
tizen package -t wgt -s "$1"

if [ ! -f Daybreak.wgt ]; then
  produced=""
  for f in ./*.wgt; do
    if [ -f "$f" ]; then
      produced=$f
      break
    fi
  done
  if [ -z "$produced" ]; then
    echo "tizen package finished but wrote no .wgt" >&2
    exit 1
  fi
  mv "$produced" Daybreak.wgt
fi

echo "Wrote $(pwd)/Daybreak.wgt"
