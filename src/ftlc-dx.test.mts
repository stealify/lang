/* SPDX-License-Identifier: BSD-3-Clause */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyFixIts,
  formatDiagnosticsJsonl,
  parseCompilerDiagnostics,
} from './diagnostics.mts';
import { lowerJsonToC11, lowerSqlSchemaToC11 } from './compile-time-data.mts';
import { buildDiffOptCommands, compareOptOutputs } from './diff-opt.mts';

describe('FTLC-inspired DX modules for stealify/lang', () => {
  it('parses GCC/Clang diagnostics into JSONL and applies only safe fixits', () => {
    const stderr = [
      "app.c:3:5: error: use of undeclared identifier 'prinft' [-Wimplicit-function-declaration]",
      'app.c:3:5: note: did you mean printf?',
      'app.c:8:12: warning: unused variable x [-Wunused-variable]',
    ].join('\n');

    const diags = parseCompilerDiagnostics(stderr);
    assert.equal(diags.length, 2);
    assert.equal(diags[0].severity, 'error');
    assert.equal(diags[0].flag, '-Wimplicit-function-declaration');
    assert.equal(diags[0].notes.length, 1);

    const src = 'int main() {\n  return 0;\n  prinft("hi");\n}\n';
    const fixed = applyFixIts(
      src,
      [
        { file: 'app.c', line: 3, col: 3, len: 6, text: 'printf', applies: true },
        { file: 'app.c', line: 2, col: 3, len: 6, text: 'return', applies: false },
      ],
      'app.c',
    );
    assert.ok(fixed.source.includes('printf("hi");'));
    assert.equal(fixed.summary.applied, 1);
    assert.equal(fixed.summary.skipped, 1);

    const jsonl = formatDiagnosticsJsonl(diags, fixed.summary);
    const lines = jsonl.split('\n').map((l) => JSON.parse(l) as { kind: string });
    assert.equal(lines.length, 3);
    assert.equal(lines[2].kind, 'fix_summary');
  });

  it('lowers JSON and SQL CREATE TABLE schemas into zero-runtime-cost C11 structs', () => {
    const cfg = lowerJsonToC11(
      'AppConfig',
      'kConfig',
      '{"name":"osmium","port":8080,"tls":true,"ratio":0.5}',
      'config.json',
    );
    assert.equal(cfg.ok, true);
    assert.ok(cfg.code.includes('const char *name;'));
    assert.ok(cfg.code.includes('int64_t port;'));
    assert.ok(cfg.code.includes('bool tls;'));
    assert.ok(cfg.code.includes('double ratio;'));
    assert.ok(cfg.code.includes('8080LL'));

    const bad = lowerJsonToC11('Bad', 'kBad', '{broken', 'bad.json');
    assert.equal(bad.ok, false);
    assert.equal(bad.diagnostics[0].file, 'bad.json');

    const sql = lowerSqlSchemaToC11(
      'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, score REAL, active BOOLEAN, avatar BLOB);',
      'schema.sql',
    );
    assert.equal(sql.ok, true);
    assert.ok(sql.code.includes('typedef struct users_row {'));
    assert.ok(sql.code.includes('int64_t id;'));
    assert.ok(sql.code.includes('const char *email;'));
    assert.ok(sql.code.includes('double score;'));
    assert.ok(sql.code.includes('bool active;'));
    assert.ok(sql.code.includes('const uint8_t *avatar_data;'));
  });

  it('diff-opt oracle detects -O0 vs -O3 divergence and emits compile commands', () => {
    const same = compareOptOutputs(
      { exitCode: 0, stdout: '42\n', stderr: '' },
      { exitCode: 0, stdout: '42\n', stderr: '' },
    );
    assert.equal(same.ok, true);
    assert.equal(same.diverged, false);

    const ub = compareOptOutputs(
      { exitCode: 0, stdout: '42\n', stderr: '' },
      { exitCode: 0, stdout: '0\n', stderr: '' },
    );
    assert.equal(ub.ok, false);
    assert.equal(ub.diverged, true);
    assert.match(ub.reasons[0], /stdout diverged/);

    const cmds = buildDiffOptCommands('clang', 'gen.c', 'out', { exeExt: '.exe' });
    assert.ok(cmds.unoptCompile.includes('-O0'));
    assert.ok(cmds.optCompile.includes('-O3'));
    assert.equal(cmds.unoptBinary, 'out/diffopt-O0.exe');
    assert.equal(cmds.optBinary, 'out/diffopt-O3.exe');
  });
});
