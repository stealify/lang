/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * @file src/diagnostics.mts
 * @description FTLC-inspired structured JSONL diagnostics and safe auto-fix
 * (`--diagnostics-format=json`, `--fix`) for `stealify/lang` and `b8g`.
 * Zero dependencies, zero `node:*`, `erasableSyntaxOnly: true`.
 */

export type DiagnosticSeverity = 'error' | 'warning' | 'note';

export interface DiagnosticFixIt {
  readonly file: string | null;
  readonly line: number;
  readonly col: number;
  readonly len: number;
  readonly text: string;
  readonly applies: boolean;
}

export interface Diagnostic {
  readonly kind: 'diagnostic';
  readonly severity: DiagnosticSeverity;
  readonly file: string | null;
  readonly line: number;
  readonly col: number;
  readonly message: string;
  readonly flag?: string;
  readonly label?: string;
  readonly help?: string;
  readonly notes: readonly string[];
  readonly fixits: readonly DiagnosticFixIt[];
}

export interface FixSummary {
  readonly kind: 'fix_summary';
  readonly applied: number;
  readonly skipped: number;
  readonly text: string;
}

const GCC_DIAG_RE =
  /^(.*?):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.+?)(?:\s+\[(-W[^\]]+)\])?$/;

/**
 * Parses GCC/Clang-style stderr lines into structured `Diagnostic[]`.
 * `note:` lines immediately following a diagnostic attach to its `notes[]`.
 */
export function parseCompilerDiagnostics(stderr: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  let current: {
    kind: 'diagnostic';
    severity: DiagnosticSeverity;
    file: string | null;
    line: number;
    col: number;
    message: string;
    flag?: string;
    notes: string[];
    fixits: DiagnosticFixIt[];
  } | null = null;

  for (const rawLine of stderr.split(/\r?\n/)) {
    const match = GCC_DIAG_RE.exec(rawLine.trimEnd());
    if (!match) continue;
    const [, fileRaw, lineStr, colStr, sevRaw, msg, flag] = match;
    const line = Number(lineStr);
    const col = Number(colStr);
    const severity: DiagnosticSeverity =
      sevRaw === 'note' ? 'note' : sevRaw === 'warning' ? 'warning' : 'error';

    if (severity === 'note' && current) {
      current.notes.push(`${fileRaw}:${line}:${col}: ${msg}`);
      continue;
    }

    current = {
      kind: 'diagnostic',
      severity,
      file: fileRaw || null,
      line,
      col,
      message: msg,
      ...(flag ? { flag } : {}),
      notes: [],
      fixits: [],
    };
    diagnostics.push(current);
  }

  return diagnostics;
}

/**
 * Formats diagnostics as JSONL (one JSON object per line), matching FTLC's
 * machine-readable `--diagnostics-format=json` contract for coding agents.
 */
export function formatDiagnosticsJsonl(
  diagnostics: readonly Diagnostic[],
  fixSummary?: FixSummary,
): string {
  const lines = diagnostics.map((d) => JSON.stringify(d));
  if (fixSummary) lines.push(JSON.stringify(fixSummary));
  return lines.join('\n');
}

function lineColToOffset(source: string, line: number, col: number): number {
  let curLine = 1;
  let idx = 0;
  while (curLine < line && idx < source.length) {
    if (source.charCodeAt(idx) === 10) curLine++;
    idx++;
  }
  return Math.min(source.length, idx + Math.max(0, col - 1));
}

/**
 * Safely applies only `applies === true` fixits for the given `file`.
 * Edits are sorted in reverse offset order so earlier line/col offsets remain valid.
 */
export function applyFixIts(
  source: string,
  fixits: readonly DiagnosticFixIt[],
  file: string,
): { source: string; summary: FixSummary } {
  const matching = fixits.filter((f) => f.file === file);
  const applicable = matching
    .filter((f) => f.applies)
    .map((f) => ({
      fix: f,
      offset: lineColToOffset(source, f.line, f.col),
    }))
    .sort((a, b) => b.offset - a.offset);

  let next = source;
  let applied = 0;
  for (const { fix, offset } of applicable) {
    next = next.slice(0, offset) + fix.text + next.slice(offset + Math.max(0, fix.len));
    applied++;
  }

  const skipped = matching.length - applied;
  return {
    source: next,
    summary: {
      kind: 'fix_summary',
      applied,
      skipped,
      text: `applied ${applied} fixit(s), skipped ${skipped} ambiguous fixit(s)`,
    },
  };
}
