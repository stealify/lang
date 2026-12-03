/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * src/build-api.mts — Canonical StealifyLang Native Module Build & `runMain` API.
 *
 * Drives native single-TU C++20 (`-std=c++20 -fno-exceptions -fno-rtti`) and
 * bare-metal C11 (`-std=c11`) modules linked against `stealify/stealify/abi/b8g-lo-abi.h`:
 *   - `buildShared()`: compiles `-DB8G_SHARED -shared` into a loadable `.dll` / `.so`
 *     exporting the 4 `b8g-lo-abi.h` symbols (`b8g_mod_info`, `b8g_mod_init`,
 *     `b8g_mod_step`, `b8g_mod_close`) for `lo` / `inmem-linker`.
 *   - `buildExe()`: compiles standalone native executable (`#ifndef B8G_SHARED`).
 *   - `runMain(def)`: standard StealifyLang CLI (`--emit-src`, `--build-shared`,
 *     `--build-exe`, `--selftest` which compiles and executes the real native binary).
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBlastTriplet, toSemverTriplet } from './blast-triplet.mts';

export type NativeLang = 'cpp20' | 'c11';

export interface StealifyBuildSpec {
  readonly name: string;
  readonly lang: NativeLang;
  readonly emitSource: () => string;
  readonly extraFlags?: readonly string[];
  readonly extraIncludeDirs?: readonly string[];
  readonly libs?: readonly string[];
  readonly outDir?: string;
}

export interface NativeBuildArtifact {
  readonly kind: 'shared' | 'exe';
  readonly outPath: string;
  readonly bytes: number;
  readonly elapsedMs: number;
  readonly triplet: string;
  readonly semver: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));

export function resolveForgeRoot(): string {
  if (process.env.AWESOME_OS_FORGE_ROOT && existsSync(process.env.AWESOME_OS_FORGE_ROOT)) {
    return process.env.AWESOME_OS_FORGE_ROOT;
  }
  return resolve(HERE, '..', '..', '..', '..', '..');
}

export function resolveB8gCc(): string {
  if (process.env.B8G_CC && existsSync(process.env.B8G_CC)) return process.env.B8G_CC;
  const binName = process.platform === 'win32' ? 'b8g-cc.exe' : 'b8g-cc';
  const forge = resolveForgeRoot();
  const candidates = [
    join(forge, 'awesome-os-repositorys', 'compiler', 'out', 'oci', 'bin', binName),
    resolve(HERE, '..', '..', '..', 'awesome-os', 'repositorys', 'compiler', 'out', 'oci', 'bin', binName),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return binName;
}

export function resolveB8gAbiIncludeDir(): string {
  const candidates = [
    resolve(HERE, '..', '..', 'stealify', 'abi'),
    join(resolveForgeRoot(), 'awesome-os.worktrees', 'github.com', 'stealify', 'stealify', 'abi'),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, 'b8g-lo-abi.h'))) return c;
  }
  throw new Error('Unable to locate stealify/stealify/abi/b8g-lo-abi.h');
}

export interface StealifyBuildHandle {
  readonly spec: StealifyBuildSpec;
  emitSource(): string;
  triplet(): { version: string; semver: string };
  buildShared(outDir?: string): NativeBuildArtifact;
  buildExe(outDir?: string): NativeBuildArtifact;
  runNativeSelftest(outDir?: string): { artifact: NativeBuildArtifact; stdout: string };
}

export function defineBuild(spec: StealifyBuildSpec): StealifyBuildHandle {
  const compile = (kind: 'shared' | 'exe', outDirOverride?: string): NativeBuildArtifact => {
    const start = performance.now();
    const cc = resolveB8gCc();
    const abiDir = resolveB8gAbiIncludeDir();
    const source = spec.emitSource();
    const trip = computeBlastTriplet(source);
    const semver = toSemverTriplet(trip, 1);

    const outDir = resolve(outDirOverride ?? spec.outDir ?? join(process.cwd(), 'out'));
    mkdirSync(outDir, { recursive: true });
    const ext =
      kind === 'shared'
        ? process.platform === 'win32'
          ? '.dll'
          : process.platform === 'darwin'
            ? '.dylib'
            : '.so'
        : process.platform === 'win32'
          ? '.exe'
          : '';
    const outPath = join(outDir, `${spec.name}${ext}`);

    const langArgs =
      spec.lang === 'cpp20'
        ? ['-x', 'c++', '-std=c++20', '-fno-exceptions', '-fno-rtti']
        : ['-x', 'c', '-std=c11'];

    const args: string[] = [
      ...langArgs,
      '-O2',
      '-Wall',
      '-Wextra',
      '-Werror',
      `-I${abiDir}`,
      ...(spec.extraIncludeDirs ?? []).map((d) => `-I${resolve(d)}`),
      ...(spec.extraFlags ?? []),
    ];

    if (kind === 'shared') {
      args.push('-DB8G_SHARED', '-shared');
      if (process.platform !== 'win32') args.push('-fPIC');
    }

    args.push('-', '-o', outPath, ...(spec.libs ?? []));

    const res = spawnSync(cc, args, {
      input: source,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (res.status !== 0) {
      throw new Error(
        `[stealify/lang] b8g-cc (${spec.lang}, ${kind}) failed for ${spec.name}:\n${res.stderr || res.stdout || res.error?.message}`,
      );
    }

    const bytes = statSync(outPath).size;
    return {
      kind,
      outPath,
      bytes,
      elapsedMs: Math.round(performance.now() - start),
      triplet: trip.version,
      semver,
    };
  };

  return {
    spec,
    emitSource: () => spec.emitSource(),
    triplet: () => {
      const t = computeBlastTriplet(spec.emitSource());
      return { version: t.version, semver: toSemverTriplet(t, 1) };
    },
    buildShared: (outDir?: string) => compile('shared', outDir),
    buildExe: (outDir?: string) => compile('exe', outDir),
    runNativeSelftest: (outDir?: string) => {
      const artifact = compile('exe', outDir);
      const run = spawnSync(artifact.outPath, [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (run.status !== 0) {
        throw new Error(
          `[stealify/lang] Native selftest failed for ${spec.name} (exit=${run.status}):\n${run.stderr || run.stdout}`,
        );
      }
      return { artifact, stdout: run.stdout.trim() };
    },
  };
}

export function runMain(handle: StealifyBuildHandle, argv: readonly string[] = process.argv.slice(2)): void {
  const outArg = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);

  if (argv.includes('--emit-src') || argv.includes('--emit-c')) {
    process.stdout.write(handle.emitSource());
    return;
  }

  if (argv.includes('--build-shared')) {
    const a = handle.buildShared(outArg);
    console.log(
      `[stealify/lang] SHARED ${handle.spec.name} (${handle.spec.lang}) -> ${a.outPath} (${(a.bytes / 1024).toFixed(1)} KB, ${a.elapsedMs}ms, ${a.semver})`,
    );
    return;
  }

  if (argv.includes('--build-exe')) {
    const a = handle.buildExe(outArg);
    console.log(
      `[stealify/lang] EXE ${handle.spec.name} (${handle.spec.lang}) -> ${a.outPath} (${(a.bytes / 1024).toFixed(1)} KB, ${a.elapsedMs}ms, ${a.semver})`,
    );
    return;
  }

  if (argv.includes('--selftest')) {
    const shared = handle.buildShared(outArg);
    const { artifact, stdout } = handle.runNativeSelftest(outArg);
    if (stdout) console.log(stdout);
    console.log(
      `[stealify/lang] PASS ${handle.spec.name} (${handle.spec.lang}): shared=${(shared.bytes / 1024).toFixed(1)} KB, exe=${(artifact.bytes / 1024).toFixed(1)} KB, semver=${artifact.semver}`,
    );
    return;
  }

  console.log(
    `Usage: stealify <module.mts> [--emit-src | --build-shared | --build-exe | --selftest] [--out=<dir>]`,
  );
}
