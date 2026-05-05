#!/usr/bin/env bash
# Build the CT3 WASM module. Assumes:
#   - Emscripten available at $EMSDK_ENV (e.g. ~/emsdk/emsdk_env.sh)
#   - CGAL master cloned to ./CGAL and "installed" to ./CGAL-install
#   - Boost headers symlinked at ./deps/include/boost
set -euo pipefail

cd "$(dirname "$0")"

EMSDK_ENV="${EMSDK_ENV:-/home/agent-untrusted/Desktop/gifsiclewasm/emsdk/emsdk_env.sh}"
# shellcheck disable=SC1090
source "$EMSDK_ENV" >/dev/null

mkdir -p dist

em++ \
  -std=c++17 -O3 \
  -DCGAL_HEADER_ONLY=1 \
  -DCGAL_DISABLE_GMP=1 \
  -DCGAL_NO_CORE=1 \
  -DCGAL_NO_GMP=1 \
  -DCGAL_ALWAYS_ROUND_TO_NEAREST=1 \
  -DCGAL_DISABLE_ROUNDING_MATH_CHECK=1 \
  -DBOOST_ALL_NO_LIB \
  -I CGAL-install/include \
  -I deps/include \
  src/ct3_wrapper.cpp \
  -lembind \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createCT3Module \
  -sEXPORT_ES6=1 \
  -sENVIRONMENT=web \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=64MB \
  -sMAXIMUM_MEMORY=2GB \
  -sSTACK_SIZE=8MB \
  -sDISABLE_EXCEPTION_CATCHING=0 \
  -sEXPORTED_RUNTIME_METHODS=getExceptionMessage \
  -sNO_EXIT_RUNTIME=1 \
  -o dist/ct3.mjs

echo
ls -la dist/
echo "Built dist/ct3.mjs and dist/ct3.wasm"
