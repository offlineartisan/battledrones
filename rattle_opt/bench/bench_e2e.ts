// End-to-end SyncSearch & ModemCore 60s duel benchmark (real shipped workload).
// Bundled cleanly with esbuild so Node (V8) and Bun (JSC) execute identical ES2022 code.
import { ModemCore } from "../../src/link/modem/core";
import { Room, type RoomEndpoint } from "../../src/link/sim/room";
import { SyncSearch } from "../../src/link/modem/sync";
import { allBandTables, bandKey } from "../../src/link/modem/tables";
import { timing } from "../../src/link/modem/params";
import { InputRing } from "../../src/link/modem/ring";

function engineName(): string {
  // @ts-ignore
  if (typeof Bun !== "undefined") return `Bun ${Bun.version} (JSC)`;
  return `Node ${process.version} (V8 ${process.versions.v8})`;
}

function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const med = n % 2 === 1 ? s[(n - 1) >> 1]! : 0.5 * (s[n / 2 - 1]! + s[n / 2]!);
  const q1 = s[Math.floor(n * 0.25)]!;
  const q3 = s[Math.floor(n * 0.75)]!;
  return { median: med, min: s[0]!, max: s[n - 1]!, iqr: q3 - q1 };
}

/** Benchmark SyncSearch.runJob() alone across realistic 48 kHz + 96 kHz audio streams. */
function benchSyncSearch(sr: number, rounds: number) {
  const t = timing(sr);
  const tables = allBandTables(sr);
  const search = new SyncSearch(t, tables);
  const host = search.corr.get(bandKey("high", "host"))!;
  const guest = search.corr.get(bandKey("high", "guest"))!;
  search.setBands([guest], host, 0);

  const ring = new InputRing();
  const block = new Float32Array(128);
  // Pre-fill ring with deterministic non-silent signal (M * 3 samples)
  let frame = 0;
  for (let i = 0; i < 64; i++) {
    for (let k = 0; k < 128; k++) {
      block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
    }
    ring.write(block, 0, 128);
    frame += 128;
  }

  const runBatch = (nBlocks: number) => {
    let jobs = 0;
    for (let b = 0; b < nBlocks; b++) {
      for (let k = 0; k < 128; k++) {
        block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
      }
      ring.write(block, 0, 128);
      frame += 128;
      while (search.runJob(ring)) jobs++;
    }
    return jobs;
  };

  // Warmup
  runBatch(400);

  const batchBlocks = 600; // 1.6s at 48kHz (~35 full sync overlap-save FFT cycles)
  const timesMs: number[] = [];
  let totalJobs = 0;
  for (let r = 0; r < rounds; r++) {
    const t0 = performance.now();
    totalJobs += runBatch(batchBlocks);
    timesMs.push(performance.now() - t0);
  }
  const st = stats(timesMs);
  console.log(
    `SyncSearch(${sr}Hz, ${batchBlocks} blocks) | median=${st.median.toFixed(2)} ms | iqr=${st.iqr.toFixed(2)} ms | min=${st.min.toFixed(2)} ms | max=${st.max.toFixed(2)} ms | jobs=${totalJobs}`
  );
}

/** Benchmark full 60s ModemCore duplex duel (same workload as tests/link-modem.test.ts:1364). */
function benchDuplexDuel(rounds: number) {
  const runOneDuel = (secs: number) => {
    const a = new ModemCore({ sampleRate: 48000, plan: "high", tx: "host", rx: "guest" });
    const b = new ModemCore({ sampleRate: 44100, plan: "high", tx: "guest", rx: "host" });
    a.setTxMode("fast");
    b.setTxMode("fast");
    a.setPayload(new Uint8Array([0x81, 1, 2, 3]), 32);
    b.setPayload(new Uint8Array([0x82, 4, 5, 6]), 32);
    const room = new Room(
      { seed: 101, distanceCm: 30, a: { ownDb: 40, jammerDb: -30, sampleRate: 48000, ppm: 0 }, b: { ownDb: 40, jammerDb: -30, sampleRate: 44100, ppm: -250 } },
      a,
      b
    );
    let aMs = 0;
    const blockMs: number[] = [];
    const timedA: RoomEndpoint = {
      process(i, o, f) {
        const t0 = performance.now();
        a.process(i, o, f);
        const dt = performance.now() - t0;
        aMs += dt;
        blockMs.push(dt);
      }
    };
    room.setEndpoint(0, timedA);
    room.run(2); // warm
    aMs = 0;
    blockMs.length = 0;
    const t0 = performance.now();
    room.run(secs);
    const wallMs = performance.now() - t0;
    blockMs.sort((x, y) => x - y);
    const p99 = blockMs[Math.floor(blockMs.length * 0.99)]!;
    const p95 = blockMs[Math.floor(blockMs.length * 0.95)]!;
    return { wallMs, aMs, p95, p99, rxOkA: a.stats().rxOk, rxOkB: b.stats().rxOk };
  };

  // Warmup
  runOneDuel(10);

  const wallTimes: number[] = [];
  const aTimes: number[] = [];
  const p99s: number[] = [];
  let lastRx = [0, 0];
  // 20 rounds of 15s duel (300s total simulated duel) + 1 full 60s duel matching unit test
  for (let r = 0; r < rounds; r++) {
    const res = runOneDuel(15);
    wallTimes.push(res.wallMs);
    aTimes.push(res.aMs);
    p99s.push(res.p99);
    lastRx = [res.rxOkA, res.rxOkB];
  }
  const wSt = stats(wallTimes);
  const aSt = stats(aTimes);
  const pSt = stats(p99s);
  const duel60 = runOneDuel(60);
  console.log(
    `Duplex15s(${rounds}r) | wall_med=${wSt.median.toFixed(1)} ms (iqr=${wSt.iqr.toFixed(1)}) | ModemA_med=${aSt.median.toFixed(1)} ms (iqr=${aSt.iqr.toFixed(1)}) | p99_med=${pSt.median.toFixed(4)} ms | rxOk=${lastRx[0]}/${lastRx[1]}`
  );
  console.log(
    `Duplex60s(1r)  | wall=${duel60.wallMs.toFixed(1)} ms (${(60000 / duel60.wallMs).toFixed(1)}x RT) | ModemA=${duel60.aMs.toFixed(1)} ms | p95=${duel60.p95.toFixed(4)} ms | p99=${duel60.p99.toFixed(4)} ms | rxOk=${duel60.rxOkA}/${duel60.rxOkB}`
  );
}

const label = process.argv[2] || "default";
const rounds = Number(process.argv[3] || "20");
console.log(`E2E_BENCH engine="${engineName()}" label="${label}" rounds=${rounds}`);
benchSyncSearch(48000, rounds);
benchSyncSearch(96000, rounds);
benchDuplexDuel(rounds);
