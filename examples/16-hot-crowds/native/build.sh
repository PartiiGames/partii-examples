#!/usr/bin/env bash
# The crowd as native code: ptsc's C for src/crowd.hot.ts, built strict (C11, -Wall -Wextra -Werror),
# linked with native/crowd-native.c. Out: native/out/crowd-native (and the C in native/out/).
#   bash native/build.sh [cc=cc] [extra flags...]     e.g. bash native/build.sh clang -march=x86-64-v3
set -euo pipefail
cd "$(dirname "$0")/.."
CC=${1:-cc}; shift || true
node get-ptsc.mjs >/dev/null
mkdir -p native/out
node ptsc/ptsc.mjs src/crowd.hot.ts src/hot.d.ts --out native/out --emit c >&2
"$CC" -std=c11 -O3 -Wall -Wextra -Werror -pthread "$@" -Inative/out native/crowd-native.c native/out/crowd.hot.c -o native/out/crowd-native
echo "built native/out/crowd-native ($("$CC" --version | head -1); $*)" >&2
