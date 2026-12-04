#!/usr/bin/env bash
# The particles as native code: ptsc's C for src/particles.hot.ts, built strict (C11, -Wall -Wextra -Werror),
# linked with native/particles-native.c. Out: native/out/particles-native (and the C in native/out/).
#   bash native/build.sh [cc=cc] [extra flags...]     e.g. bash native/build.sh clang -march=x86-64-v3
set -euo pipefail
cd "$(dirname "$0")/.."
CC=${1:-cc}; shift || true
node get-ptsc.mjs >/dev/null
mkdir -p native/out
node ptsc/ptsc.mjs src/particles.hot.ts src/hot.d.ts --out native/out --emit c >&2
"$CC" -std=c11 -O3 -Wall -Wextra -Werror "$@" -Inative/out native/particles-native.c native/out/particles.hot.c -o native/out/particles-native
echo "built native/out/particles-native ($("$CC" --version | head -1); $*)" >&2
