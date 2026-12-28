/* SPDX-License-Identifier: BSD-3-Clause */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPluginRegistry, definePlugin } from './plugins.mts';

describe('stealify/lang compile-time plugin registry', () => {
  it('ships built-in json (__load) and sql (__import) plugins with deterministic fingerprint', () => {
    const reg = createPluginRegistry();
    assert.equal(reg.fingerprint(), 'load:json|import:sql');

    const cfg = reg.run('json', '{"port":9090,"ok":true}', {
      sourceFile: 'app.json',
      targetName: 'AppCfg',
      constName: 'kAppCfg',
    });
    assert.equal(cfg.ok, true);
    assert.ok(cfg.code.includes('typedef struct AppCfg {'));
    assert.ok(cfg.code.includes('9090LL'));

    const sql = reg.run('sql', 'CREATE TABLE items (id INTEGER, label TEXT);', {
      sourceFile: 'schema.sql',
    });
    assert.equal(sql.ok, true);
    assert.ok(sql.code.includes('typedef struct items_row {'));
  });

  it('registers custom literal plugin without rebuilding any compiler', () => {
    const reg = createPluginRegistry({ includeBuiltins: false });
    reg.register(
      definePlugin({
        name: 'si',
        kind: 'literal',
        lower(input, ctx) {
          const m = /^(\d+)(ms|s)$/.exec(input.trim());
          if (!m) {
            return {
              ok: false,
              code: '',
              diagnostics: [
                {
                  kind: 'diagnostic',
                  severity: 'error',
                  file: ctx.sourceFile,
                  line: ctx.line ?? 1,
                  col: ctx.col ?? 1,
                  message: `Invalid SI duration literal "${input}"`,
                  notes: [],
                  fixits: [],
                },
              ],
            };
          }
          const ms = m[2] === 's' ? Number(m[1]) * 1000 : Number(m[1]);
          return { ok: true, code: `UINT64_C(${ms})`, diagnostics: [] };
        },
      }),
    );

    assert.equal(reg.fingerprint(), 'literal:si');
    assert.equal(reg.run('si', '5s', { sourceFile: 'main.c' }).code, 'UINT64_C(5000)');

    const bad = reg.run('si', '5px', { sourceFile: 'main.c', line: 12, col: 4 });
    assert.equal(bad.ok, false);
    assert.equal(bad.diagnostics[0].file, 'main.c');
    assert.equal(bad.diagnostics[0].line, 12);

    const missing = reg.run('nope', '', { sourceFile: 'main.c', line: 3, col: 1 });
    assert.equal(missing.ok, false);
    assert.match(missing.diagnostics[0].message, /Unknown compile-time plugin "nope"/);
  });
});
