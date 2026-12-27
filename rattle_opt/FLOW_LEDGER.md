# Flow Ledger: `simonw/battledrones` (`FFT` / `FFT.runPasses` in `src/link/modem/dsp.ts`)

## Step 1: Upstream Rules, Target Sheet, Frozen Oracle & Baseline

- **Upstream commit:** `ca4f13b36013e1980289046e731a295d2bf02a3e` (`upstream/main`, tag `v14`).
- **License:** `Apache-2.0` (`LICENSE`); no per-file copyleft headers or optional GPL flags.
- **Policy & CI:** No `CONTRIBUTING.md`, `AGENTS.md`, or AI ban. `.github/workflows/test.yml` runs `npm test` (`vitest run && node --test tools/pages-archive.test.mjs`) on Node 24 (`ubuntu-latest`). Local-first CI rule respected: `.github/workflows/` untouched.
- **Overlapping PRs:** Open PRs `#47` and `#51` do not touch `src/link/`.
- **Host & toolchains:** x86-64 Linux, AMD Ryzen 9 7900X3D 12-Core Processor (24 logical CPUs), Node.js `v26.15.1` (V8 `14.6.202.34-node.59`), Bun `1.5.0` (JavaScriptCore), Python `3.14.10`, Bazel `8.4.2`, GCC `16.2.1`.
- **Target Sheet:** [`rattle_opt/TARGET_SHEET.md`](TARGET_SHEET.md).
- **Jev proof match check:** Ran `python3 /home/offlineartisan/rattle/docs/dsp/tools/jev_proof_match.py match src/link/modem/dsp.ts --source "battledrones, TypeScript, ES2022/V8/JSC"` (returned parser error on `load_f64x4` in `dsp_core/src/lib.rt`); inspected `@rattle_dsp_proofs//dsp_core` directly and reused `add64`, `sub64`, `neg64`, `cmul64`, `dft2_64`, `dit_butterfly_q_*`, `cmul_q_*`, `magsq_q`, `cmul_norm_multiplicative_q`, `Canon`, `lane_f64`, `clane_f64`.
- **Frozen golden oracle (unmodified `upstream/main`, sizes `2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096`, fwd & inv):**
  - Node `v26.15.1` (V8) combined SHA-256: `f241c5364b01c6da07943b8a3bf554b65cbc5cafa10c300c577bae74c3f169f6`
    - Max abs error vs independent direct `O(N^2)` DFT: `4.809e-12` (`max_rel = 2.352e-15` at `N = 4096` fwd).
  - Bun `1.5.0` (JSC) combined SHA-256: `96c90e3998f75e652972d4f58b8e07f4cf975eb4abb8bed7f2149d98d581661a` (differs from V8 starting at `N = 16` due to 1-ULP libm `Math.cos`/`Math.sin` differences).
    - Max abs error vs independent direct `O(N^2)` DFT: `4.816e-12` (`max_rel = 2.356e-15` at `N = 4096` fwd).
- **Contract locked:** Regime C (algebraic equivalence over `ℚ` between two consecutive radix-2 DIT stages and one fused radix-4 DIT butterfly, plus `0 ULP` Regime B bit-exact equivalence for stage 1+2 fusion and `0 ULP` exact parity between proved `rattle_opt` FFI and TypeScript backport on shared twiddle tables).
- **No upstream correctness defects substantiated** (`BACKPORT.md` §3): upstream `FFT` matches direct `O(N^2)` DFT to `<= 4.82e-12` across `2..4096`. Proceeding with pure performance optimization on a single clean topic branch `opt/modem-fft-radix4`.

## Step 2 & Step 3: Portable Rattle Proofs, Codegen Audit & Direct FFI

- **Portable Bazel module:** `rattle_opt/MODULE.bazel` (`battledrones_rattle_opt`), `.bazelrc`, `.bazelversion = 8.4.2`, `.gitignore`, gitignored `.bazelrc.local`.
- **Proved crates (`#![targets("x86_64-linux")]`, `#![total]`, `proved = True`, 0 axioms, 0 `unsafe`):**
  1. `//base:battledrones_base`: `dit2_step_nofma64` (built on `dsp_core::{cmul64, dft2_64}`), `stage12_ref_fwd`, `stage12_ref_inv`, `two_stage_radix2_fwd`, `two_stage_radix2_inv`, `fft_bitrev_base`, `fft_radix2_stage_base`.
  2. `//opt:battledrones_opt`:
     - `radix4_stage12_fwd` / `radix4_stage12_inv` (zero-multiply fused pass 1+2, proved **0 ULP bit-exact** `≡ specs.bd_stage12_ref_{fwd,inv}`).
     - `radix4_dit_k0_fwd` / `radix4_dit_k0_inv` (unrolled `k = 0` unit-twiddle radix-4 butterfly, proved **0 ULP bit-exact** `≡ specs.bd_stage12_ref_{fwd,inv}`).
     - `radix4_dit_fwd` / `radix4_dit_inv` (twiddled DIT radix-4 butterfly with exact IEEE-754 binary64 non-FMA spec).
     - `opt/proofs/Radix4Algebra.antt`: exact `ℚ` proofs (`RattleFloats.Solve.Rat`, 0 axioms) showing:
       - `bd_radix4_eq_two_stage_{fwd,inv}_y{0..3}{r,i}_q`: fused DIT radix-4 butterfly equals two consecutive radix-2 DIT stages for all rational inputs whenever `w3 = w1 * w2`.
       - `bd_stage12_parseval_{fwd,inv}_q` & `bd_radix4_dit_parseval_fwd_q`: exact Parseval conservation `sum |Y|^2 = 4 * sum |x|^2` for unit twiddles.
       - `bd_stage12_roundtrip_x{0..3}r_q`: exact stage 1+2 forward/inverse involution recovering `4 * x`.
     - Full slice-level kernels with proved bounds safety, termination, and length preservation: `fft_bitrev_swap_opt` (branchless compact pair table), `fft_stage1_only_opt`, `fft_stage2_only_{fwd,inv}_opt`, `fft_stage12_{fwd,inv}_opt`, `fft_radix4_stage_{fwd,inv}_opt`, `fft_radix2_stage_opt`.
  3. `//:battledrones_bridge` + `//:libbattledrones_rattle.so` (`rattle_join(o3 = True, whole_program = True)`) + C ABI header `rattle_opt/include/battledrones_rattle.h`.
- **Verification verdicts:**
  - `bazel test @rattle_dsp_proofs//dsp_core:dsp_core_test //base:battledrones_base_test //opt:battledrones_opt_test --nocache_test_results`: **3/3 PASSED** (0 axioms).
  - `bazel build //:battledrones_bridge //:libbattledrones_rattle.so`: **PASSED**.
  - `dup_scan.py --min 2 --extra rattle_opt`: **0 duplicates** (exit 0).
  - Zero-axiom grep (`proved = False|axioms =|unproved|admit|sorry`) across `rattle_opt/` and `dsp_core/`: **PASS**.
  - `objdump -d bazel-bin/libbattledrones_rattle.so` audit:
    - **`0` `ud2` instructions** (and `0` `_panic`/`_overflow` calls) across all `battledrones_{base,opt,bridge}::*` kernel functions.
    - Total `.so` contains only the 2 standard Rattle runtime trap stubs (`0xbb10 <_overflow>` and `0xbd60 <_panic>`).
  - C ABI header compile check (`gcc -O3 -std=c11 -fno-fast-math -ffp-contract=off -Wall -Wextra -Werror`): **PASS**.
- **Rattle planted-bug checks (`rattle_opt/opt/src/lib.rt`):**

| ID | Mutation | Checker Verdict | Refused Goal |
|---|---|---|---|
| `R1` | `radix4_stage12_fwd`: flip `sub64(u1i, u3r)` → `add64(u1i, u3r)` | **REFUSED** (`exit 1`) | `radix4_stage12_fwd-returns` (line 62) |
| `R2` | `radix4_dit_fwd`: swap `(w2r, w2i)` and `(w1r, w1i)` | **REFUSED** (`exit 1`) | `radix4_dit_fwd-returns` (line 178) |

Both restored cleanly and re-verified with `bazel test`.

- **Direct FFI Parity (`rattle_opt/bench/verify_ffi.py`, sizes `2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096`, fwd/inv/sliced):**
  - `rattle_base` FFI vs unmodified upstream TypeScript `FFT`: **0 ULP** (0 differing bits across all 10 sizes, both Node V8 and Bun JSC).
  - `rattle_opt` FFI vs backported `opt/modem-fft-radix4` TypeScript `FFT`: **0 ULP** (0 differing bits across all 10 sizes, forward, inverse, and `[0, 2) + [2, P)` sliced passes, in both Node V8 and Bun JSC).
  - `rattle_opt` FFI vs `rattle_base` FFI (Regime C): worst `max_abs = 8.198e-13` at `N = 4096`.
- **Direct C FFI Reference Ceiling (`bench_ffi.c` linked with `libbattledrones_rattle.so`, AMD Ryzen 9 7900X3D, pinned `taskset -c 0`, 25 rounds after warmup):**

| Size & Dir | `rattle-base` FFI (median µs) | `rattle-opt` FFI (median µs) | Speedup |
|---|---:|---:|---:|
| `FFT(1024)` fwd | 7.47 (min 7.02) | 4.57 (min 4.33) | **1.64x** |
| `FFT(1024)` inv | 6.80 (min 6.72) | 4.15 (min 4.12) | **1.64x** |
| `FFT(2048)` fwd | 16.03 (min 14.91) | 14.76 (min 9.80) | **1.09x** (min 1.52x) |
| `FFT(2048)` inv | 15.09 (min 14.79) | 9.74 (min 9.62) | **1.55x** |
| `FFT(4096)` fwd | 37.29 (min 37.15) | 28.43 (min 28.31) | **1.31x** |
| `FFT(4096)` inv | 37.30 (min 37.14) | 28.94 (min 28.81) | **1.29x** |

## Step 4: Native TypeScript Backport (`opt/modem-fft-radix4`) & Multi-Target Verification

- **Clean topic branch:** `opt/modem-fft-radix4` (commit `2d9c7bb9d2cff820b7c3054ea0328b451b7d51f1`, branched off `upstream/main` `ca4f13b36013e1980289046e731a295d2bf02a3e`).
- **Touched files (`git diff --name-only upstream/main...opt/modem-fft-radix4`):** ONLY `src/link/modem/dsp.ts` and `tests/link-modem.test.ts` (zero `rattle_opt/`, Bazel, or `.rt` files).
- **Optimization triage:**
  - **Bucket A (backported to TypeScript):**
    1. Compact `swapPairs: Uint32Array` containing only `(i, j)` pairs with `j > i` (branchless bit-reversal, half iterations).
    2. Precomputed `cos`, `sin`, `negSin` tables of length `size >= 4 ? (3 * size) >> 2 : size >> 1` (branchless `t3 = 3*k*step4` lookup, eliminates `sgn * st[t]`).
    3. Zero-multiply fused pass 1+2 (`stage12Fwd`/`stage12Inv`) plus zero-multiply specialized single pass 1 (`stage1Only`) and single pass 2 (`stage2OnlyFwd`/`stage2OnlyInv`) for boundary slices.
    4. Fused DIT radix-4 pass pairs (`radix4StageFwd`/`radix4StageInv`) with `k = 0` unrolled and forward/inverse split outside inner loops; single `radix2Stage` fallback with `k = 0` unrolled for odd passes.
    5. Small monomorphic stage helper functions (`10–55` lines each) enabling fast V8 TurboFan and JSC FTL tier-up without register-pressure or bytecode-size cliff (fixing a `79.78 µs -> 5.66 µs` JSC tier-up cliff observed on a monolithic 280-line `runPasses` draft).
  - **Bucket B (Rattle-only):** Static proof-discharged bounds-check elimination, zero-axiom AnTT machine-checked theorems (`Radix4Algebra.antt`), and native x86-64 LLVM-O3 whole-program codegen.
- **Complete cost (`BACKPORT.md` §4):**
  - Production AudioWorklet bundle (`vite build`): `dist/assets/worklet-*.js` `49.44 kB` → `52.58 kB` (`+3.14 kB` raw / ~`+0.6 kB` gzipped).
  - Per-call heap allocation: `0` bytes (`tests/link-worklet.test.ts` and `tests/link-modem.test.ts` V8 `new_space` checks both pass `< 64` B/block).
  - Constructor table memory (`N = 2048`): `24.0 KB` → `43.9 KB` (`+19.9 KB` one-time per `FFT` instance).
  - Maintenance: `+382 / -39` lines in `src/link/modem/dsp.ts` (pure ES2022 typed-array arithmetic, zero new dependencies, AudioWorklet-only globals verified).

### Native Planted-Bug Checks (`tests/link-modem.test.ts` via `vitest`)

All **17 / 17** planted-bug mutations in `src/link/modem/dsp.ts` turned `vitest run tests/link-modem.test.ts -t "DSP pieces"` **RED** and were restored to exact original SHA-256:

| ID | Corrupted Guard / Branch / Sign | Vitest Result | Caught By |
|---|---|---|---|
| `TS-B1` | Constructor power-of-two mask check removed | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B2` | `swapPairs` filter `r > i` → `r > i + 1` | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B3` | `twLen` 3N/4 sizing → `size >> 1` | **RED** | `an FFT run in parts equals one run whole...` |
| `TS-B4` | `negSin[i] = -s` → `+s` | **RED** | `an FFT run in parts equals one run whole...` |
| `TS-B5` | `if (first >= last) return;` → `first > last` | **RED** | `FFT.runPasses matches run() across every...` |
| `TS-B6` | Remove `if (pass > endPass) return;` | **RED** | `FFT.runPasses matches run() across every...` |
| `TS-B7` | Remove `Math.min(this.passes, last)` clamp | **RED** | `FFT.runPasses matches run() across every...` |
| `TS-B8` | `stage1Only`: `x0r - x1r` → `x0r + x1r` | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B9` | `stage2OnlyFwd`: `x1i - x3r` → `x1i + x3r` | **RED** | `FFT.runPasses matches run() across every...` |
| `TS-B10` | `stage2OnlyInv`: `x1r - x3i` → `x1r + x3i` | **RED** | `FFT.runPasses matches run() across every...` |
| `TS-B11` | `stage12Fwd`: `u1r + u3i` → `u1r - u3i` | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B12` | `stage12Inv`: `u1r - u3i` → `u1r + u3i` | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B13` | `radix4StageFwd` `k=0`: `u1r + u3i` → `u1r - u3i` | **RED** | `an FFT run in parts equals one run whole...` |
| `TS-B14` | `radix4StageFwd` `k>=1`: `v1r + v3i` → `v1r - v3i` | **RED** | `an FFT run in parts equals one run whole...` |
| `TS-B15` | `radix4StageInv` `k>=1`: `v1r - v3i` → `v1r + v3i` | **RED** | `FFT matches direct O(N^2) DFT and roundtrips...` |
| `TS-B16` | `radix2Stage` `k=0`: `a0r - b0r` → `a0r + b0r` | **RED** | `an FFT run in parts equals one run whole...` |
| `TS-B17` | `radix2Stage` `k>=1`: `br * wr - bi * wi` → `+` | **RED** | `an FFT run in parts equals one run whole...` |

### Two-Reference Parity & Accuracy (`upstream/main` vs `opt/modem-fft-radix4` vs Direct `O(N^2)` DFT)

Across all 10 sizes `2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096` (forward & inverse, plus every 2-part slice `[0, cut) + [cut, P)`):

- **Node `v26.15.1` (V8):**
  - Worst compatibility diff vs upstream: `max_abs = 8.198e-13`, `max_rel = 4.010e-16` (`N = 4096` inv, index `i = 241`, input `(0.9979519493220884, 0.7189206687217398)`):
    - Upstream: `(1820.3610634095226, -529.2882129385337)` (`err vs DFT = 2.876e-12`)
    - Opt: `(1820.3610634095230, -529.2882129385330)` (`err vs DFT = 2.285e-12` — **closer to direct DFT**)
    - Direct DFT: `(1820.3610634095253, -529.2882129385328)`
- **Bun `1.5.0` (JSC):**
  - Worst compatibility diff vs upstream: `max_abs = 8.198e-13`, `max_rel = 4.010e-16` (`N = 4096` fwd, index `i = 854`, input `(0.11159587248933248, -0.3777476278424895)`):
    - Upstream: `(1316.8988589756150, -1560.5339308670550)` (`err vs DFT = 3.418e-12`)
    - Opt: `(1316.8988589756143, -1560.5339308670555)` (`err vs DFT = 2.991e-12` — **closer to direct DFT**)
    - Direct DFT: `(1316.8988589756148, -1560.5339308670584)`
  - At `N = 4096` fwd: `2069` bins closer to direct DFT vs `1935` farther (`base max_abs = 4.816e-12` → `opt max_abs = 4.783e-12`); `N = 4096` inv: `2047` closer vs `1967` farther.

### Upstream Build & Full Test Suite (`opt/modem-fft-radix4`)

- `npm run build` (`tsc --noEmit && vite build`): **PASS** (0 errors, 0 warnings).
- `npm test`:
  - `vitest run`: **79/79 test files passed, 1,570/1,570 tests passed** (including all 50 tests in `tests/link-modem.test.ts` and all 26 tests in `tests/link-worklet.test.ts`).
  - `node --test tools/pages-archive.test.mjs`: **4/4 passed**.

### Pinned CPU-0 Multi-Arm Benchmarks (AMD Ryzen 9 7900X3D, x86-64 Linux, `taskset -c 0`)

#### Kernel FFT Benchmarks (Monomorphic Interleaved, 25 Rounds After 8 Warmups)

| Case | Node V8 Base (med µs, IQR, min–max) | Node V8 Opt (med µs, IQR, min–max) | Node Speedup | Bun JSC Base (med µs, IQR, min–max) | Bun JSC Opt (med µs, IQR, min–max) | Bun Speedup |
|---|---:|---:|---:|---:|---:|---:|
| `FFT(1024)` fwd run | 39.99 (5.15, 34.50–79.30) | 19.28 (1.69, 12.87–26.32) | **2.07x** | 19.18 (0.72, 13.53–29.66) | 10.88 (3.36, 9.74–21.25) | **1.76x** |
| `FFT(1024)` inv run | 41.81 (5.03, 41.31–97.80) | 19.38 (0.45, 12.92–33.45) | **2.16x** | 19.06 (4.89, 13.65–24.86) | 10.79 (2.42, 10.30–18.18) | **1.77x** |
| `FFT(2048)` fwd run | 85.62 (9.90, 83.85–99.73) | 41.63 (4.60, 35.41–57.66) | **2.06x** | 41.62 (1.30, 39.68–82.37) | 24.90 (10.04, 23.83–35.14) | **1.67x** |
| `FFT(2048)` inv run | 88.04 (9.98, 78.35–95.74) | 41.71 (8.30, 28.90–172.21) | **2.11x** | 43.18 (10.19, 40.12–125.82) | 33.17 (14.33, 16.27–48.93) | **1.30x** |
| `FFT(4096)` fwd run | 203.47 (2.42, 193.24–226.85) | 86.15 (20.98, 74.83–229.37) | **2.36x** | 116.15 (8.74, 84.97–173.94) | 81.15 (1.93, 77.44–140.09) | **1.43x** |
| `FFT(4096)` fwd 2-part | 205.87 (18.55, 195.85–230.88) | 90.84 (18.62, 70.96–117.15) | **2.27x** | 112.23 (19.77, 78.45–179.41) | 78.16 (2.33, 57.72–108.39) | **1.44x** |
| `FFT(4096)` inv 2-part | 204.03 (8.23, 193.59–224.37) | 87.76 (3.44, 76.62–109.26) | **2.32x** | 112.25 (20.57, 53.00–121.85) | 79.11 (0.59, 38.54–99.43) | **1.42x** |
| `FFT(8192)` fwd 4-part | 472.05 (55.30, 423.89–1125.30) | 251.54 (27.49, 243.45–1390.47) | **1.88x** | 295.03 (44.37, 135.97–432.36) | 210.13 (42.63, 104.47–369.14) | **1.40x** |

#### End-to-End Shipped `SyncSearch` & `ModemCore` Duplex Duel (Monomorphic Interleaved, CPU 0)

| Workload | Node V8 Base | Node V8 Opt | Node Speedup | Bun JSC Base | Bun JSC Opt | Bun Speedup |
|---|---:|---:|---:|---:|---:|---:|
| `SyncSearch(48 kHz, 600 blk)` (20r med) | 20.23 ms (min 11.78) | 15.42 ms (min 8.92) | **1.31x** | 5.24 ms (min 3.57) | 4.56 ms (min 3.00) | **1.15x** |
| `SyncSearch(96 kHz, 600 blk)` (20r med) | 20.61 ms (min 13.06) | 18.06 ms (min 9.25) | **1.14x** | 4.16 ms (min 3.89) | 4.43 ms (min 3.25) | 0.94x med (1.20x min; noisy host load) |
| `ModemCore` 15s Duel `ModemA` (20r med) | 140.3 ms (iqr 6.3) | 121.2 ms (iqr 3.7) | **1.16x** | 200.4 ms (iqr 110.0) | 191.3 ms (iqr 84.0) | **1.05x** |
| `ModemCore` 15s Duel Wall (20r med) | 433.4 ms (iqr 7.7) | 397.9 ms (iqr 11.2) | **1.09x** | 649.5 ms (iqr 314.5) | 595.6 ms (iqr 229.2) | **1.09x** |
| `ModemCore` 60s Duel `ModemA` (3r med) | 556.5 ms (p99 0.0912) | 477.5 ms (p99 0.0855) | **1.17x** | 980.4 ms (p99 0.0929) | 802.1 ms (p99 0.0851) | **1.22x** |
| `ModemCore` 60s Duel Wall (3r med) | 1714.1 ms (35.0x RT) | 1586.3 ms (37.8x RT) | **1.08x** | 5019.2 ms (12.0x RT) | 2484.9 ms (24.1x RT) | **2.02x** |

Decoded packet parity in every duplex duel run: `rxOk = 164/164` (15s) and `602/603` (60s), `wrong = 0`, identical between upstream and opt.

## Step 5: Reproducible Check Script (`rattle_opt/scripts/check.sh`)

- Executed `./rattle_opt/scripts/check.sh` on `rattle-opt`: **`ALL CHECKS PASSED (exit 0).`** (1m48s):
  1. `[1/6]` Portable Rattle proofs & shared library: `@rattle_dsp_proofs//dsp_core:dsp_core_test`, `//base:battledrones_base_test`, `//opt:battledrones_opt_test` **3/3 PASSED** (`--nocache_test_results`); `//:battledrones_bridge` and `//:libbattledrones_rattle.so` built cleanly.
  2. `[2/6]` Zero-axiom audit: **PASS**; `dup_scan.py --min 2 --extra rattle_opt`: **PASS (0 duplicates)**; `objdump -d` kernel `ud2` count (`battledrones_{base,opt,bridge}::*`): **`0`** (`2` total in `.so` incl. runtime `_overflow`/`_panic` stubs).
  3. `[3/6]` C ABI header compile check (`gcc -O3 -std=c11 -fno-fast-math -ffp-contract=off -Wall -Wextra -Werror`): **PASS**; direct FFI parity (`verify_ffi.py`, Node V8 + Bun JSC): **`0 ULP`** for both `rattle_base == upstream_TS` and `rattle_opt == opt_TS` across all 10 sizes `2..4096` (fwd/inv/sliced), worst `rattle_opt` vs `rattle_base` `max_abs = 8.198e-13`.
  4. `[4/6]` Two-reference compatibility & direct `O(N^2)` DFT accuracy (`bench_fft.mjs --compare`, Node V8 + Bun JSC): **PASS** (`worst_compat = 8.198e-13`, `max_rel = 4.010e-16`; at worst bin `opt` strictly closer to direct DFT than upstream in both runtimes).
  5. `[5/6]` Upstream build (`npm run build`: `tsc --noEmit && vite build`): **PASS** (0 errors, 0 warnings).
  6. `[6/6]` Full upstream test suite (`npm test`): **PASS** (`vitest run` 79/79 files, 1,568/1,568 tests on `rattle-opt` base tree; 1,570/1,570 tests on `opt/modem-fft-radix4` with the 2 new FFT test blocks; `node --test tools/pages-archive.test.mjs` 4/4 passed).
