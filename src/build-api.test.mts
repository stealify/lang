/* SPDX-License-Identifier: BSD-3-Clause */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { defineBuild, stealifyModule } from './build-api.mts';

describe('stealify/lang — defineBuild + runMain (Native C++20 b8g-lo-abi.h)', () => {
  it('compiles a 4-symbol C++20 b8g-lo-abi.h module to both loadable shared lib and native executable', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'stealify-lang-build-'));
    try {
      const mod = defineBuild({
        name: 'b8g-probe-cpp20',
        lang: 'cpp20',
        outDir: tmp,
        emitSource: () => [
          '#include "b8g-lo-abi.h"',
          '#include <cstdint>',
          '#include <cstdio>',
          '#include <string_view>',
          '',
          'namespace {',
          'alignas(64) uint64_t g_acc = 0;',
          'const b8g_lo_info_t kInfo = { B8G_LO_ABI_MAGIC, B8G_LO_ABI_VER, 1u, 64u, "b8g-probe-cpp20", "oci://stealify/probe" };',
          '}',
          '',
          'extern "C" {',
          'B8G_LO_EXPORT const b8g_lo_info_t *b8g_mod_info(void) { return &kInfo; }',
          'B8G_LO_EXPORT int32_t b8g_mod_init(void *arena, uint64_t bytes) {',
          '  if (!arena || bytes < 64u) return -1;',
          '  g_acc = 40u;',
          '  return 0;',
          '}',
          'B8G_LO_EXPORT int64_t b8g_mod_step(uint32_t op, uint64_t arg) {',
          '  if (op == 1u) { g_acc += arg; return static_cast<int64_t>(g_acc); }',
          '  return -1;',
          '}',
          'B8G_LO_EXPORT void b8g_mod_close(void) { g_acc = 0; }',
          '}',
          '',
          '#ifndef B8G_SHARED',
          'int main() {',
          '  alignas(64) uint8_t arena[64]{};',
          '  const auto *info = b8g_mod_info();',
          '  if (info->magic != B8G_LO_ABI_MAGIC) return 1;',
          '  if (b8g_mod_init(arena, sizeof(arena)) != 0) return 2;',
          '  const auto r = b8g_mod_step(1u, 2u);',
          '  std::string_view name(info->name);',
          '  b8g_mod_close();',
          '  if (r != 42 || name != "b8g-probe-cpp20") return 3;',
          '  std::printf("[b8g-probe-cpp20] PASS result=%lld\\n", static_cast<long long>(r));',
          '  return 0;',
          '}',
          '#endif',
          '',
        ].join('\n'),
      });

      const shared = mod.buildShared();
      assert.equal(existsSync(shared.outPath), true);
      assert.ok(shared.bytes > 0);
      assert.ok(shared.semver.startsWith('0.0.0-1+'));

      const { artifact, stdout } = mod.runNativeSelftest();
      assert.equal(existsSync(artifact.outPath), true);
      assert.ok(stdout.includes('[b8g-probe-cpp20] PASS result=42'));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('stealifyModule() without runMain builds a pure lib with auto-generated ops; with runMain builds an executable', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'stealify-mod-'));
    try {
      // 1. Pure library (no runMain)
      const lib = stealifyModule({
        name: 'b8g-pure-lib',
        arenaBytes: 64,
        outDir: tmp,
        methods: {
          doubleNum: { arg: 'num', body: 'return static_cast<int64_t>(arg * 2u);' },
          strLen: { arg: 'str', body: 'return static_cast<int64_t>(std::string_view(arg).size());' },
        },
      });
      assert.equal(lib.isExecutable, false);
      assert.deepEqual(lib.ops, {
        doubleNum: { op: 1, kind: 'num' },
        strLen: { op: 2, kind: 'str' },
      });
      const shared = lib.buildShared();
      assert.equal(existsSync(shared.outPath), true);

      // 2. Executable script (with runMain)
      const app = stealifyModule({
        name: 'b8g-exec-app',
        arenaBytes: 64,
        outDir: tmp,
        methods: {
          addTen: { arg: 'num', body: 'return static_cast<int64_t>(arg + 10u);' },
        },
        runMain: `
          alignas(64) uint8_t arena[64]{};
          if (b8g_mod_init(arena, sizeof(arena)) != 0) return 1;
          auto r = b8g_mod_step(1, 32);
          b8g_mod_close();
          if (r != 42) return 2;
          std::printf("[b8g-exec-app] PASS r=%lld\\n", static_cast<long long>(r));
          return 0;
        `,
      });
      assert.equal(app.isExecutable, true);
      const { stdout } = app.runNativeSelftest();
      assert.ok(stdout.includes('[b8g-exec-app] PASS r=42'));

      // 3. External my.h + my.cpp folder ingestion via extraIncludeDirs
      writeFileSync(join(tmp, 'my.h'), '#pragma once\n#include <cstdint>\nint64_t my_check(const char *s);\n', 'utf8');
      writeFileSync(
        join(tmp, 'my.cpp'),
        '#include "my.h"\n#include <string_view>\nint64_t my_check(const char *s) { return std::string_view(s) == "hello" ? 200 : 404; }\n',
        'utf8',
      );
      const extMod = stealifyModule({
        name: 'my-project',
        arenaBytes: 64,
        extraIncludeDirs: [tmp],
        outDir: tmp,
        preamble: '#include "my.cpp"',
        methods: {
          check: { arg: 'str', body: 'return my_check(arg);' },
        },
        runMain: 'return (my_check("hello") == 200 && my_check("nope") == 404) ? 0 : 1;',
      });
      const extShared = extMod.buildShared();
      assert.equal(existsSync(extShared.outPath), true);
      extMod.runNativeSelftest();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
