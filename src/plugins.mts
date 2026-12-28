/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * @file src/plugins.mts
 * @description Composable zero-rebuild compile-time plugin contract for
 * `stealify/lang`, unifying FTLC's 3 extension points (`load`, `import`,
 * `literal`) over loadable `.mts` modules with `Diagnostic[]` error reporting.
 * Zero dependencies, zero `node:*`, `erasableSyntaxOnly: true`.
 */
import { lowerJsonToC11, lowerSqlSchemaToC11, type LowerResult } from './compile-time-data.mts';
import type { Diagnostic } from './diagnostics.mts';

export type PluginKind = 'load' | 'import' | 'literal';

export interface PluginContext {
  readonly sourceFile: string;
  readonly line?: number;
  readonly col?: number;
  readonly targetName?: string;
  readonly constName?: string;
}

export interface LowerPlugin {
  readonly name: string;
  readonly kind: PluginKind;
  readonly extensions?: readonly string[];
  lower(input: string, ctx: PluginContext): LowerResult;
}

export interface PluginRegistry {
  register(plugin: LowerPlugin): void;
  get(name: string): LowerPlugin | undefined;
  list(): LowerPlugin[];
  fingerprint(): string;
  run(name: string, input: string, ctx: PluginContext): LowerResult;
}

/** Identity helper giving strict type inference for plugin authors. */
export function definePlugin(plugin: LowerPlugin): LowerPlugin {
  if (!plugin.name || !plugin.name.trim()) {
    throw new Error('Plugin name must be non-empty');
  }
  return plugin;
}

function unknownPluginResult(name: string, ctx: PluginContext): LowerResult {
  const diag: Diagnostic = {
    kind: 'diagnostic',
    severity: 'error',
    file: ctx.sourceFile,
    line: ctx.line ?? 1,
    col: ctx.col ?? 1,
    message: `Unknown compile-time plugin "${name}"`,
    notes: [],
    fixits: [],
  };
  return { ok: false, code: '', diagnostics: [diag] };
}

/** Built-in JSON data loader plugin (`__load("config.json")`). */
export const jsonLoadPlugin: LowerPlugin = definePlugin({
  name: 'json',
  kind: 'load',
  extensions: ['.json'],
  lower(input, ctx) {
    return lowerJsonToC11(
      ctx.targetName ?? 'Config',
      ctx.constName ?? 'kConfig',
      input,
      ctx.sourceFile,
    );
  },
});

/** Built-in SQL schema importer plugin (`__import("schema.sql")`). */
export const sqlImportPlugin: LowerPlugin = definePlugin({
  name: 'sql',
  kind: 'import',
  extensions: ['.sql'],
  lower(input, ctx) {
    return lowerSqlSchemaToC11(input, ctx.sourceFile);
  },
});

/**
 * Creates a deterministic plugin registry with built-in `json` and `sql`
 * lowers pre-registered by default (opt out via `{ includeBuiltins: false }`).
 */
export function createPluginRegistry(
  opts: { includeBuiltins?: boolean } = {},
): PluginRegistry {
  const plugins = new Map<string, LowerPlugin>();

  const register = (plugin: LowerPlugin): void => {
    plugins.set(plugin.name, plugin);
  };

  if (opts.includeBuiltins !== false) {
    register(jsonLoadPlugin);
    register(sqlImportPlugin);
  }

  return {
    register,
    get(name) {
      return plugins.get(name);
    },
    list() {
      return [...plugins.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    /** Deterministic identifier string suitable for folding into BlastTriplet metadata. */
    fingerprint() {
      return [...plugins.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => `${p.kind}:${p.name}`)
        .join('|');
    },
    run(name, input, ctx) {
      const plugin = plugins.get(name);
      if (!plugin) return unknownPluginResult(name, ctx);
      return plugin.lower(input, ctx);
    },
  };
}
