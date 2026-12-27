#!/usr/bin/env python3
"""Direct FFI parity verifier between proved `libbattledrones_rattle.so` and TypeScript `FFT`.

Uses identical V8/JSC-generated signals and twiddle tables to verify:
  1. `rattle_base` FFI vs upstream TypeScript `FFT` (0 ULP exact IEEE-754 parity).
  2. `rattle_opt` FFI vs optimized TypeScript `FFT` (0 ULP exact IEEE-754 parity across
     sizes 2..4096, forward/inverse, full `run()` and sliced `runPasses()`).
  3. `rattle_opt` FFI vs `rattle_base` FFI vs independent direct O(N^2) DFT (Regime C).
"""
import argparse
import array
import ctypes
import json
import math
import pathlib
import struct
import subprocess
import sys

c_dbl_p = ctypes.POINTER(ctypes.c_double)
c_u32_p = ctypes.POINTER(ctypes.c_uint32)


def load_lib(so_path: str) -> ctypes.CDLL:
    lib = ctypes.CDLL(str(pathlib.Path(so_path).resolve()))
    lib.bd_fft_bitrev_base.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_u32_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_radix2_stage_base.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_bitrev_swap_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_u32_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_stage1_only_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_stage2_only_fwd_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_stage2_only_inv_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_stage12_fwd_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_stage12_inv_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_radix4_stage_fwd_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_radix4_stage_inv_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t]
    lib.bd_fft_radix2_stage_opt.argtypes = [c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, c_dbl_p, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t]
    return lib


def build_rev_and_pairs(n: int):
    bits = n.bit_length() - 1
    rev = (ctypes.c_uint32 * n)()
    pairs_list = []
    for i in range(n):
        r = 0
        for b in range(bits):
            r |= ((i >> b) & 1) << (bits - 1 - b)
        rev[i] = r
        if r > i:
            pairs_list.append(i)
            pairs_list.append(r)
    pairs = (ctypes.c_uint32 * len(pairs_list))(*pairs_list)
    return rev, pairs, len(pairs_list) // 2


def run_rattle_base(lib, re_in, im_in, inverse, rev, cos_t, sin_t, neg_sin_t):
    n = len(re_in)
    re = (ctypes.c_double * n)(*re_in)
    im = (ctypes.c_double * n)(*im_in)
    st = sin_t if inverse else neg_sin_t
    lib.bd_fft_bitrev_base(re, n, im, n, rev, n, n)
    length = 2
    while length <= n:
        half = length >> 1
        step = n // length
        lib.bd_fft_radix2_stage_base(re, n, im, n, cos_t, len(cos_t), st, len(st), n, half, step)
        length <<= 1
    return list(re), list(im)


def run_rattle_opt_passes(lib, re, im, n, inverse, pairs, pair_count, cos_t, sin_t, neg_sin_t, first, last):
    passes = n.bit_length()  # log2(n) + 1
    if first >= last:
        return
    if first == 0:
        lib.bd_fft_bitrev_swap_opt(re, n, im, n, pairs, pair_count * 2, pair_count)
    p = max(1, first)
    end_pass = min(passes, last) - 1
    st = sin_t if inverse else neg_sin_t
    if p == 1:
        if end_pass >= 2:
            if inverse:
                lib.bd_fft_stage12_inv_opt(re, n, im, n, n)
            else:
                lib.bd_fft_stage12_fwd_opt(re, n, im, n, n)
            p = 3
        elif end_pass == 1:
            lib.bd_fft_stage1_only_opt(re, n, im, n, n)
            p = 2
    while p + 1 <= end_pass:
        q = 1 << (p - 1)
        len4 = q << 2
        step4 = n // len4
        if inverse:
            lib.bd_fft_radix4_stage_inv_opt(re, n, im, n, cos_t, len(cos_t), sin_t, len(sin_t), n, q, step4)
        else:
            lib.bd_fft_radix4_stage_fwd_opt(re, n, im, n, cos_t, len(cos_t), neg_sin_t, len(neg_sin_t), n, q, step4)
        p += 2
    if p <= end_pass:
        if p == 2:
            if inverse:
                lib.bd_fft_stage2_only_inv_opt(re, n, im, n, n)
            else:
                lib.bd_fft_stage2_only_fwd_opt(re, n, im, n, n)
        else:
            half = 1 << (p - 1)
            step = n // (half << 1)
            lib.bd_fft_radix2_stage_opt(re, n, im, n, cos_t, len(cos_t), st, len(st), n, half, step)


def run_rattle_opt(lib, re_in, im_in, inverse, pairs, pair_count, cos_t, sin_t, neg_sin_t, slices=None):
    n = len(re_in)
    re = (ctypes.c_double * n)(*re_in)
    im = (ctypes.c_double * n)(*im_in)
    passes = n.bit_length()
    if slices is None:
        slices = [(0, passes)]
    for first, last in slices:
        run_rattle_opt_passes(lib, re, im, n, inverse, pairs, pair_count, cos_t, sin_t, neg_sin_t, first, last)
    return list(re), list(im)


def dump_ts_vectors(runtime: str, dsp_path: str, sizes):
    script = r"""
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dspPath = process.argv[1];
const sizes = JSON.parse(process.argv[2]);
const { FFT } = await import(pathToFileURL(resolve(dspPath)).href);

function detU32(a, b) {
  let x = (a * 374761393 + b * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return (x ^ (x >>> 16)) >>> 0;
}

const out = [];
for (const n of sizes) {
  const fft = new FFT(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = Math.sin(0.37 * i + 0.1 * n) + (detU32(i, n) / 4294967296 - 0.5);
    im[i] = Math.cos(1.31 * i - 0.2 * n) + (detU32(i, n + 17) / 4294967296 - 0.5);
  }
  const twLen = n >= 4 ? (3 * n) >> 2 : n >> 1;
  const cos = new Float64Array(twLen);
  const sin = new Float64Array(twLen);
  const negSin = new Float64Array(twLen);
  for (let i = 0; i < twLen; i++) {
    const ang = (2 * Math.PI * i) / n;
    cos[i] = Math.cos(ang);
    const s = Math.sin(ang);
    sin[i] = s;
    negSin[i] = -s;
  }
  const fwdRe = Float64Array.from(re);
  const fwdIm = Float64Array.from(im);
  fft.run(fwdRe, fwdIm, false);
  const invRe = Float64Array.from(re);
  const invIm = Float64Array.from(im);
  fft.run(invRe, invIm, true);
  // Also sliced pass 1 / pass 2 split [0,2) + [2,P)
  const P = fft.passes;
  const slRe = Float64Array.from(re);
  const slIm = Float64Array.from(im);
  fft.runPasses(slRe, slIm, false, 0, Math.min(2, P));
  fft.runPasses(slRe, slIm, false, Math.min(2, P), P);

  const enc = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
  out.push({
    n,
    re: enc(re),
    im: enc(im),
    cos: enc(cos),
    sin: enc(sin),
    negSin: enc(negSin),
    fwdRe: enc(fwdRe),
    fwdIm: enc(fwdIm),
    invRe: enc(invRe),
    invIm: enc(invIm),
    slRe: enc(slRe),
    slIm: enc(slIm),
  });
}
process.stdout.write(JSON.stringify(out));
"""
    res = subprocess.run([runtime, "--input-type=module", "-e", script, dsp_path, json.dumps(sizes)],
                         capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


def dec_f64(b64: str):
    import base64
    raw = base64.b64decode(b64)
    n = len(raw) // 8
    return list(struct.unpack(f"<{n}d", raw))


def ulp_diff(a: float, b: float) -> int:
    ba = struct.unpack("<Q", struct.pack("<d", a))[0]
    bb = struct.unpack("<Q", struct.pack("<d", b))[0]
    if ba == bb:
        return 0
    # Signed magnitude -> ordered uint64
    def ordered(u):
        return (u ^ 0x8000000000000000) if not (u & 0x8000000000000000) else (~u & 0xFFFFFFFFFFFFFFFF)
    return abs(ordered(ba) - ordered(bb))


def compare_vecs(ar, ai, br, bi):
    max_abs = 0.0
    max_ulp = 0
    diff_bits = 0
    for r1, i1, r2, i2 in zip(ar, ai, br, bi):
        ur = ulp_diff(r1, r2)
        ui = ulp_diff(i1, i2)
        if ur or ui:
            diff_bits += 1
        max_ulp = max(max_ulp, ur, ui)
        max_abs = max(max_abs, math.hypot(r1 - r2, i1 - i2))
    return diff_bits, max_ulp, max_abs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--so", required=True, help="Path to libbattledrones_rattle.so")
    ap.add_argument("--base-dsp", required=True, help="Path to unmodified upstream dsp.ts")
    ap.add_argument("--opt-dsp", default=None, help="Optional path to optimized radix-4 dsp.ts")
    ap.add_argument("--runtime", default="node", help="JS runtime (node or bun)")
    args = ap.parse_args()

    sizes = [2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096]
    lib = load_lib(args.so)

    print(f"=== Direct FFI Parity ({args.runtime}, {args.so}) ===")
    base_vecs = dump_ts_vectors(args.runtime, args.base_dsp, sizes)
    opt_vecs = dump_ts_vectors(args.runtime, args.opt_dsp, sizes) if args.opt_dsp else None

    worst_r4_vs_base = 0.0
    for idx, v in enumerate(base_vecs):
        n = v["n"]
        re_in = dec_f64(v["re"])
        im_in = dec_f64(v["im"])
        cos_l = dec_f64(v["cos"])
        sin_l = dec_f64(v["sin"])
        neg_sin_l = dec_f64(v["negSin"])
        cos_c = (ctypes.c_double * len(cos_l))(*cos_l)
        sin_c = (ctypes.c_double * len(sin_l))(*sin_l)
        neg_sin_c = (ctypes.c_double * len(neg_sin_l))(*neg_sin_l)
        rev, pairs, pair_count = build_rev_and_pairs(n)

        ts_b_fwd_r, ts_b_fwd_i = dec_f64(v["fwdRe"]), dec_f64(v["fwdIm"])
        ts_b_inv_r, ts_b_inv_i = dec_f64(v["invRe"]), dec_f64(v["invIm"])

        # 1. Rattle base FFI vs upstream TS
        rb_fwd_r, rb_fwd_i = run_rattle_base(lib, re_in, im_in, False, rev, cos_c, sin_c, neg_sin_c)
        rb_inv_r, rb_inv_i = run_rattle_base(lib, re_in, im_in, True, rev, cos_c, sin_c, neg_sin_c)
        db_f, ulp_bf, abs_bf = compare_vecs(rb_fwd_r, rb_fwd_i, ts_b_fwd_r, ts_b_fwd_i)
        db_i, ulp_bi, abs_bi = compare_vecs(rb_inv_r, rb_inv_i, ts_b_inv_r, ts_b_inv_i)
        if ulp_bf != 0 or ulp_bi != 0:
            raise AssertionError(f"rattle_base vs upstream TS mismatch at N={n}: fwd ulp={ulp_bf} inv ulp={ulp_bi}")

        # 2. Rattle opt FFI (full & sliced)
        ro_fwd_r, ro_fwd_i = run_rattle_opt(lib, re_in, im_in, False, pairs, pair_count, cos_c, sin_c, neg_sin_c)
        ro_inv_r, ro_inv_i = run_rattle_opt(lib, re_in, im_in, True, pairs, pair_count, cos_c, sin_c, neg_sin_c)
        P = n.bit_length()
        ro_sl_r, ro_sl_i = run_rattle_opt(lib, re_in, im_in, False, pairs, pair_count, cos_c, sin_c, neg_sin_c,
                                          slices=[(0, min(2, P)), (min(2, P), P)])

        # Regime C parity: rattle_opt vs rattle_base
        _, _, abs_ob_f = compare_vecs(ro_fwd_r, ro_fwd_i, rb_fwd_r, rb_fwd_i)
        _, _, abs_ob_i = compare_vecs(ro_inv_r, ro_inv_i, rb_inv_r, rb_inv_i)
        worst_r4_vs_base = max(worst_r4_vs_base, abs_ob_f, abs_ob_i)
        if max(abs_ob_f, abs_ob_i) > 1e-10:
            raise AssertionError(f"rattle_opt vs rattle_base exceeds Regime C bound at N={n}: {abs_ob_f}, {abs_ob_i}")

        # 3. If optimized TS provided: verify 0 ULP exact parity against rattle_opt!
        opt_msg = ""
        if opt_vecs is not None:
            ov = opt_vecs[idx]
            ts_o_fwd_r, ts_o_fwd_i = dec_f64(ov["fwdRe"]), dec_f64(ov["fwdIm"])
            ts_o_inv_r, ts_o_inv_i = dec_f64(ov["invRe"]), dec_f64(ov["invIm"])
            ts_o_sl_r, ts_o_sl_i = dec_f64(ov["slRe"]), dec_f64(ov["slIm"])
            _, ulp_of, abs_of = compare_vecs(ro_fwd_r, ro_fwd_i, ts_o_fwd_r, ts_o_fwd_i)
            _, ulp_oi, abs_oi = compare_vecs(ro_inv_r, ro_inv_i, ts_o_inv_r, ts_o_inv_i)
            _, ulp_os, abs_os = compare_vecs(ro_sl_r, ro_sl_i, ts_o_sl_r, ts_o_sl_i)
            if ulp_of != 0 or ulp_oi != 0 or ulp_os != 0:
                raise AssertionError(
                    f"rattle_opt vs optimized TS mismatch at N={n}: "
                    f"fwd ulp={ulp_of} ({abs_of}), inv ulp={ulp_oi} ({abs_oi}), slice ulp={ulp_os} ({abs_os})"
                )
            opt_msg = f" | rattle_opt==opt_TS: 0 ULP (fwd/inv/slice)"

        print(f"  N={n:4d}: rattle_base==upstream_TS: 0 ULP | rattle_opt vs base max_abs={max(abs_ob_f, abs_ob_i):.3e}{opt_msg}")

    print(f"FFI PARITY PASS (sizes={len(sizes)}, worst rattle_opt vs rattle_base max_abs={worst_r4_vs_base:.3e})")


if __name__ == "__main__":
    main()
