/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * @file src/diff-opt.mts
 * @description FTLC-inspired `--diff-opt` undefined-behavior / optimizer
 * divergence oracle comparing `-O0` vs `-O3` executions of lowered C11/C++20.
 * Zero dependencies, zero `node:*`, `erasableSyntaxOnly: true`.
 */

export interface RunObservation {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DiffOptReport {
  readonly ok: boolean;
  readonly diverged: boolean;
  readonly reasons: readonly string[];
}

export interface DiffOptCommands {
  readonly unoptCompile: readonly string[];
  readonly optCompile: readonly string[];
  readonly unoptBinary: string;
  readonly optBinary: string;
}

/**
 * Compares `-O0` and `-O3` executions. Any mismatch in exit code, stdout, or
 * stderr indicates likely undefined behavior or optimizer miscompilation.
 */
export function compareOptOutputs(unopt: RunObservation, opt: RunObservation): DiffOptReport {
  const reasons: string[] = [];
  if (unopt.exitCode !== opt.exitCode) {
    reasons.push(`exitCode diverged: -O0=${unopt.exitCode} vs -O3=${opt.exitCode}`);
  }
  if (unopt.stdout !== opt.stdout) {
    reasons.push(`stdout diverged: -O0=${unopt.stdout.length}B vs -O3=${opt.stdout.length}B`);
  }
  if (unopt.stderr !== opt.stderr) {
    reasons.push(`stderr diverged: -O0=${unopt.stderr.length}B vs -O3=${opt.stderr.length}B`);
  }
  const diverged = reasons.length > 0;
  return {
    ok: !diverged,
    diverged,
    reasons,
  };
}

/**
 * Produces deterministic `-O0` and `-O3` compiler command vectors for `b8g`
 * to run an automated `--diff-opt` check on generated C11/C++20 code.
 */
export function buildDiffOptCommands(
  compiler: string,
  sourcePath: string,
  outDir: string,
  opts: { std?: string; exeExt?: string; extraFlags?: readonly string[] } = {},
): DiffOptCommands {
  const std = opts.std ?? 'c11';
  const ext = opts.exeExt ?? '';
  const extra = opts.extraFlags ?? [];
  const base = outDir.replace(/[\\/]+$/, '');
  const unoptBinary = `${base}/diffopt-O0${ext}`;
  const optBinary = `${base}/diffopt-O3${ext}`;

  return {
    unoptBinary,
    optBinary,
    unoptCompile: [compiler, `-std=${std}`, '-O0', '-g', ...extra, '-o', unoptBinary, sourcePath],
    optCompile: [compiler, `-std=${std}`, '-O3', ...extra, '-o', optBinary, sourcePath],
  };
}
