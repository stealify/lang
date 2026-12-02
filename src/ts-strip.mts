/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * interface/stealify-lang/ts-strip.mts
 *
 * Zero-Dependency, Zero-Node Erasable TypeScript -> Pure V8 ESM Stripper,
 * Import Rewriter (`host-node.mts` -> `host-lo.mts`), and Hot-Reload Loader
 * for `lo.exe` + `stealifylang`.
 *
 * Usage:
 *   node interface/stealify-lang/ts-strip.mts --selftest
 *   node interface/stealify-lang/ts-strip.mts <file.mts> [--rewrite-lo]
 */
import { dirOf, join, readFileSync, resolve } from './host-node.mts';

export interface StripOptions {
  readonly rewriteHostToLo?: boolean;
  readonly rewriteMap?: Record<string, string>;
}

export interface StripResult {
  readonly code: string;
  readonly imports: readonly string[];
  readonly elapsedMs: number;
}

/** Skip balanced `{...}`, `(...)`, `[...]`, or `<...>` starting at `pos`. */
function skipBalanced(src: string, pos: number, open: string, close: string): number {
  let depth = 0;
  let i = pos;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === '\'' || ch === '`') {
      const q = ch;
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return i;
}

/** Erase top-level `interface ... { ... }` and `type ... = ...;` blocks cleanly. */
function stripTypeDeclarations(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    /* Match line-start `(export )?interface Name` */
    const atLineStart = i === 0 || src[i - 1] === '\n';
    if (atLineStart) {
      const iface = /^(?:export\s+)?interface\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{/.exec(src.slice(i));
      if (iface) {
        const bracePos = i + iface[0].length - 1;
        i = skipBalanced(src, bracePos, '{', '}');
        continue;
      }
      const typeAlias = /^(?:export\s+)?type\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>]*>)?\s*=/.exec(src.slice(i));
      if (typeAlias) {
        let j = i + typeAlias[0].length;
        let depth = 0;
        while (j < src.length) {
          const c = src[j];
          if (c === '{' || c === '(' || c === '[') depth++;
          else if (c === '}' || c === ')' || c === ']') depth--;
          else if (c === ';' && depth === 0) { j++; break; }
          j++;
        }
        i = j;
        continue;
      }
      const importType = /^import\s+type\s+[^;]+;\s*\r?\n?/.exec(src.slice(i));
      if (importType) {
        i += importType[0].length;
        continue;
      }
    }
    out += src[i++];
  }
  return out;
}

/** Erase inline TypeScript annotations (erasable-TS subset) -> valid pure V8 ES2024. */
export function stripTypeScript(source: string, opts: StripOptions = {}): StripResult {
  const t0 = performance.now();
  let code = stripTypeDeclarations(source);

  /* Remove inline `type Foo` inside `import { a, type Foo } from '...'` */
  code = code.replace(/import\s*\{([^}]*)\}\s*from/g, (_m, body: string) => {
    const kept = body
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('type '));
    return `import { ${kept.join(', ')} } from`;
  });

  /* Strip `as const` and `as TypeName<...>` */
  code = code.replace(/\s+as\s+const\b/g, '');
  code = code.replace(/\s+as\s+[A-Za-z_][A-Za-z0-9_.<>,\s|[\]]*(?=[;),}\]\n])/g, '');

  /* Strip generic type params on function declarations & calls: `fn<T = unknown>(` / `createRouter<string>(` */
  code = code.replace(/(\b[A-Za-z_][A-Za-z0-9_]*)\s*<[A-Za-z_][A-Za-z0-9_<>,\s=|[\]?:]*>\s*\(/g, '$1(');

  /* Strip parameter & return type annotations on function/method signatures */
  code = code.replace(
    /(\b(?:function\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*)\s*)\(([^)]*)\)(\s*:\s*[A-Za-z_][A-Za-z0-9_<>,\s|[\]?]*)?(\s*\{)/g,
    (_m, head: string, params: string, _ret: string, brace: string) => {
      const cleanParams = params
        .split(',')
        .map((p) => p.replace(/\??\s*:\s*[^=,]+(?==|$)/, '').trim())
        .join(', ');
      return `${head}(${cleanParams})${brace}`;
    },
  );

  /* Strip arrow function parameter & return annotations: `(x: Type): Ret =>` */
  code = code.replace(
    /\(([^()]*)\)\s*(?::\s*[A-Za-z_][A-Za-z0-9_<>,\s|[\]?]*)?\s*=>/g,
    (_m, params: string) => {
      const cleanParams = params
        .split(',')
        .map((p) => p.replace(/\??\s*:\s*[^=,]+(?==|$)/, '').trim())
        .join(', ');
      return `(${cleanParams}) =>`;
    },
  );

  /* Strip `const/let/var x: Type =` annotations */
  code = code.replace(
    /\b(const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*[^=;\n]+(?==)/g,
    '$1 $2 ',
  );

  /* Extract & optionally rewrite ESM imports (`host-node.mts` -> `host-lo.mts`) */
  const imports: string[] = [];
  code = code.replace(/(from\s+['"])([^'"]+)(['"])/g, (_m, pre: string, spec: string, post: string) => {
    let next = spec;
    if (opts.rewriteHostToLo && next.endsWith('host-node.mts')) {
      next = next.replace(/host-node\.mts$/, 'host-lo.mts');
    }
    if (opts.rewriteMap && opts.rewriteMap[next]) {
      next = opts.rewriteMap[next];
    }
    imports.push(next);
    return `${pre}${next}${post}`;
  });

  return { code, imports, elapsedMs: performance.now() - t0 };
}

const IS_MAIN = (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/ts-strip.mts');
const args = process.argv.slice(2);
if (!IS_MAIN) {
  /* Imported as a library — skip CLI dispatch */
} else if (args.includes('--selftest')) {
  const HERE = dirOf(import.meta.url);
  const routerSrc = readFileSync(join(HERE, 'lo-router.mts'), 'utf8') as string;
  const stripped = stripTypeScript(routerSrc, { rewriteHostToLo: true });

  /* Execute the stripped pure-JS module directly via V8 ESM data: URL (zero TS parser!) */
  const dataUrl = `data:text/javascript;base64,${Buffer.from(stripped.code, 'utf8').toString('base64')}`;
  const mod = (await import(dataUrl)) as {
    PROTO: { HTTP2: number; WSS: number; PIPE: number; HTTP: number };
    createRouter: () => {
      any(p: string, h: string): unknown;
      match(proto: number, method: string, path: string): { handler: string; params: Record<string, string> } | null;
    };
  };

  const r = mod.createRouter();
  r.any('/hil/:id/live', 'remote-hil');
  const m = r.match(mod.PROTO.WSS, 'GET', '/hil/77/live');
  if (!m || m.handler !== 'remote-hil' || m.params.id !== '77') {
    throw new Error('Stripped pure-V8 lo-router execution failed');
  }

  /* Verify host-node.mts -> host-lo.mts automatic rewrite */
  const rw = stripTypeScript(`import { join } from './host-node.mts';\nexport const x: number = 42;`, {
    rewriteHostToLo: true,
  });
  if (!rw.imports.includes('./host-lo.mts') || rw.code.includes(': number')) {
    throw new Error('Import rewrite or annotation strip failed');
  }

  console.log(
    `[ts-strip] PASS: stripped lo-router.mts (${routerSrc.length}B -> ${stripped.code.length}B pure V8 JS) ` +
    `in ${stripped.elapsedMs.toFixed(2)}ms & executed live via data:text/javascript + host-node->host-lo rewrite verified!`,
  );
} else if (args[0] && !args[0].startsWith('--')) {
  const abs = resolve(args[0]);
  const res = stripTypeScript(readFileSync(abs, 'utf8') as string, {
    rewriteHostToLo: args.includes('--rewrite-lo'),
  });
  console.log(res.code);
}
