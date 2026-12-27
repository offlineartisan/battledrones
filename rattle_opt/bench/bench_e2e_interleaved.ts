// Interleaved end-to-end SyncSearch & ModemCore duel benchmark comparing
// unmodified upstream/main vs opt/modem-fft-radix4 in one pinned-core run.
import { ModemCore as BaseModem } from "../../src/link/modem/core";
import { Room as BaseRoom, type RoomEndpoint } from "../../src/link/sim/room";
import { SyncSearch as BaseSync } from "../../src/link/modem/sync";
import { allBandTables as baseBands, bandKey as baseKey } from "../../src/link/modem/tables";
import { timing as baseTiming } from "../../src/link/modem/params";
import { InputRing as BaseRing } from "../../src/link/modem/ring";

import { ModemCore as OptModem } from "../build/opt_tree/src/link/modem/core";
import { Room as OptRoom } from "../build/opt_tree/src/link/sim/room";
import { SyncSearch as OptSync } from "../build/opt_tree/src/link/modem/sync";
import { allBandTables as optBands, bandKey as optKey } from "../build/opt_tree/src/link/modem/tables";
import { timing as optTiming } from "../build/opt_tree/src/link/modem/params";
import { InputRing as OptRing } from "../build/opt_tree/src/link/modem/ring";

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

function benchSyncInterleaved(sr: number, rounds: number) {
  const mkBase = () => {
    const t = baseTiming(sr);
    const search = new BaseSync(t, baseBands(sr));
    search.setBands([search.corr.get(baseKey("high", "guest"))!], search.corr.get(baseKey("high", "host"))!, 0);
    const ring = new BaseRing();
    const block = new Float32Array(128);
    let frame = 0;
    for (let i = 0; i < 64; i++) {
      for (let k = 0; k < 128; k++) block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
      ring.write(block, 0, 128);
      frame += 128;
    }
    return (nBlocks: number) => {
      let jobs = 0;
      for (let b = 0; b < nBlocks; b++) {
        for (let k = 0; k < 128; k++) block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
        ring.write(block, 0, 128);
        frame += 128;
        while (search.runJob(ring)) jobs++;
      }
      return jobs;
    };
  };
  const mkOpt = () => {
    const t = optTiming(sr);
    const search = new OptSync(t, optBands(sr));
    search.setBands([search.corr.get(optKey("high", "guest"))!], search.corr.get(optKey("high", "host"))!, 0);
    const ring = new OptRing();
    const block = new Float32Array(128);
    let frame = 0;
    for (let i = 0; i < 64; i++) {
      for (let k = 0; k < 128; k++) block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
      ring.write(block, 0, 128);
      frame += 128;
    }
    return (nBlocks: number) => {
      let jobs = 0;
      for (let b = 0; b < nBlocks; b++) {
        for (let k = 0; k < 128; k++) block[k] = 0.05 * Math.sin(0.31 * (frame + k)) + 0.02 * Math.cos(1.7 * (frame + k));
        ring.write(block, 0, 128);
        frame += 128;
        while (search.runJob(ring)) jobs++;
      }
      return jobs;
    };
  };

  const runB = mkBase();
  const runO = mkOpt();
  runB(400);
  runO(400);

  const batchBlocks = 600;
  const tb: number[] = [];
  const to: number[] = [];
  let jb = 0, jo = 0;
  for (let r = 0; r < rounds; r++) {
    let t0 = performance.now();
    jb += runB(batchBlocks);
    tb.push(performance.now() - t0);
    t0 = performance.now();
    jo += runO(batchBlocks);
    to.push(performance.now() - t0);
  }
  const sb = stats(tb);
  const so = stats(to);
  console.log(
    `SyncSearch(${sr}Hz) | base=${sb.median.toFixed(2)} ms (iqr=${sb.iqr.toFixed(2)}, min=${sb.min.toFixed(2)}) | ` +
    `opt=${so.median.toFixed(2)} ms (iqr=${so.iqr.toFixed(2)}, min=${so.min.toFixed(2)}) | speedup=${(sb.median / so.median).toFixed(2)}x | jobs=${jb}/${jo}`
  );
}

function benchDuplexInterleaved(rounds: number) {
  const runBaseDuel = (secs: number) => {
    const a = new BaseModem({ sampleRate: 48000, plan: "high", tx: "host", rx: "guest" });
    const b = new BaseModem({ sampleRate: 44100, plan: "high", tx: "guest", rx: "host" });
    a.setTxMode("fast");
    b.setTxMode("fast");
    a.setPayload(new Uint8Array([0x81, 1, 2, 3]), 32);
    b.setPayload(new Uint8Array([0x82, 4, 5, 6]), 32);
    const room = new BaseRoom(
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
    room.run(2);
    aMs = 0;
    blockMs.length = 0;
    const t0 = performance.now();
    room.run(secs);
    const wallMs = performance.now() - t0;
    blockMs.sort((x, y) => x - y);
    return { wallMs, aMs, p99: blockMs[Math.floor(blockMs.length * 0.99)]!, rxOkA: a.stats().rxOk, rxOkB: b.stats().rxOk };
  };

  const runOptDuel = (secs: number) => {
    const a = new OptModem({ sampleRate: 48000, plan: "high", tx: "host", rx: "guest" });
    const b = new OptModem({ sampleRate: 44100, plan: "high", tx: "guest", rx: "host" });
    a.setTxMode("fast");
    b.setTxMode("fast");
    a.setPayload(new Uint8Array([0x81, 1, 2, 3]), 32);
    b.setPayload(new Uint8Array([0x82, 4, 5, 6]), 32);
    const room = new OptRoom(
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
    room.run(2);
    aMs = 0;
    blockMs.length = 0;
    const t0 = performance.now();
    room.run(secs);
    const wallMs = performance.now() - t0;
    blockMs.sort((x, y) => x - y);
    return { wallMs, aMs, p99: blockMs[Math.floor(blockMs.length * 0.99)]!, rxOkA: a.stats().rxOk, rxOkB: b.stats().rxOk };
  };

  runBaseDuel(5);
  runOptDuel(5);

  const wb: number[] = [], wo: number[] = [];
  const ab: number[] = [], ao: number[] = [];
  const pb: number[] = [], po: number[] = [];
  let rxB = [0, 0], rxO = [0, 0];
  for (let r = 0; r < rounds; r++) {
    const rb = runBaseDuel(15);
    wb.push(rb.wallMs); ab.push(rb.aMs); pb.push(rb.p99); rxB = [rb.rxOkA, rb.rxOkB];
    const ro = runOptDuel(15);
    wo.push(ro.wallMs); ao.push(ro.aMs); po.push(ro.p99); rxO = [ro.rxOkA, ro.rxOkB];
  }
  const swb = stats(wb), swo = stats(wo);
  const sab = stats(ab), sao = stats(ao);
  const spb = stats(pb), spo = stats(po);
  console.log(
    `Duplex15s(${rounds}r) Wall   | base=${swb.median.toFixed(1)} ms (iqr=${swb.iqr.toFixed(1)}) | opt=${swo.median.toFixed(1)} ms (iqr=${swo.iqr.toFixed(1)}) | speedup=${(swb.median / swo.median).toFixed(2)}x | rxOk=${rxB[0]}/${rxB[1]} vs ${rxO[0]}/${rxO[1]}`
  );
  console.log(
    `Duplex15s(${rounds}r) ModemA | base=${sab.median.toFixed(1)} ms (iqr=${sab.iqr.toFixed(1)}) | opt=${sao.median.toFixed(1)} ms (iqr=${sao.iqr.toFixed(1)}) | speedup=${(sab.median / sao.median).toFixed(2)}x | p99=${spb.median.toFixed(4)} -> ${spo.median.toFixed(4)} ms (${(spb.median / spo.median).toFixed(2)}x)`
  );

  // Also 3 interleaved 60s duels matching tests/link-modem.test.ts:1364
  const d60b: number[] = [], d60o: number[] = [], a60b: number[] = [], a60o: number[] = [], p60b: number[] = [], p60o: number[] = [];
  let rx60b = [0, 0], rx60o = [0, 0];
  for (let r = 0; r < 3; r++) {
    const rb = runBaseDuel(60);
    d60b.push(rb.wallMs); a60b.push(rb.aMs); p60b.push(rb.p99); rx60b = [rb.rxOkA, rb.rxOkB];
    const ro = runOptDuel(60);
    d60o.push(ro.wallMs); a60o.push(ro.aMs); p60o.push(ro.p99); rx60o = [ro.rxOkA, ro.rxOkB];
  }
  const mb = stats(d60b).median, mo = stats(d60o).median;
  const mab = stats(a60b).median, mao = stats(a60o).median;
  const mpb = stats(p60b).median, mpo = stats(p60o).median;
  console.log(
    `Duplex60s(3r)  Wall   | base=${mb.toFixed(1)} ms (${(60000 / mb).toFixed(1)}x RT) | opt=${mo.toFixed(1)} ms (${(60000 / mo).toFixed(1)}x RT) | speedup=${(mb / mo).toFixed(2)}x | rxOk=${rx60b[0]}/${rx60b[1]} vs ${rx60o[0]}/${rx60o[1]}`
  );
  console.log(
    `Duplex60s(3r)  ModemA | base=${mab.toFixed(1)} ms | opt=${mao.toFixed(1)} ms | speedup=${(mab / mao).toFixed(2)}x | p99=${mpb.toFixed(4)} -> ${mpo.toFixed(4)} ms (${(mpb / mpo).toFixed(2)}x)`
  );
}

const rounds = Number(process.argv[2] || "20");
console.log(`E2E_INTERLEAVED engine="${engineName()}" rounds=${rounds}`);
benchSyncInterleaved(48000, rounds);
benchSyncInterleaved(96000, rounds);
benchDuplexInterleaved(rounds);
