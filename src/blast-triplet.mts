/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * interface/stealify-lang/blast-triplet.mts
 *
 * Unified StealifyLang 3-Gate Blast-Cascade Triplet Analyzer (`abi.ast.src`)
 * for C / C++ / Header files (`.c`, `.cpp`, `.cc`, `.h`, `.hpp`):
 *
 *   1. `abiHash` — Public ABI surface (structs, enums, typedefs, #defines, fn signatures; bodies stripped)
 *   2. `astHash` — Structural AST token skeleton (comments/whitespace/literals normalized)
 *   3. `srcHash` — Exact comment-stripped source node content
 *
 * Comparing two triplets yields the exact deterministic blast cascade:
 *   - `NOOP`           (abi==, ast==, src==) -> 0 ms CAS hit
 *   - `LEAF_PATCH`     (abi==, ast==, src!=) -> literal/value tweak only; 0 downstream cascade
 *   - `UNIT_RECOMPILE` (abi==, ast!=, src!=) -> recompile this TU only; 0 ABI break
 *   - `FULL_CASCADE`   (abi!=)               -> ABI changed; downstream dependents must relink
 *
 * Usage:
 *   node interface/stealify-lang/blast-triplet.mts --selftest
 *   node interface/stealify-lang/blast-triplet.mts [--functions] [--dedup] <file1.c> [file2.c ...]
 */
import {
  dirOf,
  existsSync,
  join,
  mkdirSync,
  readFileSync,
  resolve,
  sha512Hex,
  writeFileSync,
} from './host-node.mts';

export type BlastLevel = 'NOOP' | 'LEAF_PATCH' | 'UNIT_RECOMPILE' | 'FULL_CASCADE';

export interface BlastTriplet {
  readonly abi: string;
  readonly ast: string;
  readonly src: string;
  readonly version: string; /* <abi12>.<ast12>.<src12> */
}

/** Strip C/C++ line & block comments while preserving string literals. */
function stripComments(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1] ?? '';
    if (ch === '"' || ch === '\'') {
      const q = ch;
      out += ch;
      i++;
      while (i < code.length) {
        if (code[i] === '\\' && i + 1 < code.length) {
          out += code[i] + code[i + 1];
          i += 2;
        } else if (code[i] === q) {
          out += q;
          i++;
          break;
        } else {
          out += code[i++];
        }
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Gate 1: Extract public ABI surface (strip function bodies, preserve structs/enums/signatures/#defines). */
function extractAbiSurface(clean: string): string {
  const lines = clean.split(/\r?\n/);
  const kept: string[] = [];
  let inFnBody = false;
  let depth = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#define') || line.startsWith('#pragma')) {
      kept.push(line.replace(/\s+/g, ' '));
      continue;
    }
    if (inFnBody) {
      for (const c of line) {
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth <= 0) { inFnBody = false; depth = 0; }
        }
      }
      continue;
    }
    /* Keep struct/enum/union/typedef blocks intact; strip function `{ ... }` bodies */
    const isTypeDecl = /^(typedef\s+)?(struct|enum|union|class)\b/.test(line);
    if (!isTypeDecl && line.includes('(') && line.includes('{')) {
      const sig = line.slice(0, line.indexOf('{')).trim().replace(/\s+/g, ' ');
      if (sig) kept.push(`${sig};`);
      for (const c of line.slice(line.indexOf('{'))) {
        if (c === '{') depth++;
        else if (c === '}') depth--;
      }
      if (depth > 0) inFnBody = true;
      continue;
    }
    kept.push(line.replace(/\s+/g, ' '));
  }
  return kept.join('\n');
}

/** Gate 2: Structural AST token skeleton (normalizes string & numeric literals + whitespace). */
function extractAstSkeleton(clean: string): string {
  return clean
    .replace(/"(?:\\.|[^"\\])*"/g, '"STR"')
    .replace(/'(?:\\.|[^'\\])*'/g, '\'CHR\'')
    .replace(/\b0x[0-9a-fA-F]+[uUlL]*\b/g, 'NUM')
    .replace(/\b\d+(?:\.\d+)?[uUlLfF]*\b/g, 'NUM')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeBlastTriplet(source: string): BlastTriplet {
  const clean = stripComments(source);
  const srcNorm = clean.replace(/\s+/g, ' ').trim();
  const abiNorm = extractAbiSurface(clean);
  const astNorm = extractAstSkeleton(clean);

  const abi = sha512Hex(`abi:${abiNorm}`);
  const ast = sha512Hex(`ast:${astNorm}`);
  const src = sha512Hex(`src:${srcNorm}`);
  return {
    abi,
    ast,
    src,
    version: `${abi.slice(0, 12)}.${ast.slice(0, 12)}.${src.slice(0, 12)}`,
  };
}

export interface FunctionTriplet {
  readonly name: string;
  readonly signature: string;
  readonly triplet: BlastTriplet;
  readonly bodyBytes: number;
  readonly calls: readonly string[];
}

export function classifyBlastCascade(prev: BlastTriplet, next: BlastTriplet): BlastLevel {
  if (prev.abi !== next.abi) return 'FULL_CASCADE';
  if (prev.ast !== next.ast) return 'UNIT_RECOMPILE';
  if (prev.src !== next.src) return 'LEAF_PATCH';
  return 'NOOP';
}

/**
 * Format a BlastTriplet as strictly valid SemVer 2.0.0 (`0.0.0-<inc>+<abi12>.<ast12>.<src12>`).
 * - Never mutates `0.0.0` base version.
 * - Monotonically ordered by integer `<inc>` (`0.0.0-1 < 0.0.0-2 < 0.0.0-10`) in all SemVer registries.
 * - Places `<abi12>.<ast12>.<src12>` in build metadata (`+...`) so leading zeros in hex hashes are 100% legal.
 */
export function toSemverTriplet(triplet: string | BlastTriplet, inc = 1): string {
  const n = Math.max(1, Math.floor(inc));
  const v = typeof triplet === 'string' ? triplet : triplet.version;
  return `0.0.0-${n}+${v}`;
}

export function parseSemverTriplet(semver: string): { inc: number; triplet: string } | null {
  const m = /^0\.0\.0-([1-9][0-9]*)\+([0-9a-f]{12}\.[0-9a-f]{12}\.[0-9a-f]{12})$/i.exec(semver.trim());
  if (!m) return null;
  return { inc: Number(m[1]), triplet: m[2].toLowerCase() };
}

const C_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'return', 'sizeof', 'typeof', 'alignof',
  'catch', 'static_assert', 'defined',
]);

function extractCalls(body: string, selfName: string): string[] {
  const found = new Set<string>();
  const re = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const id = m[1];
    if (!C_KEYWORDS.has(id) && id !== selfName) found.add(id);
  }
  return [...found].sort();
}
export function computeFunctionTriplets(source: string): FunctionTriplet[] {
  const clean = stripComments(source);
  const out: FunctionTriplet[] = [];
  let i = 0;
  let depth = 0;

  while (i < clean.length) {
    if (clean[i] === '{') {
      if (depth === 0) {
        /* Scan backwards for signature start (after previous ';', '}', or start of file) */
        let sigStart = i - 1;
        while (sigStart >= 0 && clean[sigStart] !== ';' && clean[sigStart] !== '}') sigStart--;
        const sigRaw = clean.slice(sigStart + 1, i).replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim();

        /* Scan forward to matching closing '}' */
        let j = i;
        let d = 0;
        while (j < clean.length) {
          if (clean[j] === '{') d++;
          else if (clean[j] === '}') {
            d--;
            if (d === 0) break;
          }
          j++;
        }
        const bodyRaw = clean.slice(i, j + 1);
        const isType = /^(typedef\s+)?(struct|enum|union|class|namespace|extern\s+"C")\b/.test(sigRaw);
        const fnMatch = /([A-Za-z_][A-Za-z0-9_:~]*)\s*\([^()]*\)\s*(?:const\s*)?$/.exec(sigRaw);
        if (!isType && fnMatch) {
          const name = fnMatch[1];
          const abi = sha512Hex(`fn-abi:${sigRaw}`);
          const ast = sha512Hex(`fn-ast:${extractAstSkeleton(bodyRaw)}`);
          const src = sha512Hex(`fn-src:${bodyRaw.replace(/\s+/g, ' ').trim()}`);
          out.push({
            name,
            signature: sigRaw,
            bodyBytes: bodyRaw.length,
            calls: extractCalls(bodyRaw, name),
            triplet: { abi, ast, src, version: `${abi.slice(0, 12)}.${ast.slice(0, 12)}.${src.slice(0, 12)}` },
          });
        }
        i = j + 1;
        continue;
      }
      depth++;
    } else if (clean[i] === '}') {
      if (depth > 0) depth--;
    }
    i++;
  }
  return out;
}

const args = process.argv.slice(2);
const showFuncs = args.includes('--functions');
const showDedup = args.includes('--dedup');
const emitCasSymbols = args.includes('--emit-cas-symbols');
const lookupArg = args.find((a) => a.startsWith('--lookup='));
const callTreeArg = args.find((a) => a === '--call-tree' || a.startsWith('--call-tree='));
const callTreeRoot = callTreeArg && callTreeArg.includes('=') ? callTreeArg.slice(12) : '';
const files = args.filter((a) => !a.startsWith('--'));
const SYMBOLS_PATH = join(resolve(dirOf(import.meta.url), '..', '..'), '.awesome-oci', 'symbols', 'symbol-graph.json');

interface CasSymbolRecord {
  readonly srcHash: string;
  readonly astHash: string;
  readonly abiHash: string;
  readonly version: string;
  readonly name: string;
  readonly signature: string;
  readonly bodyBytes: number;
  readonly calls: readonly string[];
  readonly calledBy: string[];
  readonly locations: string[];
}

const IS_MAIN = (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/blast-triplet.mts');
if (!IS_MAIN) {
  /* Imported as a library — skip CLI dispatch */
} else if (lookupArg) {
  const q = lookupArg.slice(9);
  if (!existsSync(SYMBOLS_PATH)) {
    console.error('[blast-triplet] No symbol graph yet. Run with --emit-cas-symbols <files...> first.');
    process.exit(1);
  }
  const graph = JSON.parse(readFileSync(SYMBOLS_PATH, 'utf8') as string) as {
    uniqueSymbols: number;
    totalOccurrences: number;
    dedupSavedBytes: number;
    symbols: Record<string, CasSymbolRecord>;
  };
  const matches = Object.values(graph.symbols).filter(
    (s) => s.name === q || s.srcHash.startsWith(q) || s.version.startsWith(q),
  );
  if (matches.length === 0) {
    console.error(`[blast-triplet] Symbol '${q}' not found in ${SYMBOLS_PATH}`);
    process.exit(1);
  }
  for (const m of matches) {
    console.log(`[cas-symbol] ${m.name}()  version=${m.version}  size=${m.bodyBytes}B`);
    console.log(`  sig       : ${m.signature}`);
    console.log(`  locations : ${m.locations.join(', ')}`);
    console.log(`  calls     : [${m.calls.join(', ')}]`);
    console.log(`  calledBy  : [${m.calledBy.join(', ')}]`);
  }
} else if (args.includes('--selftest')) {
  const base = `
    #define B8G_VER 1
    typedef struct { uint32_t x; } pt_t;
    int add(int a, int b) {
      int k = 10;
      return a + b + k;
    }
    int mul(int a, int b) {
      return a * b;
    }
  `;
  const commentOnly = `// harmless comment\n${base}`;
  const leafPatch = base.replace('int k = 10;', 'int k = 42;');
  const astChange = base.replace('return a + b + k;', 'if (a < 0) return b; return a + b + k;');
  const abiChange = base.replace('uint32_t x;', 'uint64_t x;');

  const t0 = computeBlastTriplet(base);
  const lNoop = classifyBlastCascade(t0, computeBlastTriplet(commentOnly));
  const lLeaf = classifyBlastCascade(t0, computeBlastTriplet(leafPatch));
  const lUnit = classifyBlastCascade(t0, computeBlastTriplet(astChange));
  const lFull = classifyBlastCascade(t0, computeBlastTriplet(abiChange));

  /* Per-function granularity check: changing `add` leaves `mul` NOOP */
  const fBase = computeFunctionTriplets(base);
  const fPatch = computeFunctionTriplets(leafPatch);
  const addLvl = classifyBlastCascade(fBase[0].triplet, fPatch[0].triplet);
  const mulLvl = classifyBlastCascade(fBase[1].triplet, fPatch[1].triplet);

  const ok = lNoop === 'NOOP' && lLeaf === 'LEAF_PATCH' && lUnit === 'UNIT_RECOMPILE' &&
             lFull === 'FULL_CASCADE' && addLvl === 'LEAF_PATCH' && mulLvl === 'NOOP';
  console.log(
    `[blast-triplet] selftest: file(${lNoop}/${lLeaf}/${lUnit}/${lFull}) ` +
    `per-fn(add=${addLvl}, mul=${mulLvl}) => ${ok ? 'PASS' : 'FAIL'}`,
  );
  if (!ok) process.exit(1);
} else if (files.length > 0) {
  const bySrc = new Map<string, Array<{ file: string; fn: FunctionTriplet }>>();
  const byAst = new Map<string, Array<{ file: string; fn: FunctionTriplet }>>();

  for (const f of files) {
    const abs = resolve(f);
    const code = readFileSync(abs, 'utf8') as string;
    const t = computeBlastTriplet(code);
    const fns = computeFunctionTriplets(code);
    console.log(`[blast-triplet] ${t.version}  ${f} (${fns.length} functions)`);
    for (const fn of fns) {
      if (showFuncs) {
        console.log(`    ${fn.triplet.version}  ${fn.name}()  (${fn.bodyBytes} B)`);
      }
      const sList = bySrc.get(fn.triplet.src) ?? [];
      sList.push({ file: f, fn });
      bySrc.set(fn.triplet.src, sList);
      const aList = byAst.get(fn.triplet.ast) ?? [];
      aList.push({ file: f, fn });
      byAst.set(fn.triplet.ast, aList);
    }
  }

  if (showDedup) {
    let exactGroups = 0;
    let astGroups = 0;
    console.log('\n[blast-triplet] === Function-Level CAS Deduplication Report ===');
    for (const [hash, list] of bySrc) {
      if (list.length > 1) {
        exactGroups++;
        const locs = list.map((x) => `${x.file}:${x.fn.name}`).join(', ');
        console.log(`  [EXACT-DUP src:${hash.slice(0, 12)}] ${list.length}x (${list[0].fn.bodyBytes}B) -> ${locs}`);
      }
    }
    for (const [hash, list] of byAst) {
      const uniqueSrc = new Set(list.map((x) => x.fn.triplet.src));
      if (list.length > 1 && uniqueSrc.size > 1) {
        astGroups++;
        const locs = list.map((x) => `${x.file}:${x.fn.name}`).join(', ');
        console.log(`  [AST-TWIN  ast:${hash.slice(0, 12)}] ${list.length}x -> ${locs}`);
      }
    }
    console.log(`[blast-triplet] summary: ${exactGroups} exact-duplicate group(s), ${astGroups} structural AST-twin group(s)`);
  }

  if (callTreeArg) {
    const allFns = new Map<string, FunctionTriplet>();
    for (const list of bySrc.values()) {
      for (const { fn } of list) allFns.set(fn.name, fn);
    }
    const defined = new Set(allFns.keys());
    const roots = callTreeRoot ? [callTreeRoot] : [...defined];
    const visited = new Set<string>();

    const printTree = (name: string, indent: string, stack: Set<string>): void => {
      const fn = allFns.get(name);
      if (!fn) return;
      visited.add(name);
      const internalCalls = fn.calls.filter((c) => defined.has(c));
      const extCount = fn.calls.length - internalCalls.length;
      console.log(`${indent}${name}() [${fn.triplet.version.slice(0, 12)}] (internal=${internalCalls.length}, extern=${extCount})`);
      for (const callee of internalCalls) {
        if (stack.has(callee)) {
          console.log(`${indent}  -> ${callee}() [cycle]`);
        } else {
          stack.add(callee);
          printTree(callee, `${indent}  -> `, stack);
          stack.delete(callee);
        }
      }
    };

    console.log(`\n[blast-triplet] === Static Call Tree${callTreeRoot ? ` (root=${callTreeRoot})` : ''} ===`);
    for (const r of roots) {
      if (allFns.has(r)) printTree(r, '  ', new Set([r]));
    }
    if (callTreeRoot) {
      const dead = [...defined].filter((n) => !visited.has(n));
      console.log(`[blast-triplet] tree-shake: reachable=${visited.size}/${defined.size}, shakeable=${dead.length} (${dead.slice(0, 8).join(', ')}${dead.length > 8 ? ', ...' : ''})`);
    }
  }

  if (emitCasSymbols) {
    const symbols: Record<string, CasSymbolRecord> = {};
    const byName = new Map<string, CasSymbolRecord>();
    let totalOccurrences = 0;
    let dedupSavedBytes = 0;

    for (const [srcHash, list] of bySrc) {
      totalOccurrences += list.length;
      if (list.length > 1) dedupSavedBytes += list[0].fn.bodyBytes * (list.length - 1);
      const first = list[0].fn;
      const rec: CasSymbolRecord = {
        srcHash,
        astHash: first.triplet.ast,
        abiHash: first.triplet.abi,
        version: first.triplet.version,
        name: first.name,
        signature: first.signature,
        bodyBytes: first.bodyBytes,
        calls: first.calls,
        calledBy: [],
        locations: list.map((x) => `${x.file}:${x.fn.name}`),
      };
      symbols[srcHash.slice(0, 16)] = rec;
      byName.set(first.name, rec);
    }

    for (const rec of Object.values(symbols)) {
      for (const callee of rec.calls) {
        const target = byName.get(callee);
        if (target && !target.calledBy.includes(rec.name)) {
          target.calledBy.push(rec.name);
        }
      }
    }

    mkdirSync(resolve(SYMBOLS_PATH, '..'), { recursive: true });
    writeFileSync(
      SYMBOLS_PATH,
      JSON.stringify({
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        filesScanned: files.length,
        totalOccurrences,
        uniqueSymbols: Object.keys(symbols).length,
        dedupSavedBytes,
        symbols,
      }, null, 2),
      'utf8',
    );
    console.log(
      `\n[cas-symbols] EMITTED ${SYMBOLS_PATH} ` +
      `(files=${files.length}, unique=${Object.keys(symbols).length}/${totalOccurrences}, dedupSaved=${dedupSavedBytes}B)`,
    );
  }
}
