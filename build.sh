#!/usr/bin/env bash
set -euo pipefail

BLOOD="${BLOOD:-blood}"

if ! command -v "$BLOOD" >/dev/null 2>&1; then
  echo "error: 'blood' compiler not found on PATH."
  exit 1
fi

if ! command -v wasm-ld >/dev/null 2>&1; then
  echo "error: 'wasm-ld' not found on PATH (sudo apt-get install -y lld)."
  exit 1
fi

echo "==> Checking rowsift package..."
"$BLOOD" check .

echo "==> Running unit & std.Tape property tests..."
"$BLOOD" test rowsift_tests.blood

echo "==> Building freestanding WebAssembly module (wasm32-unknown-unknown)..."
"$BLOOD" build rowsift --cdylib --target wasm32-unknown-unknown --release -o rowsift.wasm

RAW_BYTES=$(wc -c < rowsift.wasm | tr -d ' ')
GZIP_BYTES=$(gzip -9 -n -c rowsift.wasm | wc -c | tr -d ' ')

printf '{"rawBytes": %s, "gzipBytes": %s, "compiler": "%s"}\n' \
  "$RAW_BYTES" \
  "$GZIP_BYTES" \
  "$("$BLOOD" --version | head -n 1 | sed 's/"/\\"/g')" > wasm-meta.json

echo "==> Built rowsift.wasm"
echo "    Raw:  ${RAW_BYTES} bytes"
echo "    Gzip: ${GZIP_BYTES} bytes"
