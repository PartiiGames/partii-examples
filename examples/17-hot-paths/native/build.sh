#!/usr/bin/env bash
# The paths as native code: ptsc's C for src/paths.hot.ts, built strict (C11, -Wall -Wextra -Werror),
# linked with native/paths-native.c. Out: native/out/paths-native (and the C in native/out/).
#   bash native/build.sh [cc=cc] [extra flags...]     e.g. bash native/build.sh clang -march=x86-64-v3
set -euo pipefail
cd "$(dirname "$0")/.."
CC=${1:-cc}; shift || true
node get-ptsc.mjs >/dev/null
mkdir -p native/out
node ptsc/ptsc.mjs src/paths.hot.ts src/hot.d.ts --out native/out --emit c >&2
"$CC" -std=c11 -O3 -Wall -Wextra -Werror -pthread "$@" -Inative/out native/paths-native.c native/out/paths.hot.c -o native/out/paths-native
echo "built native/out/paths-native ($("$CC" --version | head -1); $*)" >&2
