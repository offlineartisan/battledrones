# Target Sheet: `simonw/battledrones` (`FFT` / `FFT.runPasses` in `src/link/modem/dsp.ts`)

> **Status:** Target sheet authored at Step 1 before proving or editing upstream code. See `FLOW_LEDGER.md` for checker verdicts, frozen oracle digests, planted-bug runs, and pinned measurements.

## 1. Repository & Upstream Policy

- **Upstream URL:** `https://github.com/simonw/battledrones`
- **Fork URL:** `https://github.com/offlineartisan/battledrones`
- **Default / PR base branch:** `main` (HEAD verified at `ca4f13b36013e1980289046e731a295d2bf02a3e`, tag `v14`)
- **Root license:** `Apache-2.0` (`LICENSE`, Apache License Version 2.0, January 2004).
- **Per-file license headers:** `src/link/modem/dsp.ts`, `src/link/modem/sync.ts`, `src/link/modem/core.ts`, `tests/link-modem.test.ts`, and `tests/link-worklet.test.ts` carry no separate SPDX headers and fall under the repository's root `Apache-2.0` license.
  - **Copyleft boundary:** Fully permissive `Apache-2.0` across root and all target/caller files. No copyleft dependencies or optional GPL build flags.
- **AI policy & contribution rules:**
  - No `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, or `.github/PULL_REQUEST_TEMPLATE.md` in repo. No AI restriction (the project itself documents AI-assisted development in `README.md`), no DCO/CLA requirement, no issue-first gate.
- **TypeScript & build gates (`tsconfig.json`, `package.json`, `.github/workflows/test.yml`):**
  - Target `ES2022`, module `ESNext`, `moduleResolution: "bundler"`, `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `isolatedModules: true`, `noEmit: true`.
  - Build gate: `npm run build` (`tsc --noEmit && vite build`).
  - Test gate: `npm test` (`vitest run && node --test tools/pages-archive.test.mjs`). CI runs on `ubuntu-latest` with Node 24.
  - No Prettier/ESLint config files in repo; match existing file style in `src/link/modem/dsp.ts` (2-space indent, double quotes, semicolons, `!` non-null assertions for checked typed-array indexing under `noUncheckedIndexedAccess`, concise JSDoc comments).
- **AudioWorklet & real-time regression guards:**
  - `tests/link-modem.test.ts:1345`: static AST/regex guard banning non-AudioWorklet globals (`performance`, `setTimeout`, `self`, `window`, `document`, `crypto`, `fetch`, `import.meta`, `Math.random`, etc.) across `src/link/modem/**/*.ts`.
  - `tests/link-modem.test.ts:1364`: 60 s full-duplex duel CPU gate (`ModemCore.process()` 128-frame blocks `< 0.7 ms` at p99, simulated room `> 5x` real time, `> 95%` packet delivery).
  - `tests/link-modem.test.ts:1395` and `tests/link-worklet.test.ts:644`: V8 `new_space` young-generation allocation gate (`< 64` bytes/block in steady state; zero per-call heap allocations in `FFT.run` / `FFT.runPasses`).
- **Build hash notice (`vite.config.ts` & `tools/arena/files.ts`):**
  - `duelHash()` hashes `src/sim`, `src/versus`, `src/link`, `src/net`, `src/game/local-side.ts`. Any edit to `src/link/modem/dsp.ts` updates `__DUEL_HASH__` (expected for sound-duel code changes; `simHash` and `ffaHash` are unaffected).
- **Work in flight (checked via `gh pr list --repo simonw/battledrones --state all --limit 15`):**
  - Open PR `#51` ("Add Afterglow arcade mode, quick orders and a battlefield graphics overhaul") and open PR `#47` ("Free-for-all AI closes out won battles; full field yield, Goliath income, kill-credit fixes") do not touch `src/link/`. Zero conflicts with `src/link/modem/dsp.ts` or `tests/link-modem.test.ts`.

## 2. Intended Execution Environments & Build Matrix

| Target / Preset | Hot-Path Backend | Engine / Arch | Default FP Contraction | Memory / Allocation Constraints | Verification Method |
|---|---|---|---|---|---|
| Node.js (Vitest / CI / local checks) | Pure TypeScript/ES2022 `Float64Array` (`src/link/modem/dsp.ts`) | Node.js v26.15.1 (V8 TurboFan/Maglev, x86-64 Linux; CI uses Node 24) | Off (ECMA-262 IEEE-754 binary64 arithmetic; separate `*` and `+`/`-`) | `< 64` B/block V8 `new_space` in steady state; zero per-call heap alloc | Native run (`npm run build`, `npm test`, pinned `taskset -c 0` benches) |
| Bun (JavaScriptCore / Safari-family JIT) | Pure TypeScript/ES2022 `Float64Array` (`src/link/modem/dsp.ts`) | Bun 1.5.0 (JavaScriptCore FTL/DFG, x86-64 Linux) | Off (ECMA-262 IEEE-754 binary64) | Zero per-call heap alloc | Native run (cross-engine parity + pinned `taskset -c 0` benches) |
| Browser AudioWorklet (Chrome/V8, Safari/JSC, Firefox/SpiderMonkey) | Bundled ES2022 module (`vite build`, `src/link/worklet.ts`) | Browser AudioWorkletGlobalScope (desktop & mobile ARM64/x86-64) | Off (ECMA-262 IEEE-754 binary64) | Strict real-time 128-frame audio quantum (~2.67 ms at 48 kHz); AudioWorklet-only globals; zero per-call alloc | Compiled (`vite build`), worklet unit suite (`tests/link-worklet.test.ts`) + V8 & JSC engines tested natively; mobile browser hardware not tested |
| Rattle proof & FFI reference ceiling (`rattle_opt/`) | Proved x86-64 Linux Rattle crates (`battledrones_base`, `battledrones_opt`, `libbattledrones_rattle.so`) | Rattle + LLVM O3 whole-program (`x86_64-linux`, AMD Ryzen 9 7900X3D) | Off (exact `dsp_core::{add64, sub64, mul64, cmul64}` non-FMA IEEE-754 binary64) | Zero heap allocation; in-place `&mut [f64]` | Native run (`bazel test`, `bazel build`, direct Python `ctypes` FFI parity & bench) |

## 3. Configuration Options

`FFT` and the acoustic modem have runtime configuration parameters rather than compile-time preprocessor flags:

| Option | Default | Effect on output | Effect on speed or memory | Upstream tests that exercise it |
|---|---|---|---|---|
| `ModemConfig.sampleRate` | `48000` (44.1 kHz, 48 kHz, 96 kHz, 192 kHz; low plan down to 24 kHz) | Sets overlap-save FFT length `M` (`2048` at 24 kHz, `4096` at 44.1/48 kHz, `8192` at 96 kHz, `16384` at 192 kHz), `half = FFT(M/2)`, `small = FFT(M/4)` | Larger `M` increases FFT work; `fwdParts = max(1, M/4096)` and `bandSplits = max(1, Md/2048)` slice `runPasses` across blocks above 48 kHz | `tests/link-modem.test.ts` (44.1, 48, 96, 192 kHz) |
| `ModemConfig.plan` | `"high"` (`"high"` or `"low"`) | Selects tone bands and payload capacity (`188` vs `186` bits) | `"detect"` searches 2 host bands (`CorrBand`s) per block, doubling inverse FFT count | `tests/link-modem.test.ts` (both plans + `"detect"`) |
| `ModemMode` | `"robust"` (`"robust"` or `"fast"`) | Packet symbol length (4 vs 2 high; 8 vs 4 low); sync search always correlates both patterns A and B | Same FFT workload per sync block | `tests/link-modem.test.ts` (both modes + live switching) |
| `FFT(size)` | `size >= 2`, power of two (`RangeError` otherwise) | Computes unscaled DFT/IDFT `X[k] = Σ x[n]·e^{∓j2πkn/M}` | Constructor allocates twiddle & permutation tables once; `run`/`runPasses` allocate 0 bytes | `tests/link-modem.test.ts` (`DSP pieces` + all modem tests) |
| `FFT.runPasses(..., first, last)` | `[0, this.passes)` via `run()` | Executes half-open pass range `[first, last)` (pass `0` = bit-reversal, pass `p ≥ 1` = butterfly stage of length `2^p`) | Splits large FFTs across audio quanta (`M >= 8192`) | `tests/link-modem.test.ts:1080`, `SyncSearch` at 96/192 kHz |

## 4. Shipped-Build Impact Truth Table

- **Target file:** `src/link/modem/dsp.ts` (`FFT` class: constructor, `size`, `passes`, `run`, `runPasses`).
- **Real shipped callers:**
  - `src/link/modem/sync.ts:117` (`CorrBand` constructor): `new FFT(M)` — runs `fft.run(re, im, false)` 3 times during modem initialization to precompute `h`, `a`, `b` spectra.
  - `src/link/modem/sync.ts:361,503` (`SyncSearch.forwardPart`): `this.half = new FFT(M / 2)` — runs forward `this.half.runPasses(zRe, zIm, false, ...)` on every non-silent sync overlap-save block (`N = 2048` at 44.1/48 kHz; `4096` split in 2 at 96 kHz; `8192` split in 4 at 192 kHz).
  - `src/link/modem/sync.ts:364,574` (`SyncSearch.bandJob`): `this.small = new FFT(Md)` (`Md = M / 4`) — runs inverse `this.small.runPasses(yRe, yIm, true, ...)` **3 times per searched band** (`x_bp`, pattern A, pattern B) per sync block (`N = 1024` at 44.1/48 kHz; `2048` at 96 kHz; `4096` split in 2 at 192 kHz).
  - Reached from `ModemCore.process()` (`src/link/modem/core.ts:331`) inside the AudioWorklet (`src/link/worklet.ts`), `RoomLink` (`src/link/room-transport.ts`), and all Node/browser sound-duel builds.
- **Bypass check:** No external FFT library or WebAudio `AnalyserNode` bypasses `src/link/modem/dsp.ts`. Every shipped browser AudioWorklet, Node test, and Bun execution runs this exact TypeScript class directly.

## 5. Numerical & Cross-Backend API Contract

- **Regime:** **Regime C** — algebraic equivalence over `ℚ` between two consecutive radix-2 DIT stages `[p, p+1]` and one fused radix-4 DIT butterfly (plus **Regime B / 0 ULP** bit-exact equivalence for pass 1 + pass 2 fusion `radix4_stage12_fwd/inv` against sequential unit-twiddle pass 1 + exact-`±j` pass 2, and `0 ULP` bit-exact parity between `rattle_opt` FFI kernels and the TypeScript radix-4/radix-2 backport on identical twiddle tables).
- **Why Regime C vs unmodified upstream:**
  - Upstream evaluates two consecutive radix-2 stages using `W^{2k}` then `W^k` and `W^{k+q}` (including `Math.cos(π/2) ≈ 6.123e-17` on pass 2 and separate rounding on intermediate sums).
  - Fused radix-4 evaluates `t1 = x1 * W^{2k}`, `t2 = x2 * W^k`, `t3 = x3 * W^{3k}` and exact `±j` rotation (`cos(π/2) = 0, sin(π/2) = 1`), changing rounding order by a few ULPs (`~1e-15` to `~1e-13` relative error at `N <= 4096`) and improving accuracy against the exact mathematical DFT.
- **Two references (`BACKPORT.md` §3):**
  1. **Compatibility reference (frozen oracle):** Unmodified upstream `FFT` (`ca4f13b`) on deterministic pseudo-random complex vectors (`hash32` + sinusoidal mix) for sizes `2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096` (both forward and inverse, full `run()` and sliced `runPasses()`). Record SHA-256 digests and exact worst-case elementwise `max_abs` and `max_rel` diffs.
  2. **Independent accuracy reference:** Direct `O(N^2)` complex DFT `X[k] = Σ_{n=0}^{N-1} x[n]·e^{∓j2πkn/N}` computed independently in `Float64` (and spot-checked against Python `math`/`decimal` high-precision reference) without `FFT`'s code. Compare both unmodified upstream and optimized radix-4 against the direct DFT to verify accuracy is equal or strictly better.
- **API & Slicing contract:**
  - Public API preserved identically: `readonly size: number`, `get passes(): number`, `run(re: Float64Array, im: Float64Array, inverse: boolean): void`, `runPasses(re: Float64Array, im: Float64Array, inverse: boolean, first: number, last: number): void`, throwing `RangeError` for `size < 2 || (size & (size - 1)) !== 0`.
  - Any contiguous partition `[p0=0, p1), [p1, p2), ..., [pm-1, pm=passes)` produces results matching `run()` (within Regime C `<= 1e-11` abs error; bit-exact `0 ULP` across pass 1 / pass 2 boundaries and any even-length split).
  - Empty or inverted slice `first >= last` is a safe no-op.

## 6. Memory, Stack & Allocation Budget

- **Per-call heap allocation:** Strictly `0` bytes in `run()` and `runPasses()` (verified by V8 `new_space` AudioWorklet tests `< 64` B/block in `tests/link-worklet.test.ts` and `tests/link-modem.test.ts`).
- **Constructor table memory (one-time per `FFT` instance):**
  - Upstream (`N = 2048`): `cos` (`8 KB`) + `sin` (`8 KB`) + `rev` (`8 KB`) = `24 KB`.
  - Candidate (`N = 2048`): `cos` (`12 KB`) + `sin` (`12 KB`) + `negSin` (`12 KB`) + `swapPairs` (`~7.9 KB`, strictly `< 8 KB`) = `~43.9 KB` (`+19.9 KB` one-time in constructor; `SyncSearch` allocates only `half` and `small` once per modem).
- **Stack budget:** No recursion, no per-call typed-array views; fixed scalar locals only. In Rattle (`rattle_opt/`), zero heap allocation and flat O(1) stack frames.

## 7. Role of Rattle on Each Target

- **x86-64 Linux (`rattle_opt/`):** Proved reference scalar radix-2/two-stage kernels (`battledrones_base`) and proved radix-4/stage-1+2/bitrev-swap kernels (`battledrones_opt`) compiled via `rattle_join(o3 = True, whole_program = True)` into `libbattledrones_rattle.so` (`#![targets("x86_64-linux")]`, `#![total]`, `proved = True`, `0` axioms, `0` `unsafe`). Serves as the mechanically verified algebraic & IEEE-754 reference and native-code ceiling via direct C ABI / Python `ctypes` FFI.
- **Upstream JavaScript / TypeScript targets (Node V8, Bun JSC, Browser AudioWorklet on x86-64 & ARM64):** Clean, idiomatic, zero-dependency TypeScript backport in `src/link/modem/dsp.ts` on branch `opt/modem-fft-radix4`. Rattle proofs cover only the separate Rattle kernels in `rattle_opt/`, never the TypeScript patch shipped to upstream.
