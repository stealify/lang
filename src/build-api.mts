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
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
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

export function resolveCasRoot(): string | null {
  const candidates = [
    process.env.AWESOME_OS_CAS,
    join(resolveForgeRoot(), 'awesome-os.oci'),
  ].filter((p): p is string => Boolean(p));
  for (const c of candidates) {
    if (existsSync(join(c, 'oci-layout'))) return c;
  }
  return null;
}

function currentTargetTag(): string {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'win-arm64' : 'win64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'macos-arm64' : 'macos-x64';
  return process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64';
}

export function registerTripletInCas(opts: {
  name: string;
  outPath: string;
  ext: string;
  triplet: string;
  bytes: number;
  lang: NativeLang;
}): string | null {
  if (process.env.B8G_SKIP_CAS_REGISTER === '1') return null;
  const casRoot = resolveCasRoot();
  if (!casRoot) return null;
  const target = currentTargetTag();
  const blobDir = join(casRoot, 'blobs', 'triplet', target);
  const idxDir = join(casRoot, 'index');
  mkdirSync(blobDir, { recursive: true });
  mkdirSync(idxDir, { recursive: true });

  const destName = `${opts.triplet}${opts.ext}`;
  const destPath = join(blobDir, destName);
  copyFileSync(opts.outPath, destPath);

  const buf = readFileSync(opts.outPath);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const sha512 = createHash('sha512').update(buf).digest('hex');

  const idxPath = join(idxDir, 'triplet-index.json');
  let idx: Record<string, unknown> = {};
  if (existsSync(idxPath)) {
    try {
      idx = JSON.parse(readFileSync(idxPath, 'utf8'));
    } catch {
      idx = {};
    }
  }
  const key = `${target}:${opts.triplet}`;
  idx[key] = {
    label: `stealify/${opts.name}@${target}`,
    target,
    file: basename(opts.outPath),
    triplet: opts.triplet,
    sha256,
    sha512,
    bytes: opts.bytes,
    casPath: `blobs/triplet/${target}/${destName}`,
    source: `stealify/lang:${opts.lang}:${opts.name}`,
  };
  writeFileSync(idxPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
  return destPath;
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

    args.push('-');
    if (spec.libs && spec.libs.length > 0) {
      args.push('-x', 'none', ...spec.libs);
    }
    args.push('-o', outPath);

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
    registerTripletInCas({
      name: spec.name,
      outPath,
      ext,
      triplet: trip.version,
      bytes,
      lang: spec.lang,
    });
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

export type StealifyMethodArg = 'str' | 'num';

export interface StealifyMethodDef {
  readonly arg: StealifyMethodArg;
  readonly body: string; // C++20/C11 body receiving `arg` (`const char *` or `uint64_t`)
}

export interface StealifyModuleSpec<M extends Record<string, StealifyMethodDef>> {
  readonly name: string;
  readonly ociRef?: string;
  readonly lang?: NativeLang;
  readonly arenaBytes: number;
  readonly preamble?: string;
  readonly onInit?: string; // body receiving (void *arena, uint64_t bytes)
  readonly onClose?: string;
  readonly methods: M;
  /** Optional native `main()` body: omit for pure library (.dll/.so), include for executable script (.exe + .dll). */
  readonly runMain?: string;
  readonly extraIncludeDirs?: readonly string[];
  readonly extraFlags?: readonly string[];
  readonly libs?: readonly string[];
  readonly outDir?: string;
}

export interface StealifyModuleHandle<M extends Record<string, StealifyMethodDef>> extends StealifyBuildHandle {
  readonly isExecutable: boolean;
  readonly ops: Readonly<Record<keyof M, { readonly op: number; readonly kind: StealifyMethodArg }>>;
}

/**
 * Single-source StealifyLang module definition:
 *   - Without `runMain` -> pure loadable 4-symbol `b8g-stealify-abi.h` library (`.dll` / `.so`)
 *   - With `runMain`    -> executable native script/app (`.exe` + `.dll` / `.so`)
 * Auto-assigns monotonic opcodes in both C++20 `switch (op)` and the JS `ops` binding table (zero drift).
 */
export function stealifyModule<M extends Record<string, StealifyMethodDef>>(
  spec: StealifyModuleSpec<M>,
): StealifyModuleHandle<M> {
  const lang: NativeLang = spec.lang ?? 'cpp20';
  const entries = Object.entries(spec.methods);
  const ops = {} as Record<string, { readonly op: number; readonly kind: StealifyMethodArg }>;
  entries.forEach(([methodName, def], idx) => {
    ops[methodName] = { op: idx + 1, kind: def.arg };
  });

  const emitSource = (): string => {
    const cases = entries
      .map(([methodName, def], idx) => {
        const op = idx + 1;
        const bind =
          def.arg === 'str'
            ? 'const char *arg = reinterpret_cast<const char *>(raw_arg);'
            : 'const uint64_t arg = raw_arg;';
        return `    case ${op}: /* ${methodName} */ { ${bind} ${def.body} }`;
      })
      .join('\n');

    const lines = [
      '/* SPDX-License-Identifier: BSD-3-Clause */',
      '#include "b8g-stealify-abi.h"',
      '#include <cstdint>',
      '#include <cstddef>',
      '#include <cstring>',
      '#include <cstdio>',
      '#include <string_view>',
      '',
      spec.preamble ?? '',
      '',
      `static const b8g_lo_info_t kStealifyModInfo = { B8G_STEALIFY_ABI_MAGIC, B8G_STEALIFY_ABI_VER, 1u, ${spec.arenaBytes}u, "${spec.name}", "${spec.ociRef ?? `oci://stealify/${spec.name}`}" };`,
      '',
      'extern "C" {',
      'B8G_STEALIFY_EXPORT const b8g_lo_info_t *b8g_mod_info(void) { return &kStealifyModInfo; }',
      'B8G_STEALIFY_EXPORT int32_t b8g_mod_init(void *arena, uint64_t bytes) {',
      `  if (!arena || bytes < ${spec.arenaBytes}u) return -1;`,
      `  ${spec.onInit ?? 'return 0;'}`,
      '}',
      'B8G_STEALIFY_EXPORT int64_t b8g_mod_step(uint32_t op, uint64_t raw_arg) {',
      '  switch (op) {',
      cases,
      '    default: return -99;',
      '  }',
      '}',
      `B8G_STEALIFY_EXPORT void b8g_mod_close(void) { ${spec.onClose ?? ''} }`,
      '} // extern "C"',
    ];

    if (spec.runMain !== undefined) {
      lines.push(
        '',
        '#ifndef B8G_SHARED',
        'int main() {',
        spec.runMain,
        '}',
        '#endif',
      );
    }
    lines.push('');
    return lines.join('\n');
  };

  const base = defineBuild({
    name: spec.name,
    lang,
    extraIncludeDirs: spec.extraIncludeDirs,
    extraFlags: spec.extraFlags,
    libs: spec.libs,
    outDir: spec.outDir,
    emitSource,
  });

  return {
    ...base,
    isExecutable: spec.runMain !== undefined,
    ops: ops as Readonly<Record<keyof M, { readonly op: number; readonly kind: StealifyMethodArg }>>,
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
