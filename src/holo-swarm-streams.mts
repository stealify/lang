/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * interface/stealify-lang/holo-swarm-streams.mts
 *
 * Zero-Node Holo Distributed Swarm-of-Swarms over 7-Tuple Web Streams
 * (`ReadableStream` -> `TransformStream` -> `.tee()` -> `WritableStream`)
 * with Mathematical `wedge (^)` Disjoint Ownership Proofs.
 *
 * Built directly on `interface/stealify-lang/stdlib.mts` (0 `node:*` imports).
 *
 * Usage:
 *   node interface/stealify-lang/holo-swarm-streams.mts --selftest
 */
import { stream, task } from './stdlib.mts';

/** Canonical 7-Tuple Swarm Stream Frame: [seq, cellId, wave, op, target, digest, status] */
export type SwarmTuple7 = readonly [
  seq: number,
  cellId: string,
  wave: number,
  op: 'ADMIT' | 'RUN' | 'VERIFY' | 'DONE' | 'DENY',
  target: string,
  digest: string,
  status: 'ok' | 'conflict' | 'err',
];

export interface SwarmCell {
  readonly id: string;
  readonly owns: readonly string[]; /* disjoint path prefixes */
  readonly task: string;
  readonly timeoutMs?: number;
}

export interface WedgeProof {
  readonly disjoint: boolean;
  readonly conflicts: readonly string[];
}

function normPrefix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function pathsOverlap(a: string, b: string): boolean {
  const na = normPrefix(a);
  const nb = normPrefix(b);
  return na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
}

/** Mathematical `wedge (^)` disjoint file-ownership proof across all parallel cells. */
export function verifyWedgeDisjoint(cells: readonly SwarmCell[]): WedgeProof {
  const conflicts: string[] = [];
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      for (const pa of cells[i].owns) {
        for (const pb of cells[j].owns) {
          if (pathsOverlap(pa, pb)) {
            conflicts.push(`${cells[i].id}(${pa}) ^ ${cells[j].id}(${pb})`);
          }
        }
      }
    }
  }
  return { disjoint: conflicts.length === 0, conflicts };
}

export interface SwarmWaveResult {
  readonly wave: number;
  readonly proof: WedgeProof;
  readonly completed: number;
  readonly telemetryNdjson: string;
  readonly elapsedMs: number;
}

/**
 * Execute a parallel swarm wave over a 7-Tuple Web Stream (`Readable -> Transform -> .tee()`):
 *   - Branch A: collects structured completion tuples
 *   - Branch B: encodes live NDJSON telemetry for Remote HIL Display / `b8g-web-slab`
 */
export async function runSwarmWave(
  wave: number,
  cells: readonly SwarmCell[],
  worker: (cell: SwarmCell, signal: AbortSignal) => Promise<string> | string,
): Promise<SwarmWaveResult> {
  const t0 = performance.now();
  const proof = verifyWedgeDisjoint(cells);
  if (!proof.disjoint) {
    const denyTuple: SwarmTuple7 = [1, 'coordinator', wave, 'DENY', proof.conflicts[0], 'wedge-fail', 'conflict'];
    return {
      wave,
      proof,
      completed: 0,
      telemetryNdjson: `${JSON.stringify(denyTuple)}\n`,
      elapsedMs: performance.now() - t0,
    };
  }

  let seq = 0;
  const source = stream.from(cells).pipeThrough(
    stream.map<SwarmCell, SwarmTuple7>(async (cell) => {
      const digest = await task.withTimeout(cell.timeoutMs ?? 5000, async (sig) => {
        return await worker(cell, sig);
      });
      return [++seq, cell.id, wave, 'DONE', cell.owns[0] ?? cell.id, digest, 'ok'] as const;
    }),
  );

  /* Dual-branch `.tee()`: Branch A (results) + Branch B (NDJSON Remote HIL stream) */
  const [branchA, branchB] = source.tee();
  const [tuples, ndjsonChunks] = await Promise.all([
    stream.collect(branchA),
    stream.collect(branchB.pipeThrough(stream.ndjsonEncode())),
  ]);

  return {
    wave,
    proof,
    completed: tuples.length,
    telemetryNdjson: ndjsonChunks.join(''),
    elapsedMs: performance.now() - t0,
  };
}

const IS_MAIN = typeof process !== 'undefined' &&
  (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/holo-swarm-streams.mts');

if (IS_MAIN && process.argv.includes('--selftest')) {
  /* 1. Verify disjoint next-sprint cells pass wedge (^) */
  const sprintCells: SwarmCell[] = [
    { id: 'cell-alpine-isolate', owns: ['interface/kernel/whp-linux.c'], task: 'Boot alpine:latest via virtio-mmio' },
    { id: 'cell-win32-shell',    owns: ['interface/display/sectium-display'], task: 'Wire lo-init + lo-coreutils into Win32 shell' },
    { id: 'cell-media-fx',       owns: ['interface/media/b8g-media-fx'], task: 'Low-wattage Vulkan RVM matting' },
    { id: 'cell-lo-build',       owns: ['compiler/lo-build'], task: '5-OS matrix release' },
  ];

  const okWave = await runSwarmWave(1, sprintCells, (cell) => `ok:${cell.id}`);

  /* 2. Verify overlapping cells are DENIED by wedge (^) */
  const overlapCells: SwarmCell[] = [
    { id: 'worker-a', owns: ['interface/kernel'], task: 'edit kernel dir' },
    { id: 'worker-b', owns: ['interface/kernel/whp-linux.c'], task: 'edit whp-linux.c' },
  ];
  const badWave = await runSwarmWave(2, overlapCells, () => 'never');

  if (!okWave.proof.disjoint || okWave.completed !== 4 || badWave.proof.disjoint || badWave.completed !== 0) {
    throw new Error('holo-swarm-streams selftest failed');
  }
  console.log(
    `[holo-swarm] PASS: 7-Tuple WebStream .tee() executed 4 disjoint cells in ${okWave.elapsedMs.toFixed(2)}ms ` +
    `& wedge(^) blocked overlap (${badWave.proof.conflicts[0]}) | 0 node:*`,
  );
}
