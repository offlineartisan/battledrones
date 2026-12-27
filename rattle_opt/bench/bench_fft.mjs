#!/usr/bin/env node
// Oracle, two-reference parity checker, and microbenchmark for src/link/modem/dsp.ts (FFT).
// Runs identically under Node.js (V8) and Bun (JavaScriptCore).
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Deterministic uint32 hash matching src/sim/rand.ts hash32 style. */
function detU32(a, b) {
  let x = (a * 374761393 + b * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return (x ^ (x >>> 16)) >>> 0;
}

/** Deterministic complex signal of length n with mixed sinusoids + broadband noise. */
export function makeSignal(n, seed = 1) {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = Math.sin(0.37 * i + 0.1 * seed) + (detU32(i, seed) / 4294967296 - 0.5);
    im[i] = Math.cos(1.31 * i - 0.2 * seed) + (detU32(i, seed + 17) / 4294967296 - 0.5);
  }
  return { re, im };
}

/**
 * Independent direct O(N^2) complex DFT computed without FFT code:
 *   X[k] = sum_{n=0}^{N-1} (xRe[n] + j*xIm[n]) * exp(sgn * j * 2*pi*k*n / N)
 */
export function directDft(xRe, xIm, inverse) {
  const N = xRe.length;
  const outRe = new Float64Array(N);
  const outIm = new Float64Array(N);
  const sgn = inverse ? 1 : -1;
  const twoPiOverN = (2 * Math.PI) / N;
  for (let k = 0; k < N; k++) {
    let sr = 0;
    let si = 0;
    for (let n = 0; n < N; n++) {
      const m = (k * n) % N;
      const ang = twoPiOverN * m;
      const c = Math.cos(ang);
      const s = sgn * Math.sin(ang);
      const xr = xRe[n];
      const xi = xIm[n];
      sr += xr * c - xi * s;
      si += xr * s + xi * c;
    }
    outRe[k] = sr;
    outIm[k] = si;
  }
  return { re: outRe, im: outIm };
}

function sha256Arrays(arrays) {
  const h = createHash("sha256");
  for (const arr of arrays) {
    h.update(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
  }
  return h.digest("hex");
}

function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const med = n % 2 === 1 ? s[(n - 1) >> 1] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
  const q1 = s[Math.floor(n * 0.25)];
  const q3 = s[Math.floor(n * 0.75)];
  return { median: med, min: s[0], max: s[n - 1], iqr: q3 - q1 };
}

function engineName() {
  if (typeof Bun !== "undefined") return `Bun ${Bun.version} (JSC)`;
  return `Node ${process.version} (V8 ${process.versions.v8})`;
}

async function loadFFT(dspPath) {
  const url = pathToFileURL(resolve(dspPath)).href;
  const mod = await import(url);
  return mod.FFT;
}

const SIZES = [2, 4, 8, 16, 32, 64, 256, 1024, 2048, 4096];

async function runOracle(dspPath) {
  const FFT = await loadFFT(dspPath);
  const digestParts = [];
  console.log(`Engine: ${engineName()}`);
  console.log(`DSP:    ${resolve(dspPath)}`);
  console.log("size | dir | max_abs_vs_dft | max_rel_vs_dft | sha256_prefix");
  for (const n of SIZES) {
    const fft = new FFT(n);
    const sig = makeSignal(n, n);
    for (const inv of [false, true]) {
      const re = Float64Array.from(sig.re);
      const im = Float64Array.from(sig.im);
      fft.run(re, im, inv);
      digestParts.push(re, im);
      const ref = directDft(sig.re, sig.im, inv);
      let maxAbs = 0;
      let maxNorm = 0;
      for (let i = 0; i < n; i++) {
        const er = Math.abs(re[i] - ref.re[i]);
        const ei = Math.abs(im[i] - ref.im[i]);
        const e = Math.hypot(er, ei);
        if (e > maxAbs) maxAbs = e;
        const mag = Math.hypot(ref.re[i], ref.im[i]);
        if (mag > maxNorm) maxNorm = mag;
      }
      const maxRel = maxNorm > 0 ? maxAbs / maxNorm : 0;
      const h = sha256Arrays([re, im]).slice(0, 16);
      console.log(`${String(n).padStart(4)} | ${inv ? "inv" : "fwd"} | ${maxAbs.toExponential(3).padStart(14)} | ${maxRel.toExponential(3).padStart(14)} | ${h}`);
    }
  }
  console.log(`COMBINED_ORACLE_SHA256=${sha256Arrays(digestParts)}`);
}

async function runCompare(basePath, optPath) {
  const BaseFFT = await loadFFT(basePath);
  const OptFFT = await loadFFT(optPath);
  console.log(`Engine: ${engineName()}`);
  console.log(`Base:   ${resolve(basePath)}`);
  console.log(`Opt:    ${resolve(optPath)}`);
  console.log("size | dir | diff_elems | max_abs_compat | max_rel_compat | base_max_abs_dft | opt_max_abs_dft | closer | farther");
  let worstGlobal = null;
  for (const n of SIZES) {
    const bf = new BaseFFT(n);
    const of = new OptFFT(n);
    const sig = makeSignal(n, n);
    for (const inv of [false, true]) {
      const bRe = Float64Array.from(sig.re);
      const bIm = Float64Array.from(sig.im);
      const oRe = Float64Array.from(sig.re);
      const oIm = Float64Array.from(sig.im);
      bf.run(bRe, bIm, inv);
      of.run(oRe, oIm, inv);
      const ref = directDft(sig.re, sig.im, inv);

      let diffElems = 0;
      let maxAbsCompat = 0;
      let maxNorm = 0;
      let baseMaxDft = 0;
      let optMaxDft = 0;
      let closer = 0;
      let farther = 0;
      for (let i = 0; i < n; i++) {
        if (bRe[i] !== oRe[i] || bIm[i] !== oIm[i]) diffElems++;
        const dc = Math.hypot(oRe[i] - bRe[i], oIm[i] - bIm[i]);
        if (dc > maxAbsCompat) maxAbsCompat = dc;
        const mag = Math.hypot(ref.re[i], ref.im[i]);
        if (mag > maxNorm) maxNorm = mag;

        const eb = Math.hypot(bRe[i] - ref.re[i], bIm[i] - ref.im[i]);
        const eo = Math.hypot(oRe[i] - ref.re[i], oIm[i] - ref.im[i]);
        if (eb > baseMaxDft) baseMaxDft = eb;
        if (eo > optMaxDft) optMaxDft = eo;
        if (eo < eb) closer++;
        else if (eo > eb) farther++;

        if (!worstGlobal || dc > worstGlobal.dc) {
          worstGlobal = {
            n, inv, i, dc,
            inRe: sig.re[i], inIm: sig.im[i],
            baseRe: bRe[i], baseIm: bIm[i],
            optRe: oRe[i], optIm: oIm[i],
            refRe: ref.re[i], refIm: ref.im[i],
            eb, eo
          };
        }
      }
      const maxRelCompat = maxNorm > 0 ? maxAbsCompat / maxNorm : 0;
      console.log(
        `${String(n).padStart(4)} | ${inv ? "inv" : "fwd"} | ${String(diffElems).padStart(10)} | ` +
        `${maxAbsCompat.toExponential(3).padStart(14)} | ${maxRelCompat.toExponential(3).padStart(14)} | ` +
        `${baseMaxDft.toExponential(3).padStart(16)} | ${optMaxDft.toExponential(3).padStart(15)} | ` +
        `${String(closer).padStart(6)} | ${String(farther).padStart(7)}`
      );

      // Verify sliced partitions on opt match opt full run()
      const P = of.passes;
      for (let cut = 0; cut <= P; cut++) {
        const sRe = Float64Array.from(sig.re);
        const sIm = Float64Array.from(sig.im);
        of.runPasses(sRe, sIm, inv, 0, cut);
        of.runPasses(sRe, sIm, inv, cut, P);
        let maxSliceDiff = 0;
        for (let i = 0; i < n; i++) {
          const d = Math.hypot(sRe[i] - oRe[i], sIm[i] - oIm[i]);
          if (d > maxSliceDiff) maxSliceDiff = d;
        }
        if (maxSliceDiff > 1e-11) {
          throw new Error(`Slice mismatch n=${n} inv=${inv} cut=${cut}: ${maxSliceDiff}`);
        }
      }
    }
  }
  console.log("WORST_COMPAT_CASE=" + JSON.stringify(worstGlobal));
}

async function runBench(dspPath, label, rounds = 25) {
  const FFT = await loadFFT(dspPath);
  const cases = [
    { name: "FFT(1024) fwd run", n: 1024, inv: false, parts: 1, inner: 400 },
    { name: "FFT(1024) inv run", n: 1024, inv: true, parts: 1, inner: 400 },
    { name: "FFT(2048) fwd run", n: 2048, inv: false, parts: 1, inner: 200 },
    { name: "FFT(2048) inv run", n: 2048, inv: true, parts: 1, inner: 200 },
    { name: "FFT(4096) fwd run", n: 4096, inv: false, parts: 1, inner: 100 },
    { name: "FFT(4096) fwd 2-part", n: 4096, inv: false, parts: 2, inner: 100 },
    { name: "FFT(4096) inv 2-part", n: 4096, inv: true, parts: 2, inner: 100 },
    { name: "FFT(8192) fwd 4-part", n: 8192, inv: false, parts: 4, inner: 50 },
  ];
  console.log(`BENCH_HEADER engine="${engineName()}" label="${label}" rounds=${rounds}`);
  console.log("case | median_us | iqr_us | min_us | max_us | checksum");
  for (const c of cases) {
    const fft = new FFT(c.n);
    const sig = makeSignal(c.n, 42);
    const re = new Float64Array(c.n);
    const im = new Float64Array(c.n);
    const P = fft.passes;
    const slices = [];
    for (let p = 0; p < c.parts; p++) {
      slices.push([Math.round((p * P) / c.parts), Math.round(((p + 1) * P) / c.parts)]);
    }
    const runOnce = () => {
      re.set(sig.re);
      im.set(sig.im);
      if (c.parts === 1) {
        fft.run(re, im, c.inv);
      } else {
        for (let p = 0; p < slices.length; p++) {
          fft.runPasses(re, im, c.inv, slices[p][0], slices[p][1]);
        }
      }
      return re[0] + im[c.n >> 1];
    };
    // Warmup on hot L1/L2-resident buffer pair (matches SyncSearch's reused zRe/zIm & yRe/yIm).
    let sink = 0;
    for (let w = 0; w < c.inner * 5; w++) sink += runOnce();

    const timesUs = [];
    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      if (c.parts === 1) {
        for (let k = 0; k < c.inner; k++) {
          re.set(sig.re);
          im.set(sig.im);
          fft.run(re, im, c.inv);
        }
      } else {
        for (let k = 0; k < c.inner; k++) {
          re.set(sig.re);
          im.set(sig.im);
          for (let p = 0; p < slices.length; p++) {
            fft.runPasses(re, im, c.inv, slices[p][0], slices[p][1]);
          }
        }
      }
      const dtMs = performance.now() - t0;
      timesUs.push((dtMs * 1000) / c.inner);
      sink += re[0] + im[c.n >> 1];
    }
    const st = stats(timesUs);
    console.log(
      `${c.name.padEnd(22)} | ${st.median.toFixed(2).padStart(9)} | ${st.iqr.toFixed(2).padStart(6)} | ` +
      `${st.min.toFixed(2).padStart(6)} | ${st.max.toFixed(2).padStart(6)} | ${sink.toFixed(2)}`
    );
  }
}

async function runInterleaved(basePath, optPath, rounds = 25) {
  const BaseFFT = await loadFFT(basePath);
  const OptFFT = await loadFFT(optPath);
  const cases = [
    { name: "FFT(1024) fwd run", n: 1024, inv: false, parts: 1, inner: 400 },
    { name: "FFT(1024) inv run", n: 1024, inv: true, parts: 1, inner: 400 },
    { name: "FFT(2048) fwd run", n: 2048, inv: false, parts: 1, inner: 200 },
    { name: "FFT(2048) inv run", n: 2048, inv: true, parts: 1, inner: 200 },
    { name: "FFT(4096) fwd run", n: 4096, inv: false, parts: 1, inner: 100 },
    { name: "FFT(4096) fwd 2-part", n: 4096, inv: false, parts: 2, inner: 100 },
    { name: "FFT(4096) inv 2-part", n: 4096, inv: true, parts: 2, inner: 100 },
    { name: "FFT(8192) fwd 4-part", n: 8192, inv: false, parts: 4, inner: 50 },
  ];
  console.log(`INTERLEAVED_BENCH engine="${engineName()}" rounds=${rounds}`);
  console.log("case | base_med_us | base_iqr | base_min | base_max | opt_med_us | opt_iqr | opt_min | opt_max | speedup");
  for (const c of cases) {
    const bf = new BaseFFT(c.n);
    const of = new OptFFT(c.n);
    const sig = makeSignal(c.n, 42);
    const reB = new Float64Array(c.n);
    const imB = new Float64Array(c.n);
    const reO = new Float64Array(c.n);
    const imO = new Float64Array(c.n);
    const P = bf.passes;
    const slices = [];
    for (let p = 0; p < c.parts; p++) {
      slices.push([Math.round((p * P) / c.parts), Math.round(((p + 1) * P) / c.parts)]);
    }
    // Keep BaseFFT and OptFFT call sites monomorphic so neither V8 nor JSC deopts on polymorphic dispatch.
    const execBase = (inner) => {
      if (c.parts === 1) {
        for (let k = 0; k < inner; k++) {
          reB.set(sig.re);
          imB.set(sig.im);
          bf.run(reB, imB, c.inv);
        }
      } else {
        for (let k = 0; k < inner; k++) {
          reB.set(sig.re);
          imB.set(sig.im);
          for (let p = 0; p < slices.length; p++) {
            bf.runPasses(reB, imB, c.inv, slices[p][0], slices[p][1]);
          }
        }
      }
      return reB[0] + imB[c.n >> 1];
    };
    const execOpt = (inner) => {
      if (c.parts === 1) {
        for (let k = 0; k < inner; k++) {
          reO.set(sig.re);
          imO.set(sig.im);
          of.run(reO, imO, c.inv);
        }
      } else {
        for (let k = 0; k < inner; k++) {
          reO.set(sig.re);
          imO.set(sig.im);
          for (let p = 0; p < slices.length; p++) {
            of.runPasses(reO, imO, c.inv, slices[p][0], slices[p][1]);
          }
        }
      }
      return reO[0] + imO[c.n >> 1];
    };
    let sink = 0;
    for (let w = 0; w < 8; w++) {
      sink += execBase(c.inner);
      sink += execOpt(c.inner);
    }
    const baseTimes = [];
    const optTimes = [];
    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      sink += execBase(c.inner);
      baseTimes.push(((performance.now() - t0) * 1000) / c.inner);
      const t1 = performance.now();
      sink += execOpt(c.inner);
      optTimes.push(((performance.now() - t1) * 1000) / c.inner);
    }
    const sb = stats(baseTimes);
    const so = stats(optTimes);
    const sp = sb.median / so.median;
    console.log(
      `${c.name.padEnd(22)} | ${sb.median.toFixed(2).padStart(11)} | ${sb.iqr.toFixed(2).padStart(8)} | ${sb.min.toFixed(2).padStart(8)} | ${sb.max.toFixed(2).padStart(8)} | ` +
      `${so.median.toFixed(2).padStart(10)} | ${so.iqr.toFixed(2).padStart(7)} | ${so.min.toFixed(2).padStart(7)} | ${so.max.toFixed(2).padStart(7)} | ${sp.toFixed(2)}x`
    );
    if (!Number.isFinite(sink)) throw new Error("non-finite sink");
  }
}

const args = process.argv.slice(2);
const mode = args[0] || "--oracle";
if (mode === "--oracle") {
  await runOracle(args[1] || "src/link/modem/dsp.ts");
} else if (mode === "--compare") {
  await runCompare(args[1], args[2]);
} else if (mode === "--bench") {
  await runBench(args[1] || "src/link/modem/dsp.ts", args[2] || "default", Number(args[3] || "25"));
} else if (mode === "--interleaved") {
  await runInterleaved(args[1], args[2], Number(args[3] || "25"));
} else {
  console.error("Usage: bench_fft.mjs --oracle [dsp.ts] | --compare <base> <opt> | --bench <dsp.ts> [label] [rounds] | --interleaved <base> <opt> [rounds]");
  process.exit(2);
}
