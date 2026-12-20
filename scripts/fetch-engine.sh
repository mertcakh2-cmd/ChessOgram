#!/usr/bin/env bash
set -euo pipefail

VERSION="19.0.2"
BASE="https://github.com/nmrugg/stockfish.js/releases/download/v${VERSION}"
DEST="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/assets/engine"
mkdir -p "$DEST"

curl --fail --location --retry 3 --retry-delay 2 \
  "$BASE/stockfish-19-lite-single.js" \
  --output "$DEST/stockfish-19-lite-single.js"
curl --fail --location --retry 3 --retry-delay 2 \
  "$BASE/stockfish-19-lite-single.wasm" \
  --output "$DEST/stockfish-19-lite-single.wasm"

test -s "$DEST/stockfish-19-lite-single.js"
test -s "$DEST/stockfish-19-lite-single.wasm"
printf 'Stockfish %s lite single-threaded files are ready in %s\n' "$VERSION" "$DEST"
