/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * interface/stealify-lang/c-template.mts
 *
 * StealifyLang Generic C11 Templates & Pure-JS-to-C11 Intrinsic Lowerer.
 *
 * Replaces C++ `template<typename T>` with pure JS/TS compile-time metaprogramming:
 *   - `C`: freestanding C11 scalar/pointer/struct types + dual-execution intrinsics
 *     (`C.cast`, `C.load`, `C.store`, `C.sizeof`, `C.gate`, `C.min`, `C.max`, `C.abs`).
 *   - `cTemplate(factory)`: memoized generic C11 monomorphizer (`clamp(C.u32)`, `clamp(C.f64)`).
 *   - `cFromJs(name, params, ret, fn)`: lowers a pure JS function using StealifyLang
 *     intrinsics directly into strict `-std=c11 -O2 -Werror` while keeping `fn` as a
 *     zero-divergence JS oracle (`unit.js(...)`).
 *   - `cModule(opts)`: bundles structs + monomorphized functions into a complete
 *     4-symbol `b8g-lo-abi.h` module ready for zero-disk stdin compilation via `cc-pipe.mts`.
 *
 * Every emitted C11 unit carries its deterministic 3-gate `BlastTriplet`
 * (`<abi12>.<ast12>.<src12>`) for automatic CAS deduplication.
 *
 * Usage:
 *   node interface/stealify-lang/c-template.mts --selftest
 */
import { computeBlastTriplet, type BlastTriplet } from './blast-triplet.mts';

/* ============================================================================
 * 1. C11 Type Descriptors & Dual-Execution Intrinsics (`C`)
 * ============================================================================ */

export interface CType {
  readonly id: string;
  readonly cType: string;
  readonly bytes: number;
  readonly isFloat?: boolean;
  readonly isUnsigned?: boolean;
  readonly isPtr?: boolean;
  readonly isStruct?: boolean;
  readonly cDecl?: string;
}

export interface CStructType extends CType {
  readonly isStruct: true;
  readonly fields: Readonly<Record<string, CType>>;
  readonly cDecl: string;
}

function makeScalar(
  id: string,
  cType: string,
  bytes: number,
  opts: { isFloat?: boolean; isUnsigned?: boolean } = {},
): CType {
  return Object.freeze({ id, cType, bytes, ...opts });
}

const SCALARS = {
  void:  makeScalar('void',  'void',     0),
  bool:  makeScalar('bool',  'uint8_t',  1, { isUnsigned: true }),
  i8:    makeScalar('i8',    'int8_t',   1),
  u8:    makeScalar('u8',    'uint8_t',  1, { isUnsigned: true }),
  i16:   makeScalar('i16',   'int16_t',  2),
  u16:   makeScalar('u16',   'uint16_t', 2, { isUnsigned: true }),
  i32:   makeScalar('i32',   'int32_t',  4),
  u32:   makeScalar('u32',   'uint32_t', 4, { isUnsigned: true }),
  i64:   makeScalar('i64',   'int64_t',  8),
  u64:   makeScalar('u64',   'uint64_t', 8, { isUnsigned: true }),
  f32:   makeScalar('f32',   'float',    4, { isFloat: true }),
  f64:   makeScalar('f64',   'double',   8, { isFloat: true }),
  usize: makeScalar('usize', 'size_t',   8, { isUnsigned: true }),
} as const;

export const C = Object.freeze({
  ...SCALARS,

  /** Mutable pointer type `T *` */
  ptr(inner: CType): CType {
    return Object.freeze({
      id: `ptr_${inner.id}`,
      cType: `${inner.cType} *`,
      bytes: 8,
      isPtr: true,
    });
  },

  /** Const pointer type `const T *` */
  cptr(inner: CType): CType {
    return Object.freeze({
      id: `cptr_${inner.id}`,
      cType: `const ${inner.cType} *`,
      bytes: 8,
      isPtr: true,
    });
  },

  /** Freestanding C11 struct descriptor (emits `typedef struct { ... } <name>;`) */
  struct(name: string, fields: Record<string, CType>): CStructType {
    const entries = Object.entries(fields);
    const body = entries.map(([k, t]) => `  ${t.cType} ${k};`).join('\n');
    const bytes = entries.reduce((acc, [, t]) => acc + Math.max(t.bytes, 1), 0);
    return Object.freeze({
      id: name,
      cType: name,
      bytes,
      isStruct: true as const,
      fields: Object.freeze({ ...fields }),
      cDecl: `typedef struct {\n${body}\n} ${name};`,
    });
  },

  /* --- Dual-Execution Intrinsics (executable in JS + lowered 1:1 to C11) --- */

  cast(target: CType, val: number): number {
    if (target.id === 'i32') return val | 0;
    if (target.id === 'u32') return val >>> 0;
    if (target.id === 'u8') return val & 0xff;
    if (target.id === 'u16') return val & 0xffff;
    if (target.id === 'f32') return Math.fround(val);
    return val;
  },

  load<T>(arr: ArrayLike<T>, idx: number): T {
    return arr[idx];
  },

  store<T>(arr: Record<number, T>, idx: number, val: T): T {
    arr[idx] = val;
    return val;
  },

  sizeof(target: CType): number {
    return target.bytes;
  },

  /** Constant-time branchless capability bitmask gate: ((token & mask) ^ mask) == 0 */
  gate(token: number, mask: number): number {
    return (((token & mask) ^ mask) === 0) ? 1 : 0;
  },

  min(a: number, b: number): number {
    return a < b ? a : b;
  },

  max(a: number, b: number): number {
    return a > b ? a : b;
  },

  abs(x: number): number {
    return x < 0 ? -x : x;
  },
});

const C_TYPE_MAP: Readonly<Record<string, string>> = {
  void: 'void',
  bool: 'uint8_t',
  i8: 'int8_t',
  u8: 'uint8_t',
  i16: 'int16_t',
  u16: 'uint16_t',
  i32: 'int32_t',
  u32: 'uint32_t',
  i64: 'int64_t',
  u64: 'uint64_t',
  f32: 'float',
  f64: 'double',
  usize: 'size_t',
};

/* ============================================================================
 * 2. C11 Function Unit & Generic Monomorphizer (`cFn` / `cTemplate`)
 * ============================================================================ */

export interface CUnit<F extends (...args: never[]) => unknown = (...args: never[]) => unknown> {
  readonly name: string;
  readonly signature: string;
  readonly cSource: string;
  readonly ret: CType;
  readonly params: Readonly<Record<string, CType>>;
  readonly triplet: BlastTriplet;
  readonly js?: F;
}

function formatParams(params: Readonly<Record<string, CType>>): string {
  const entries = Object.entries(params);
  if (entries.length === 0) return 'void';
  return entries.map(([k, t]) => `${t.cType} ${k}`).join(', ');
}

/** Build a freestanding C11 function unit with deterministic BlastTriplet hash. */
export function cFn<P extends Record<string, CType>>(
  name: string,
  params: P,
  ret: CType,
  bodyBuilder: (names: { readonly [K in keyof P]: string }) => string,
  opts: { isStatic?: boolean; isInline?: boolean } = {},
): CUnit {
  const names = Object.fromEntries(Object.keys(params).map((k) => [k, k])) as {
    readonly [K in keyof P]: string;
  };
  const prefix = `${opts.isStatic ? 'static ' : ''}${opts.isInline ? 'inline ' : ''}`;
  const signature = `${prefix}${ret.cType} ${name}(${formatParams(params)})`;
  const body = bodyBuilder(names).trim();
  const cSource = `${signature} {\n  ${body.replace(/\n/g, '\n  ')}\n}`;
  return Object.freeze({
    name,
    signature,
    cSource,
    ret,
    params: Object.freeze({ ...params }),
    triplet: computeBlastTriplet(cSource),
  });
}

/**
 * Memoized generic C11 template (replaces C++ `template<typename ...Ts>`).
 * Each type tuple `(T1, T2, ...)` monomorphizes once and caches by type IDs.
 */
export function cTemplate<Args extends readonly CType[], R>(
  factory: (...args: Args) => R,
): (...args: Args) => R {
  const cache = new Map<string, R>();
  return (...args: Args): R => {
    const key = args.map((a) => a.id).join(',');
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const built = factory(...args);
    cache.set(key, built);
    return built;
  };
}

/* ============================================================================
 * 3. Pure-JS -> Freestanding C11 Intrinsic Lowerer (`cFromJs`)
 * ============================================================================ */

/** Split balanced top-level comma-separated argument list inside `fn(...)`. */
function splitBalancedArgs(src: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      args.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = src.slice(start).trim();
  if (tail.length > 0) args.push(tail);
  return args;
}

/** Rewrite calls to `C.<intrinsic>(...)` with balanced-paren awareness. */
function rewriteIntrinsicCalls(
  code: string,
  intrinsic: string,
  replacer: (args: string[]) => string,
): string {
  const needle = `C.${intrinsic}(`;
  let out = '';
  let i = 0;
  while (i < code.length) {
    const idx = code.indexOf(needle, i);
    if (idx === -1) {
      out += code.slice(i);
      break;
    }
    out += code.slice(i, idx);
    let j = idx + needle.length;
    let depth = 1;
    while (j < code.length && depth > 0) {
      if (code[j] === '(') depth++;
      else if (code[j] === ')') depth--;
      j++;
    }
    const inner = code.slice(idx + needle.length, j - 1);
    const args = splitBalancedArgs(inner);
    out += replacer(args);
    i = j;
  }
  return out;
}

function resolveTypeExpr(expr: string): string {
  const m = /^C\.([a-z0-9_]+)$/.exec(expr.trim());
  if (m && C_TYPE_MAP[m[1]]) return C_TYPE_MAP[m[1]];
  return expr.trim();
}

/** Lower a JS function body (pure JS subset + `C.*` intrinsics) into strict C11. */
export function lowerJsBodyToC11(jsFn: Function, defaultLocalCType: string): string {
  const raw = jsFn.toString().trim();
  let body = '';

  /* Extract body from arrow fn `(...) => ...` or `function name(...) { ... }` */
  const arrowIdx = raw.indexOf('=>');
  if (arrowIdx !== -1 && (raw.startsWith('(') || /^[A-Za-z_$]/.test(raw))) {
    const after = raw.slice(arrowIdx + 2).trim();
    if (after.startsWith('{') && after.endsWith('}')) {
      body = after.slice(1, -1).trim();
    } else {
      body = `return ${after};`;
    }
  } else {
    const open = raw.indexOf('{');
    const close = raw.lastIndexOf('}');
    if (open === -1 || close === -1) {
      throw new Error(`cFromJs: unsupported function syntax: ${raw.slice(0, 60)}`);
    }
    body = raw.slice(open + 1, close).trim();
  }

  /* 1. Lower `C.*` intrinsics (recursively handles nested calls) */
  let prev = '';
  while (prev !== body) {
    prev = body;
    body = rewriteIntrinsicCalls(body, 'cast', ([t, v]) => `((${resolveTypeExpr(t)})(${v}))`);
    body = rewriteIntrinsicCalls(body, 'load', ([p, idx]) => `((${p})[(${idx})])`);
    body = rewriteIntrinsicCalls(body, 'store', ([p, idx, v]) => `((${p})[(${idx})] = (${v}))`);
    body = rewriteIntrinsicCalls(body, 'sizeof', ([t]) => `sizeof(${resolveTypeExpr(t)})`);
    body = rewriteIntrinsicCalls(body, 'gate', ([tok, mask]) => `((((${tok}) & (${mask})) ^ (${mask})) == 0u)`);
    body = rewriteIntrinsicCalls(body, 'min', ([a, b]) => `((${a}) < (${b}) ? (${a}) : (${b}))`);
    body = rewriteIntrinsicCalls(body, 'max', ([a, b]) => `((${a}) > (${b}) ? (${a}) : (${b}))`);
    body = rewriteIntrinsicCalls(body, 'abs', ([x]) => `((${x}) < 0 ? -(${x}) : (${x}))`);
  }

  /* 2. Lower JS strict equality & typed/untyped variable declarations */
  body = body.replace(/===/g, '==').replace(/!==/g, '!=');
  /* `for (let i = ...` -> `for (int64_t i = ...` */
  body = body.replace(/\bfor\s*\(\s*(?:let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g, 'for (int64_t $1 =');
  /* `const x = ((T)(expr))` or `let x = ...` -> `<defaultLocalCType> x = ...` */
  body = body.replace(/\b(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g, `${defaultLocalCType} $1 =`);

  return body;
}

/**
 * Compile a pure JS function into a freestanding C11 `CUnit` while keeping the
 * original JS function as `.js` for zero-divergence oracle testing.
 */
export function cFromJs<
  P extends Record<string, CType>,
  F extends (...args: any[]) => any,
>(
  name: string,
  params: P,
  ret: CType,
  fn: F,
  opts: { isStatic?: boolean; isInline?: boolean; localType?: CType } = {},
): CUnit<F> {
  const localCType = (opts.localType ?? (ret.id === 'void' ? C.i64 : ret)).cType;
  const body = lowerJsBodyToC11(fn, localCType);
  const unit = cFn(name, params, ret, () => body, opts);
  return Object.freeze({ ...unit, js: fn });
}

/* ============================================================================
 * 4. `lo` 4-Symbol Module Bundler (`cModule` -> zero-disk `cc-pipe.mts`)
 * ============================================================================ */

export interface CModuleOptions {
  readonly name: string;
  readonly ociRef: string;
  readonly capsMask?: number;
  readonly arenaMinBytes?: number;
  readonly structs?: readonly CStructType[];
  readonly units: readonly CUnit[];
  readonly stepDispatch: string;
}

export interface CModuleBundle {
  readonly name: string;
  readonly ociRef: string;
  readonly cSource: string;
  readonly triplet: BlastTriplet;
  readonly unitTriplets: Readonly<Record<string, string>>;
}

export function cModule(opts: CModuleOptions): CModuleBundle {
  const structDecls = (opts.structs ?? []).map((s) => s.cDecl).join('\n\n');
  const fnDecls = opts.units.map((u) => u.cSource).join('\n\n');
  const capsMask = opts.capsMask ?? 0;
  const arenaMin = opts.arenaMinBytes ?? 0;

  const cSource = [
    structDecls,
    fnDecls,
    `static const b8g_lo_info_t B8G_MOD_INFO = {`,
    `  B8G_LO_ABI_MAGIC, B8G_LO_ABI_VER, ${capsMask}u, ${arenaMin}u,`,
    `  "${opts.name}", "${opts.ociRef}"`,
    `};`,
    `B8G_LO_EXPORT const b8g_lo_info_t *b8g_mod_info(void) { return &B8G_MOD_INFO; }`,
    `B8G_LO_EXPORT int32_t b8g_mod_init(void *arena_ptr, uint64_t arena_bytes) { (void)arena_ptr; (void)arena_bytes; return 0; }`,
    `B8G_LO_EXPORT int64_t b8g_mod_step(uint32_t op, uint64_t arg) {`,
    `  ${opts.stepDispatch.trim().replace(/\n/g, '\n  ')}`,
    `}`,
    `B8G_LO_EXPORT void b8g_mod_close(void) {}`,
  ].filter(Boolean).join('\n\n');

  const unitTriplets: Record<string, string> = {};
  for (const u of opts.units) unitTriplets[u.name] = u.triplet.version;

  return Object.freeze({
    name: opts.name,
    ociRef: opts.ociRef,
    cSource,
    triplet: computeBlastTriplet(cSource),
    unitTriplets: Object.freeze(unitTriplets),
  });
}

/* ============================================================================
 * 5. Self-Test (pure JS oracle + C11 emission + live cc-pipe -Werror compile)
 * ============================================================================ */

async function runSelftest(): Promise<void> {
  /* 1. Generic C11 template (like C++ template<typename T>) */
  const clampTpl = cTemplate((T: CType) =>
    cFromJs(
      `clamp_${T.id}`,
      { v: T, lo: T, hi: T },
      T,
      (v: number, lo: number, hi: number) => C.min(C.max(v, lo), hi),
      { isStatic: true },
    ),
  );

  const clampU32 = clampTpl(C.u32);
  const clampF64 = clampTpl(C.f64);
  if (clampTpl(C.u32) !== clampU32) throw new Error('cTemplate memoization failed');
  if (clampU32.triplet.abi === clampF64.triplet.abi) throw new Error('distinct specializations must have distinct ABI hashes');

  /* Dual-execution JS oracle verification */
  if (clampU32.js!(150, 0, 100) !== 100) throw new Error('clampU32 JS oracle mismatch');
  if (clampF64.js!(-2.5, 0.0, 1.0) !== 0.0) throw new Error('clampF64 JS oracle mismatch');

  /* 2. Pure JS loop + intrinsic memory/gate function -> C11 */
  const sumAndGate = cFromJs(
    'sum_and_gate',
    { n: C.i64, tok: C.u32, mask: C.u32 },
    C.i64,
    (n: number, tok: number, mask: number) => {
      if (!C.gate(tok, mask)) return -1;
      let acc = 0;
      for (let i = 0; i < n; i++) {
        acc += i;
      }
      return acc;
    },
    { isStatic: true },
  );
  if (sumAndGate.js!(10, 0b111, 0b101) !== 45) throw new Error('sumAndGate JS oracle mismatch');
  if (sumAndGate.js!(10, 0b001, 0b101) !== -1) throw new Error('sumAndGate deny oracle mismatch');

  /* 3. Struct + `lo` 4-symbol module bundle */
  const Vec2 = C.struct('b8g_vec2_t', { x: C.f64, y: C.f64 });
  const mod = cModule({
    name: 'c-template-demo',
    ociRef: 'b8g/stealify/c-template-demo:v1',
    structs: [Vec2],
    units: [clampU32, clampF64, sumAndGate],
    stepDispatch: `
      if (op == 1u) return (int64_t)clamp_u32((uint32_t)arg, 0u, 100u);
      if (op == 2u) return sum_and_gate((int64_t)arg, 7u, 5u);
      if (op == 3u) return (int64_t)(clamp_f64((double)arg * 0.1, 0.0, 1.0) * 100.0);
      return (int64_t)sizeof(b8g_vec2_t);
    `,
  });

  /* 4. Live zero-disk stdin compile through cc-pipe.mts when b8g-cc.exe is present */
  let compiled = 'skipped (no local b8g-cc.exe)';
  try {
    const { compileLoModuleFromRam } = await import('./cc-pipe.mts');
    const { existsSync, join, dirOf, resolve } = await import('./host-node.mts');
    const repoRoot = resolve(dirOf(import.meta.url), '..', '..');
    const b8gCc = join(repoRoot, 'compiler', 'out', 'oci', 'bin', 'b8g-cc.exe');
    if (existsSync(b8gCc)) {
      const outDll = join(repoRoot, 'compiler', 'out', 'boot', 'c-template-demo.dll');
      const res = await compileLoModuleFromRam({
        name: mod.name,
        ociRef: mod.ociRef,
        source: mod.cSource,
        outDll,
      });
      compiled = `${res.cached ? 'CAS-HIT' : 'COMPILED'} ${res.elapsedMs.toFixed(1)} ms -> c-template-demo.dll`;
    }
  } catch (err) {
    throw new Error(`cc-pipe -Werror compile failed: ${(err as Error).message}`);
  }

  console.log(
    `[c-template.mts] PASS: clamp<u32>=${clampU32.triplet.version} clamp<f64>=${clampF64.triplet.version} ` +
    `sum_and_gate=${sumAndGate.triplet.version} | ${compiled}`,
  );
}

const IS_MAIN =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/c-template.mts');

if (IS_MAIN && process.argv.includes('--selftest')) {
  runSelftest().catch((e) => {
    console.error('[c-template.mts] FAIL:', e);
    process.exit(1);
  });
}
