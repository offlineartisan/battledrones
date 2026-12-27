#!/usr/bin/env bash
# End-to-end verification gate for simonw/battledrones (`rattle-opt`).
# Runs:
#   1. Portable Rattle proofs (`@rattle_dsp_proofs//dsp_core` + `//base` + `//opt` + `libbattledrones_rattle.so`)
#   2. Zero-axiom audit, `dup_scan.py` duplicate audit, and `objdump -d` kernel `ud2` audit
#   3. C ABI header compile check (`gcc -Wall -Wextra -Werror`) + direct FFI parity (Node V8 + Bun JSC)
#   4. Two-reference parity (compatibility vs upstream + independent direct O(N^2) DFT) in Node & Bun
#   5. Upstream build (`npm run build`) and full test suite (`npm test`)
set -euo pipefail

RATTLE_DSP="${RATTLE_DSP:-/home/offlineartisan/rattle}"
RATTLE_OPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$RATTLE_OPT_DIR/.." && pwd)"
BUILD_ROOT="$RATTLE_OPT_DIR/build"
DISK_CACHE="${RATTLE_BAZEL_DISK_CACHE:-$HOME/.cache/rattle-bazel-disk-cache}"
mkdir -p "$BUILD_ROOT" "$DISK_CACHE"

echo "=== [1/6] Portable Rattle proofs & libbattledrones_rattle.so ==="
(
  cd "$RATTLE_OPT_DIR"
  bazel test \
    --disk_cache="$DISK_CACHE" \
    --override_module="rattle=$RATTLE_DSP/rattle" \
    --override_module="rattle_dsp_proofs=$RATTLE_DSP/proofs" \
    @rattle_dsp_proofs//dsp_core:dsp_core_test \
    //base:battledrones_base_test \
    //opt:battledrones_opt_test \
    --nocache_test_results
  bazel build \
    --disk_cache="$DISK_CACHE" \
    --override_module="rattle=$RATTLE_DSP/rattle" \
    --override_module="rattle_dsp_proofs=$RATTLE_DSP/proofs" \
    //:battledrones_bridge \
    //:libbattledrones_rattle.so
)
SO_PATH="$RATTLE_OPT_DIR/bazel-bin/libbattledrones_rattle.so"
test -f "$SO_PATH"
cp -f "$SO_PATH" "$BUILD_ROOT/libbattledrones_rattle.so"

echo "=== [2/6] Zero-axiom, dup_scan, and ud2 codegen audits ==="
if grep -rnE 'proved\s*=\s*False|axioms\s*=|\bunproved\b|\badmit\b|\bsorry\b' \
  "$RATTLE_OPT_DIR/BUILD.bazel" "$RATTLE_OPT_DIR/base" "$RATTLE_OPT_DIR/opt" \
  "$RATTLE_OPT_DIR/src" "$RATTLE_OPT_DIR/proofs" "$RATTLE_DSP/proofs/dsp_core"; then
  echo "FAIL: forbidden axiom/unproved token found!"
  exit 1
fi
echo "Zero-axiom audit: PASS"

DUP_OUT="$(python3 "$RATTLE_DSP/docs/dsp/tools/dup_scan.py" --min 2 --extra "$RATTLE_OPT_DIR")"
echo "$DUP_OUT"
if echo "$DUP_OUT" | grep -qE 'DUPLICATE OF dsp_core|^[[:space:]]*[0-9]+[[:space:]]'; then
  echo "FAIL: dup_scan reported duplicates!"
  exit 1
fi
echo "dup_scan audit: PASS (0 duplicates)"

KERNEL_UD2="$(objdump -d "$SO_PATH" | awk '/<battledrones_(base|opt|bridge)::/{p=1} /^$/{p=0} p && /\bud2\b/{c++} END{print c+0}')"
TOTAL_UD2="$(objdump -d "$SO_PATH" | grep -c '\bud2\b' || true)"
echo "Kernel ud2 count (battledrones_{base,opt,bridge}::*): $KERNEL_UD2 (total .so incl. runtime _overflow/_panic stubs: $TOTAL_UD2)"
test "$KERNEL_UD2" -eq 0
echo "ud2 kernel audit: PASS"

echo "=== [3/6] C ABI header compile check & direct FFI parity (Node V8 + Bun JSC) ==="
gcc -O3 -std=c11 -fno-fast-math -ffp-contract=off -Wall -Wextra -Werror \
  -I"$RATTLE_OPT_DIR/include" \
  "$RATTLE_OPT_DIR/bench/bench_ffi.c" \
  -L"$BUILD_ROOT" -Wl,-rpath,"$BUILD_ROOT" -lbattledrones_rattle -lm \
  -o "$BUILD_ROOT/bench_ffi"
echo "C ABI header compile check: PASS"

BASE_DSP="$REPO_DIR/src/link/modem/dsp.ts"
OPT_DSP_ARGS=()
OPT_DSP_FILE=""
if git -C "$REPO_DIR" rev-parse --verify --quiet opt/modem-fft-radix4 >/dev/null; then
  OPT_DSP_FILE="$BUILD_ROOT/opt_dsp_from_branch.ts"
  git -C "$REPO_DIR" show opt/modem-fft-radix4:src/link/modem/dsp.ts > "$OPT_DSP_FILE"
  OPT_DSP_ARGS=(--opt-dsp "$OPT_DSP_FILE")
fi

python3 "$RATTLE_OPT_DIR/bench/verify_ffi.py" \
  --so "$BUILD_ROOT/libbattledrones_rattle.so" \
  --base-dsp "$BASE_DSP" "${OPT_DSP_ARGS[@]}" --runtime node
python3 "$RATTLE_OPT_DIR/bench/verify_ffi.py" \
  --so "$BUILD_ROOT/libbattledrones_rattle.so" \
  --base-dsp "$BASE_DSP" "${OPT_DSP_ARGS[@]}" --runtime bun

echo "=== [4/6] Two-reference compatibility & direct DFT accuracy (Node V8 + Bun JSC) ==="
if [ -n "$OPT_DSP_FILE" ]; then
  node "$RATTLE_OPT_DIR/bench/bench_fft.mjs" --compare "$BASE_DSP" "$OPT_DSP_FILE"
  bun "$RATTLE_OPT_DIR/bench/bench_fft.mjs" --compare "$BASE_DSP" "$OPT_DSP_FILE"
else
  node "$RATTLE_OPT_DIR/bench/bench_fft.mjs" --oracle "$BASE_DSP"
  bun "$RATTLE_OPT_DIR/bench/bench_fft.mjs" --oracle "$BASE_DSP"
fi

echo "=== [5/6] Upstream TypeScript build (npm run build) ==="
(cd "$REPO_DIR" && npm run build)

echo "=== [6/6] Full upstream test suite (npm test) ==="
(cd "$REPO_DIR" && npm test)

echo "ALL CHECKS PASSED (exit 0)."
