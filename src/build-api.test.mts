/* SPDX-License-Identifier: BSD-3-Clause */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { defineBuild } from './build-api.mts';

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
});
