# StealifyLang Language Specification v1.0

<!-- DOC-STATIC-CORPUS -->

> **Version:** 1.0.0  
> **Target Runtimes:** B8G Microkernel (on **Sectium**), `b8g-shell`, `b8g-container`, OCI v1.1 Containers, Linux Initramfs (PID 1), Bare-Metal Windows NT, Web WASI Preview 1 & 2, Node.js 22+/26+ (`--experimental-strip-types`)  
> **Multi-File Reference Docs:** [`docs/stealifylang/README.md`](docs/stealifylang/README.md) | **Status & Discrepancies:** [`docs/stealifylang/07-implementation-status-and-discrepancies.md`](docs/stealifylang/07-implementation-status-and-discrepancies.md)

> **Canonical Stack Position (`Sectium` · `B8G` · `StealifyLang`):**
> **StealifyLang** is the **algebraic universal language helper & compiler frontend** for the **`B8G` + `Sectium`** stack.
> **`Sectium`** provides the open-source BSD-3 Chromium-derived core engine & main dependency (`0` closed Google/Microsoft DLLs), while **`B8G`** provides the OS/ABI runtime, zero-copy `B8G_ARENA_V1`, strangler-fig shims, and CAS toolchains running on top of `Sectium`.

---

## Document Conventions and Status Legend

**Status:** `[IMPLEMENTED]` (canonical documentation status taxonomy)

Every section and specification table carries an explicit implementation status badge verified against the `e:\awesome-os` workspace:

- **`[IMPLEMENTED]`** — Verified in repository source files and exercised by runnable tests or CLI commands.
- **`[PARTIAL]`** — Core building blocks or a subset exist; full specification contract, runtime wiring, or enforcement is incomplete.
- **`[PROPOSED / UNIMPLEMENTED]`** — Language or runtime design specification only; no parser, compiler transform, or supervisor implementation exists in the codebase yet.
- **`[MIXED]`** — Overview section containing both implemented subsystems and proposed design contracts (individual subsections carry exact badges).

---

## 1. Introduction and Core Philosophy

**Status:** `[MIXED]`

**StealifyLang** is a physical-memory-first, container-native superset of TypeScript. Retaining strict lexical erasability (`erasableSyntaxOnly: true`), StealifyLang replaces traditional abstract compiler pipelines (AST lowering, downleveling polyfills, decorator reflection bloat, and tracing-GC heap abstractions) with direct **physical memory contracts**, **constant-time capability lattices**, and **declarative container lifecycles**.

Deep-dive reference: [`docs/stealifylang/01-syntax-and-directives.md`](docs/stealifylang/01-syntax-and-directives.md).

### 1.1 Core Axioms

**Status:** `[MIXED]`

1. **Physical Memory over Abstract Syntax Trees (`[IMPLEMENTED]` / `[PARTIAL]`):**
   Borrow checking, ownership transfer, allocator lifetimes, and trait dispatch map directly onto atomic leases, 64-byte cache-isolated ring buffers, and linear memory arenas over `SharedArrayBuffer` (`B8G_ARENA_V1`) and `UniversalABI`.
2. **Container Lifecycles as First-Class Language Primitives (`[PROPOSED / UNIMPLEMENTED]` with `[PARTIAL]` primitives):**
   Kubernetes (`k8s`) container lifecycle probes and hooks (`init`, `postStart`, `readiness`, `liveness`, `preStop`, `dispose`) are modeled as component methods rather than external orchestrator YAML alone.
3. **Zero Ambient Authority (`[IMPLEMENTED]` with `[PARTIAL]` WASI enforcement):**
   Execution isolates possess no implicit global authority over host filesystems or networks; system operations require explicit unforgeable `CapabilityToken` descriptors verified by a capability fabric.
4. **Resilient Control-Flow Boundaries (`[PROPOSED / UNIMPLEMENTED]` vs `[IMPLEMENTED]` Kast LIFO `@defer`):**
   Lazy chunk loading, core-pinned isolation, hydration, memoization, and scope cleanup are declaratively partitioned via `@defer`, `@placeholder`, `@loading`, `@error`, `@hydrate`, `@isolate`, `@disposable`, and `@memo`.
5. **Zero Node Packaging and Direct-Source Lookup (`[PROPOSED / UNIMPLEMENTED]` vs `[IMPLEMENTED]` Neumann Compatibility):**
   Canonical StealifyLang avoids Node.js `package.json` manifests, `node_modules/` directories, and central registry publishing in total (neither npm nor Wasmer publishing is intended or needed). Dependencies resolve from direct source URLs (such as GitHub repositories or `.b8p` CAS packs) via the **Stealify install-if-missing algorithm on lookup** (`[PROPOSED / UNIMPLEMENTED]`), cleanly separated from Neumann-OS backward-compatibility wrappers (`@awesome-os/b8g-pm`, workspace `package.json` files, and `bin-shim` `pnpm`/`npm` shims).

### 1.2 Erasable TypeScript Subset and Toolchain

**Status:** `[IMPLEMENTED]` / `[PARTIAL]`

StealifyLang source files MUST adhere to `erasableSyntaxOnly: true` so they run unmodified under Node `--experimental-strip-types`, [`stripTypeScript`](repository/wasi-host-implementations/src/engine/b8g-engine.mts), or direct ESNext emission:

- **Workspace `tsconfig.json` Contract ([`tsconfig.json:3-16`](tsconfig.json)):** `"target": "ESNext"`, `"module": "preserve"`, `"moduleResolution": "bundler"`, `"noEmit": true`, `"erasableSyntaxOnly": true`, `"allowImportingTsExtensions": true`, `"isolatedModules": true`, `"strict": true`, `"types": ["node"]`. *(Adoption is `[PARTIAL]` in [`repository/stealify-lang/tsconfig.json`](repository/stealify-lang/tsconfig.json) and `packages/@awesome-os/stealifylang-cli/`, which lacks a local `tsconfig.json`.)*
- **Six Compiler Checks ([`Apps/typescript-tools/src/compiler/checker.ts`](Apps/typescript-tools/src/compiler/checker.ts), [`commandLineParser.ts`](Apps/typescript-tools/src/compiler/commandLineParser.ts)):** Rejects angle-bracket `<T>expr` assertions (`:38073`), constructor parameter properties (`:42001`), non-ambient `enum` (`:48054`), non-ambient instantiated `namespace` (`:48192`), `import x = require(...)` (`:48716`), and `export =` (`:48860`). [`rule-erasable-syntax.mts`](.project-rules/rule-erasable-syntax.mts) enforces parameter properties, `enum`, and `namespace` statically; `B8G108` and `--experimental-strip-types` forbid legacy reflection/decorator runtime tax.
- **`stealify-config.{ts,mts}` Discovery ([`program.ts:328-342`](Apps/typescript-tools/src/compiler/program.ts), [`stealifyLoader.ts`](Apps/typescript-tools/src/compiler/stealifyLoader.ts)):** Resolves `stealify-config.mts` then `stealify-config.ts` prior to `tsconfig.json`, supporting `builtinLoaders` (`raw`, `json`, `wasm`, `worker`, `css`). *(Note: `Apps/typescript-tools/test/stealify-*.test.mjs` — 4 files / 6 reported test cases — currently fail `0/6 pass` due to ESM `"type": "module"` vs CJS `lib/typescript.js`.)*
- **Zero-AST Index, Chunker, Block CAS, and Linter:**
  - Zero-AST indexing: `createStealifyProjectIndex`, `computeInterfaceHash(sourceCode)`, and `createStealifyResolver(options)` in intact canonical [`stealify.mts`](packages/@awesome-os/b8g/lib/stealify/stealify.mts) (`:377` brace intact; `createStealifyResolver` at `:607` only); sibling [`stealifyIndex.ts`](Apps/typescript-tools/src/compiler/stealifyIndex.ts) (`[PARTIAL]` / broken copy) currently has a `:381` missing-brace syntax defect leaving `extractModuleSymbols` (`:178`) unclosed across `:401-606` (see [`07-implementation-status-and-discrepancies.md` §3](docs/stealifylang/07-implementation-status-and-discrepancies.md#3-cross-package-divergences-and-runtime-gaps)).
  - **Zero-`package.json` Lookup vs. Neumann Compatibility:** `createStealifyResolver` ([`stealify.mts:607-827`](packages/@awesome-os/b8g/lib/stealify/stealify.mts)) and `with { loader: "..." }` ([`stealifyLoader.ts`](Apps/typescript-tools/src/compiler/stealifyLoader.ts), [`spec/proposal-import-attribute-loader.md`](spec/proposal-import-attribute-loader.md)) resolve workspace, relative, and `COMPONENT::` specifiers without crawling `package.json` or `node_modules/`. Automatic remote **Stealify install-if-missing on lookup** for direct GitHub/source URLs is `[PROPOSED / UNIMPLEMENTED]` (`resolvePathToDisk` returns `null` at `:761`). Local `package.json` manifests and `stealifylang pnpm` (`cli.mts:58,394`, with `runCheck` skipping bare specifiers at `:202`) exist solely as Neumann-OS backward-compatibility layers.
  - `stealifylang` CLI ([`cli.mts`](packages/@awesome-os/stealifylang-cli/cli.mts)): `check` (validates relative imports + Block CAS, skipping `verifyStealifyTypes`), `chunk` (`SubexponentialChunker` BFS + greedy bin-packing heuristic in [`subexponential-chunker.mts`](packages/@awesome-os/stealifylang-cli/subexponential-chunker.mts)), `container`, `oci`, `cloud`, `run`, `test`, `tsc`, `pnpm` *(Neumann-OS compat)*, `shell`.
  - Block CAS: `sliceTsJsSource` & `BlockCasStore` ([`b8g-block-cas.mts`](packages/@awesome-os/stealifylang-cli/b8g-block-cas.mts)); writes runtime-generated cache files `.stealify/check-cas.json` and `.stealify/lint-cas.json` (absent on a clean checkout until `stealifylang check` or `stealify-lint` runs).
  - `stealify-lint` ([`audit-rules.mts`](packages/@awesome-os/stealifylang-cli/audit-rules.mts), [`lint-cli.mts`](packages/@awesome-os/stealifylang-cli/lint-cli.mts)): Enforces `B8G001`–`B8G011` and `B8G101`–`B8G120` with `--json`, `--sarif`, `--fix`, and `--stdio` LSP mode.
  - `@oblivious` / `CTValue` Constant-Time Lattice & RAM Composition: [`ct-lattice.ts`](packages/@awesome-os/stealifylang-cli/ct-lattice.ts), [`ts-on-stealify.mts`](packages/@awesome-os/stealifylang-cli/ts-on-stealify.mts), and [`ram-composition.mts`](packages/@awesome-os/stealifylang-cli/ram-composition.mts) (`STLF_RAM_MAGIC = 0x464c5453`, `RAM_CODE_SLAB_OFFSET = 0x1000`, `toUefiPe32PlusImage`).

---

## 2. Syntax Version Tagging and Directive Prologues

**Status:** `[PROPOSED / UNIMPLEMENTED]` (for file-level prologue & `.stealify` extension; `[IMPLEMENTED]` for Section 2.5 `@`-template/JSDoc directives)

StealifyLang execution modes are intended to be decoupled from file extensions (`.mts`, `.ts`, `.js` `[IMPLEMENTED]`; `.stealify` `[PROPOSED / UNIMPLEMENTED]` — currently only used as `.stealify/*-cas.json` cache directories). Runtimes identify opted-in modules in $O(1)$ time via an ECMAScript-compliant **Directive Prologue**:

```typescript
"use stealifylang:1.0 <features>";
```

Deep-dive reference: [`docs/stealifylang/01-syntax-and-directives.md` (Section 5)](docs/stealifylang/01-syntax-and-directives.md#5-directive-prologues-and-extension-status).

### 2.1 Directive Prologue Grammar

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```ebnf
DirectivePrologue   ::= Quote 'use stealifylang:' Version (' ' FeatureList)? Quote ';'
Quote               ::= '"' | "'"
Version             ::= [0-9]+ '.' [0-9]+ ('.' [0-9]+)?
FeatureList         ::= Feature (',' Feature)*
Feature             ::= 'control-flow' | 'lifecycle' | 'arena' | 'microabi' | 'cas' | 'all'
```

### 2.2 Feature Tags and Semantics

**Status:** `[PROPOSED / UNIMPLEMENTED]`

| Feature Tag | Capability Activated | Default Action if Omitted |
| :--- | :--- | :--- |
| `control-flow` | Enables `@defer`, `@placeholder`, `@loading`, `@error`, `@hydrate`, `@isolate`, `@disposable`, `@memo` syntax. | Rejected or evaluated as syntax error. |
| `lifecycle` | Enables container lifecycle supervisor (`init`, `postStart`, `readiness`, `liveness`, `preStop`, `dispose`). | Component executed as a single-pass module. |
| `arena` | Injects `B8G_ARENA_V1` linear allocator views and atomic lease primitives into scope. | Standard JS heap memory only. |
| `microabi` | Enables direct WASI Preview 1 & 2 and OS MicroABI syscall dispatch. | Sandboxed web execution. |
| `cas` | Activates sub-module declaration Block CAS slicing and `.stealify/*-cas.json` incremental verification. | Standard whole-file audit/check. |
| `all` | Enables complete StealifyLang microkernel superset capabilities. | Standard sandbox. |

### 2.3 Strict Mode Precedence and Fallback

**Status:** `[PROPOSED / UNIMPLEMENTED]`

- **ECMAScript Prologue Rules:** ES Modules (`.mts`, `.mjs`, `"type": "module"`) are implicitly strict. In script targets, `"use strict";` and `"use stealifylang:1.0 ...";` may appear in either order within the leading directive prologue before the first non-directive statement.
- **Duplicate / Late Directives:** A second `"use stealifylang:..."` directive in the same module is rejected as invalid; a `"use stealifylang:..."` literal after an executable statement is treated as an inert JS string expression.

### 2.4 Shebang and Reference Pragmas

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```typescript
#!/usr/bin/env stealifylang
"use stealifylang:1.0 control-flow,lifecycle,arena";
/// <reference lang="stealifylang" version="1.0" />
```

### 2.5 Implemented Template and JSDoc Directives

**Status:** `[IMPLEMENTED]`

While top-level file prologues remain proposed, `@`-prefixed directives are implemented inside two scoped DSLs:

- **Zero-AST Tagged Templates & `KastABICompiler` ([`universal-abi-microkernel.mts:1120-1460`](packages/@awesome-os/stealifylang-cli/universal-abi-microkernel.mts)):** `ks` / `bin` / `compileTemplatePlan` scan `@context(`, `@current(`, `@defer(`, `@lock(`, `@write(`, `@flush(`, `@call(`; `KastABICompiler.compileSnippet` compiles `@oblivious`, `@context`, `@current`, `@defer`, `@lock`, `@reg`, and `write_str` into `SharedArrayBuffer` opcodes for `KastBytecodeVM` and [`universal_abi_baremetal.h`](packages/@awesome-os/stealifylang-cli/universal_abi_baremetal.h).
- **JSDoc RAM-Composition Annotations ([`ts-on-stealify.mts:134-151`](packages/@awesome-os/stealifylang-cli/ts-on-stealify.mts)):** `scanTypeScriptForRamComposition` parses `@oblivious`, `@capability`, `@specifier`, and `@capMask` tags on `function` declarations.

---

## 3. Physical Memory Primitives and the Zero-AST Layer

**Status:** `[IMPLEMENTED]` (with `[PARTIAL]` JS backoff spin and C bare-metal parity caveats)

StealifyLang maps systems abstractions directly onto contiguous `SharedArrayBuffer` and `WebAssembly.Memory` structures:

| Systems Concept | StealifyLang Physical Implementation | Verified Source |
| :--- | :--- | :--- |
| Borrow Checker (`&T` / `&mut T`) | 32-bit Atomic Lease bitfield (`0x80000000` W, `0x7FFFFFFF` R) | [`atomic-lease.mts`](repository/stealify-lang/components/atomic-lease/atomic-lease.mts), [`.hpp`](repository/stealify-lang/components/atomic-lease/atomic-lease.hpp) |
| Move Semantics (`move`, `drop`) | Zero-copy monotonic sequence handoff across 64B cache-strided rings | [`spsc-ring.mts`](repository/stealify-lang/components/spsc-ring/spsc-ring.mts), [`mpsc-ring.mts`](repository/stealify-lang/components/mpsc-ring/mpsc-ring.mts), [`mpmc-ring.mts`](repository/stealify-lang/components/mpmc-ring/mpmc-ring.mts) |
| Zig Allocators | Linear bump pointer with `mark()` / `resetToMark()` / `reset()` | [`arena-allocator.mts`](repository/stealify-lang/components/arena-allocator/arena-allocator.mts), [`.hpp`](repository/stealify-lang/components/arena-allocator/arena-allocator.hpp) |
| Virtual Traits (`vtable`) | `SliceDispatcher` fast-call jump table over `SoAColumnView` | [`slice-dispatch.mts`](repository/stealify-lang/components/slice-dispatch/slice-dispatch.mts), [`.hpp`](repository/stealify-lang/components/slice-dispatch/slice-dispatch.hpp) |
| Thread Synchronization | 4-tier `AdaptiveBackoff` (Pause -> Spin -> Yield -> OS Futex / `Atomics.wait`) — `[PARTIAL]` (JS `spin()` Tiers 3–4 are step-counter stubs) | [`backoff.mts`](repository/stealify-lang/components/backoff/backoff.mts), [`.hpp`](repository/stealify-lang/components/backoff/backoff.hpp) |

Deep-dive reference: [`docs/stealifylang/02-physical-memory-arena.md`](docs/stealifylang/02-physical-memory-arena.md).

### 3.1 B8G Arena V1 and SharedArrayBuffer Implementations

**Status:** `[IMPLEMENTED]`

Three linear memory arenas implement `B8G_ARENA_V1` semantics across the workspace:

1. **`B8gMemoryArena` ([`memory-arena.mts`](repository/wasi-host-implementations/src/core/memory-arena.mts)):** `WebAssembly.Memory`-backed (`B8G_ARENA_V1_MAGIC = 0x41524e31`, `B8G_PAGE_SIZE = 65536`), 256-byte header (`0x00` magic, `0x04` version `1`, `0x08` pages, `0x0C` bump cursor init `256`), `alloc(sizeBytes, align = 8)`, `reset(keepHeader = true)`. *(Caveat: `wasmMemory.grow()` does not re-bind cached `sab`/`uint8`/`uint32`/`view` fields.)*
2. **`B8GModelArena` ([`arena.mts`](repository/model-kalaschnikow-v0.1-pre.1/src/arena.mts)):** 512 MiB `SharedArrayBuffer` with `ARENA_MAGIC = 'B8G_ARENA_V1'` and `ARENA_ALIGNMENT = 64` for tensor buffers (`serializeToBinary()` / `deserialize()`).
3. **`ArenaBumpAllocatorJS` / `ArenaBumpAllocatorNative` ([`arena-allocator.mts`](repository/stealify-lang/components/arena-allocator/arena-allocator.mts), [`.hpp`](repository/stealify-lang/components/arena-allocator/arena-allocator.hpp)):** 64-byte header (`ARENA_HEAD_IDX = 0`, `ARENA_CAPACITY_IDX = 1`, `ARENA_BASE_IDX = 2`, `ARENA_MARK_IDX = 3`, `ARENA_DEFAULT_DATA_BASE = 64`), atomic CAS `alloc(size, alignment = 8)`, `mark()`, `resetToMark(savedMark)`, `reset()`.

### 3.2 The Atomic Lease Descriptor

**Status:** `[IMPLEMENTED]`

Exclusive write and shared read locks share a single 32-bit signed word in `SharedArrayBuffer`:

```
 31 30                                           0
+---+-------------------------------------------+
| W |            Shared Reader Count            |
+---+-------------------------------------------+
```

- **Bit 31 (`LEASE_WRITE_BIT = 0x80000000 | 0`):** Exclusive write lock.
- **Bits 0..30 (`LEASE_READER_MASK = 0x7FFFFFFF`):** Concurrent reader count (up to $2^{31} - 1$).
- **Verified API vs Conceptual Spec Aliases:**
  - `borrowShared` -> `AtomicLeaseJS.tryAcquireRead()` / `AtomicLeaseNative::try_acquire_read()`, `acquire_read()` (CAS `val -> val + 1` iff `(val & 0x80000000) === 0`).
  - `borrowExclusive` -> `AtomicLeaseJS.tryAcquireWrite()` / `AtomicLeaseNative::try_acquire_write()`, `acquire_write()` (CAS `0 -> 0x80000000`).
  - `release` -> Mode-split: `releaseRead()` / `release_read()` and `releaseWrite()` / `release_write()` with `Atomics.notify` / futex wake.

### 3.3 Lock-Free Ring Buffers and Cache Striding

**Status:** `[IMPLEMENTED]`

All lock-free ring buffers isolate header metadata, producer `head`, and consumer `tail` on separate 64-byte cache lines (`0x00`, `0x40`, `0x80`, data at `0xC0`):

```
Offset 0x00: [ Capacity (u32) ][ Mask (u32) ][ 56B Zero Pad (NO Flags in SPSC/MPSC/MPMC) ]
Offset 0x40: [ Head Ticket (Atomic Int32)    ][ 60B Pad .................................. ]
Offset 0x80: [ Tail Ticket (Atomic Int32)    ][ 60B Pad .................................. ]
Offset 0xC0: [ SPSC: 4B u32 offsets | MPSC/MPMC: 8B (turn: i32, offset: u32) | KPool: 64B  ]
```

- **SPSC (`SpscRingBufferJS` / `Native`):** 4-byte `uint32` offset slots; `byteSizeFor(cap) = 192 + cap * 4`.
- **MPSC (`MpscRingBufferJS` / `Native`):** 8-byte `(turn, offset)` slots; `byteSizeFor(cap) = 192 + cap * 8`.
- **MPMC (`MpmcRingBufferJS` / `Native`):** Vyukov dual-CAS 8-byte `(turn, offset)` slots; `byteSizeFor(cap) = 192 + cap * 8`.
- **KPool Telemetry (`KPoolLoggerJS` / `KPoolRingHeader`):** Places `dropped_packets` (`atomic u32`) at `0x08` and 64-byte `MetricPacket` structs at `0xC0+` (`192 + cap * 64`).

### 3.4 Adaptive Backoff SoA Slice Dispatch and UniversalABI

**Status:** `[IMPLEMENTED]` (`[PARTIAL]` in `AdaptiveBackoffJS.spin()` and C bare-metal parity)

- **`AdaptiveBackoff` (`backoff.{mts,hpp}`):** C++ implements all 4 tiers (`_mm_pause`/`yield` -> `this_thread::yield` -> `sleep_for(50µs)`) plus `futex_wait`/`futex_wake_*`; JS `AdaptiveBackoffJS` implements Tiers 1–2 busy pause and `Atomics.wait`/`notify` (`futexWait`/`futexWakeOne`/`futexWakeAll`), while Tiers 3–4 in `spin()` increment `step` without yielding (`[PARTIAL]`).
- **`SliceDispatcher` & `SoAColumnView` (`slice-dispatch.{mts,hpp}`):** Zero-allocation `FastCallKernel` dispatch over typed SoA columns.
- **`UniversalABI` (`universal-abi-microkernel.mts` & `universal_abi_baremetal.h`):** `ABI_MAGIC_VALUE = 0x42384741` (`'B8GA'`), `TOTAL_ARENA_BYTES = 123140` (`RING_OFFSET_BYTES = 106756` + `16384`). Includes `RcStr`, `OutputSync`, `@context`, LIFO `@defer`, `DisposableScopeGuard`, `KastABICompiler`, and `KastBytecodeVM`. *(Note: C `uabi_step_tick` inverts `HDR_RING_HEAD`/`HDR_RING_TAIL`, uses struct-local context/defer arrays, and omits `0x11` and `0x22` cases.)*

---

## 4. Kubernetes Container Lifecycle Primitives

**Status:** `[PROPOSED / UNIMPLEMENTED]` (backed by `[PARTIAL]` workspace primitives)

In StealifyLang, a component instance exposes standardized Kubernetes (`k8s`) lifecycle probes and teardown hooks executed by the host supervisor. Deep-dive reference: [`docs/stealifylang/03-container-lifecycle.md`](docs/stealifylang/03-container-lifecycle.md).

### 4.1 Lifecycle Method Signatures and StealifyContext

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```typescript
export interface StealifyContext {
  readonly instanceId: string;
  readonly vfs: {
    mountHostDirectory(hostDir: string, guestMountPoint: string, isReadonly?: boolean): void;
    exists(guestPath: string): boolean;
    readFile(guestPath: string): Uint8Array;
    writeFile(guestPath: string, data: Uint8Array | string): void;
    sync(): Promise<void> | void;
  };
  readonly arena: {
    allocateScratchpad(byteLength: number): number;
    isHealthy(): boolean;
    acquireLease(slice: Uint8Array): number;
    releaseLease(leaseId: number): void;
  };
  readonly telemetry: {
    readonly lastHeartbeatMs: number;
    emit(event: string, payload?: Record<string, unknown>): void;
  };
}

export interface StealifyContainerLifecycle {
  init?(ctx: StealifyContext): Promise<void> | void;
  postStart?(ctx: StealifyContext): void;
  readiness?(ctx: StealifyContext): boolean | Promise<boolean>;
  liveness?(ctx: StealifyContext): boolean;
  preStop?(ctx: StealifyContext): Promise<void> | void;
  dispose?(ctx: StealifyContext): void;
}
```

### 4.2 Lifecycle State Machine and Probe Semantics

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```mermaid
stateDiagram-v2
    [*] --> Init: load artifact
    Init --> PostStart: initContainers and VFS ready
    PostStart --> ReadinessCheck: isolate started
    ReadinessCheck --> Running: readiness() == true
    ReadinessCheck --> ReadinessCheck: readiness() == false
    Running --> Running: liveness() heartbeat
    Running --> HotReset: liveness() == false
    HotReset --> ReadinessCheck: O(1) Hot Snapshot reset
    Running --> PreStop: SIGTERM / drain / unmount
    PreStop --> Disposed: WAL commit and buffers flushed
    Disposed --> [*]: arena reclaimed in O(1)
```

- **`init(ctx)`:** Runs before ingress routing; mounts VFS paths, verifies schemas, and pre-allocates linear arenas.
- **`postStart(ctx)`:** Non-blocking post-isolate startup hook.
- **`readiness(ctx)`:** Traffic ingress gate; returning `false` queues or rejects fast-calls (`503`).
- **`liveness(ctx)`:** Periodic watchdog; failure triggers $O(1)$ rollback to the latest Hot Snapshot.
- **`preStop(ctx)`:** Graceful drain, write-buffer flush, and WAL (`journal.wal`) commit via `ctx.vfs.sync()`.
- **`dispose(ctx)`:** Final arena reclamation and VFS descriptor unlinking.

### 4.3 Lifecycle Example in StealifyLang

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```typescript
"use stealifylang:1.0 lifecycle,arena";

export default {
  id: "order-processing-service",

  async init(ctx: StealifyContext) {
    ctx.vfs.mountHostDirectory('/var/data/orders', '/data', false);
    ctx.arena.allocateScratchpad(16 * 1024 * 1024);
  },

  postStart(ctx: StealifyContext) {
    ctx.telemetry.emit('service.started', { id: ctx.instanceId });
  },

  readiness(ctx: StealifyContext): boolean {
    return ctx.vfs.exists('/data/journal.wal') && ctx.arena.isHealthy();
  },

  liveness(ctx: StealifyContext): boolean {
    return (Date.now() - ctx.telemetry.lastHeartbeatMs) < 5000;
  },

  async preStop(ctx: StealifyContext) {
    await ctx.vfs.sync();
  }
};
```

### 4.4 Codebase Ground Truth and Partial Primitives

**Status:** `[PARTIAL]`

| Proposed Lifecycle Capability | Partial Workspace Primitive | Verified Source |
| :--- | :--- | :--- |
| Pre-routing `init` | `ABIComponent.init(abi, token)` / `bootRing0Kernel` | [`packages/@awesome-os/b8g/src/boot.ts`](packages/@awesome-os/b8g/src/boot.ts) |
| Host VFS mount | `VirtualFileSystem.mountHostDirectory` / `LinuxVfs.mountHost` | [`virtual-fs.mts`](repository/wasi-host-implementations/src/core/virtual-fs.mts), [`linux-vfs.mts`](packages/@awesome-os/b8g-emcc/src/linux-vfs.mts) |
| Readiness signal | `SystemdInitSupervisor` (`READY=1`) & `handleVirtualRequest` (`503`) | [`systemd-t2-runner.mts`](packages/@awesome-os/b8g-emcc/src/systemd-t2-runner.mts), [`index.mts`](repository/b8g-cloud-platform/src/index.mts) |
| Heartbeat tracking | `Allocation.lastHeartbeat` *(not polled by watchdog)* | [`scheduler-core.mts`](repository/b8g-cloud-platform/src/scheduler-core.mts) |
| Hot Snapshot capture/restore | `v8_snapshot_capture_hot` / `v8_snapshot_branch` (`LOSNAP\x01\x00`) | [`v8_snapshot.h`](packages/@awesome-os/b8g/out/windows-x64/include/v8_snapshot.h) |
| Flush & scope cleanup | `OutputSync.flushOutputSync` / `DisposableScopeGuard` | [`universal-abi-microkernel.mts`](packages/@awesome-os/stealifylang-cli/universal-abi-microkernel.mts) |
| Session snapshot & CoW VFS | `OverlaySessionEngine.saveSession` / `createUnionVfsMount` | [`overlay-session-engine.mts`](repository/b8g-cloud-platform/src/overlay-session-engine.mts) |

---

## 5. Control-Flow and Lifecycle Block Primitives

**Status:** `[PROPOSED / UNIMPLEMENTED]` (except Section 5.4 `[IMPLEMENTED]` Kast LIFO `@defer`)

Deep-dive reference: [`docs/stealifylang/04-control-flow-blocks.md`](docs/stealifylang/04-control-flow-blocks.md).

### 5.1 Deferred Execution Block Grammar

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```ebnf
(* Whitespace and External ECMAScript/TypeScript Non-Terminals *)
WS               ::= [ \t\r\n]+
(* External ECMAScript/TypeScript productions: Expression, StatementList *)

DeferBlock       ::= '@defer' (WS? '(' WS? DeferTriggers WS? ')')? WS? Block
                     (WS? PlaceholderBlock)?
                     (WS? LoadingBlock)?
                     (WS? ErrorBlock)?

DeferTriggers    ::= Trigger (WS? ';' WS? Trigger)*
Trigger          ::= 'on' WS TriggerEvent
                   | 'when' WS Expression
                   | 'prefetch' WS 'on' WS PrefetchEvent
TriggerEvent     ::= 'idle' | 'viewport' | 'interaction' | 'timer' WS? '(' WS? Duration WS? ')'
PrefetchEvent    ::= 'idle' | 'viewport' | 'interaction' | 'timer' WS? '(' WS? Duration WS? ')'
Duration         ::= [0-9]+ ('ms' | 's')

PlaceholderBlock ::= '@placeholder' (WS? '(' WS? 'minimum' WS Duration WS? ')')? WS? Block
LoadingBlock     ::= '@loading' (WS? '(' WS? LoadingParams WS? ')')? WS? Block
LoadingParams    ::= 'after' WS Duration (WS? ',' WS? 'minimum' WS Duration)?
                   | 'minimum' WS Duration
ErrorBlock       ::= '@error' WS? Block
Block            ::= '{' StatementList '}'
```

*(Note: `Expression` and `StatementList` are external ECMAScript/TypeScript non-terminals.)*

### 5.2 Trigger and Companion Block Semantics

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```typescript
"use stealifylang:1.0 control-flow";

@defer (on viewport; prefetch on idle) {
  renderInteractiveMap(ctx.vfs.readFile('/maps/world.b8p'));
} @placeholder (minimum 150ms) {
  renderStaticMapPreview();
} @loading (after 50ms, minimum 200ms) {
  renderLoadingShimmer();
} @error {
  renderMapFallback("Failed to load map CAS slice");
}
```

- **`on idle` / `on viewport` / `on interaction` / `on timer(Duration)` / `when <Expression>`:** Primary activation triggers (logical OR when multiple triggers are present).
- **`prefetch on ...`:** Pre-maps the `.b8p` CAS slice into memory before the primary trigger fires.
- **State Machine & Hysteresis:** `@placeholder` renders immediately (held `>= minimum`); if resolution exceeds `@loading (after D1)`, `@loading` renders for at least `minimum D2`; `@error` isolates fetch, capability, or link faults.

### 5.3 Extended Lifecycle Blocks

**Status:** `[PROPOSED / UNIMPLEMENTED]`

```ebnf
(* Cross-references WS, Duration, Block from Section 5.1; Expression and StatementList are external ECMAScript/TypeScript non-terminals *)
Duration         ::= [0-9]+ ('ms' | 's')
Block            ::= '{' StatementList '}'

HydrateBlock     ::= '@hydrate' WS? '(' WS? 'from' ':' WS? Expression WS? ')' WS? Block
IsolateBlock     ::= '@isolate' WS? '(' WS? 'core' ':' WS? CoreTarget WS? ')' WS? Block
CoreTarget       ::= [0-9]+ | "'auto'" | '"auto"'
DisposableBlock  ::= '@disposable' WS? Block
MemoBlock        ::= '@memo' WS? '(' WS? 'key' ':' WS? Expression WS? ',' WS? 'ttl' ':' WS? Duration WS? ')' WS? Block
```

| Primitive | Semantics |
| :--- | :--- |
| **`@hydrate`** | Re-inflates linear memory directly from a Hot Snapshot without re-running cold initialization; falls back to block body on snapshot mismatch. |
| **`@isolate`** | Dispatches the block onto a dedicated hardware-pinned CPU core (`core: N` or `'auto'`) and isolated V8/WASI instance; exchanges data via `SharedArrayBuffer`/CAS. |
| **`@disposable`** | Guaranteed LIFO scope-exit cleanup on normal return, early exit, or throw (preserving chained exceptions via `SuppressedError`). |
| **`@memo`** | Memoizes output in linear CAS memory keyed by cryptographic hash of `key` and invalidated after `ttl`. |

### 5.4 Disambiguation with Implemented Kast LIFO Defer

**Status:** `[IMPLEMENTED]`

Inside [`universal-abi-microkernel.mts`](packages/@awesome-os/stealifylang-cli/universal-abi-microkernel.mts) and [`universal_abi_baremetal.h`](packages/@awesome-os/stealifylang-cli/universal_abi_baremetal.h), `@defer` already exists as **Zig/Kast-style LIFO scope-exit cleanup** (`UniversalABI.defer`, `ks`/`bin` `@defer(...)`, `KastABICompiler` `OP_DEFER_PUSH = 0x20` / `OP_DEFER_EXEC = 0x21`) alongside TC39 `using _ = abi.scopeGuard()` (`DisposableScopeGuard`). That implemented mechanism corresponds to proposed `@disposable { ... }`, **not** lazy `@defer (on ...)` loading.

---

## 6. Zero-Copy Component Architecture, Sections, Intersections, and Schema Router

**Status:** `[IMPLEMENTED]` (`[PARTIAL]` for `ComponentContainer` automatic SAB state storage)

StealifyLang integrates pure data-driven component schemas via [`@awesome-os/stealify-schema`](packages/@awesome-os/stealify-schema/README.md) conforming to [`spec/data-driven-component-schema.md`](spec/data-driven-component-schema.md) (`B8G-DDCS-1`). Deep-dive reference: [`docs/stealifylang/06-schema-and-components.md`](docs/stealifylang/06-schema-and-components.md).

### 6.1 Declarative Schema API (`defineComponent` & `defineSection`)

**Status:** `[IMPLEMENTED]`

In StealifyLang, data schemas are autonomous physical memory contracts. `defineSection` is the canonical monorepo alias for `defineComponent`, representing an isolated, single-responsibility memory slice (driver, storage, display, network, runtime, or telemetry):

```typescript
import { defineSection, f, p, type InferSection } from '@awesome-os/stealify-schema';

export const GpuDriverSection = defineSection({
  id: 'sec.driver.gpu',
  version: '1.0.0',
  layout: 'arena-aligned',
  storage: { engine: 'memory-arena', indexes: ['deviceId'] },
  fields: {
    deviceId: f.int32().primaryKey(),
    clockMhz: f.float64(),
    active: f.boolean(),
  },
  protocols: {
    sync: p.output('b8g-mesh', 'driver.gpu.telemetry'),
  },
});

export type GpuDriverState = InferSection<typeof GpuDriverSection>;
```

### 6.2 Sections and Intersections: Zero-Copy SAB Synchronization

**Status:** `[IMPLEMENTED]`

While **Sections** define discrete physical memory slices, **Intersections** (`defineIntersection`, `IntersectionDefinition`) define formal rendezvous points where multiple sections compose into unified execution domains (such as desktop shells, cloud routers, or developer studios):

1. **Schema & Protocol Composition**: Intersections aggregate all composing sections' field schemas and protocol bindings into a single composite layout.
2. **Zero-Copy Memory Synchronization**: Intersections manage shared memory arenas over `SharedArrayBuffer` (`B8G_ARENA_V1`), enabling instant cross-process/cross-thread state sharing without JSON serialization or GC overhead.
3. **Sub-Section Memory Slicing**: Intersections compute deterministic struct byte offsets for each section via `getSectionOffset()`, permitting thread-safe, isolated reads and writes to specific sections within the shared arena (`syncSectionToSab`, `syncSectionFromSab`).

```typescript
import { defineSection, defineIntersection, f, p, type InferIntersection } from '@awesome-os/stealify-schema';

// 1. Autonomous Sections
export const DisplaySection = defineSection({
  id: 'sec.display.surface',
  version: '1.0.0',
  layout: 'arena-aligned',
  fields: {
    width: f.int32(),
    height: f.int32(),
    refreshRate: f.float64(),
  },
  protocols: {
    vsync: p.output('b8g-mesh', 'display.vsync'),
  },
});

// 2. Composed Intersection Rendezvous Point
export const CompositorIntersection = defineIntersection({
  id: 'intersect.compositor.pipeline',
  version: '1.0.0',
  layout: 'arena-aligned',
  sections: [GpuDriverSection, DisplaySection],
  fields: {
    compositorEpoch: f.timestamp(),
  },
  protocols: {
    frameReady: p.output('b8g-mesh', 'compositor.frame-ready'),
  },
});

export type CompositorState = InferIntersection<typeof CompositorIntersection>;

// 3. Zero-Copy SharedArrayBuffer Synchronization
const sab = CompositorIntersection.createSabBuffer(1);
CompositorIntersection.syncToSab(initialState, sab, 0);

// 4. Fine-grained Section Slice Mutator (updates only DisplaySection bytes)
CompositorIntersection.syncSectionToSab(DisplaySection, { width: 3840, height: 2160, refreshRate: 144.0 }, sab, 0);
const currentDisplay = CompositorIntersection.syncSectionFromSab(DisplaySection, sab, 0);
```

### 6.3 BinaryArenaCodec StorageMapper and ProtocolRouter

**Status:** `[IMPLEMENTED]` / `[PARTIAL]`

- **`BinaryArenaCodec` (`binary-layout.mts`):** Computes deterministic struct offsets (`computeStructLayout`) and packs/unpacks `Uint8Array` / `DataView` slices in $O(1)$ without decorators. *(Note: `computeStructLayout` aligns structs to 4-byte or 8-byte boundaries even when `layout: 'arena-aligned'` is specified, not 64 bytes.)*
- **`ComponentContainer` (`component-container.mts`, `[PARTIAL]`):** Exposes `getCodec(def)` for zero-copy packing, while `set()`/`get()`/`mutate()` currently store JS objects in an in-memory `Map` using `JSON.parse(JSON.stringify(...))` cloning.
- **`ProtocolRouter` (`protocol-adapters.mts`) & `StorageMapper` (`storage-mappers.mts`):** Supports `grpc`, `kafka`, `nats`, `udp`, `websocket`, `amqp`, `http`, `b8g-mesh` channels and generates PostgreSQL, TimescaleDB, SQLite, and Redis schemas.

---

## 7. Universal MicroABI and Capability Fabric

**Status:** `[IMPLEMENTED]` (with `[PARTIAL]` non-enforcement in WASI `B8gEngine` / `VirtualFileSystem`)

Deep-dive reference: [`docs/stealifylang/05-microkernel-abi-and-formats.md`](docs/stealifylang/05-microkernel-abi-and-formats.md).

### 7.1 Capability Token and Fabric Verification

**Status:** `[IMPLEMENTED]` / `[PARTIAL]`

Zero implementations expose a `.verify()` method on `CapabilityToken`; all tokens are verified externally by a fabric or lattice guard:

```typescript
import { CapabilityFabric } from './repository/wasi-host-implementations/src/core/capability-tokens.mts';
import type { CapabilityToken } from './repository/wasi-host-implementations/src/types.mts';

export function writeLog(fabric: CapabilityFabric, token: CapabilityToken, path: string, data: string): void {
  if (!fabric.checkAccess(token, 'vfs:write', path)) {
    throw new Error('Access Denied: Missing capability token for ' + path);
  }
}
```

- **Four Implementations:**
  1. [`CapabilityFabric`](repository/wasi-host-implementations/src/core/capability-tokens.mts) (`issueToken`, `verifyToken`, `checkAccess`; `[PARTIAL]`: uses 32-bit polynomial hash and is not yet enforced inside `B8gEngine` / `VirtualFileSystem`).
  2. [`SecuredUniversalABIImpl`](packages/@awesome-os/b8g/src/abi-dispatcher.ts) (`mint*Capability`, `verifyToken` via 32-byte `crypto.getRandomValues` + `constantTimeEqual`, `hasCapability`, `revokeCapability`).
  3. [`ArenaCapabilityFabric`](packages/@awesome-os/b8g-emcc/src/arena-capability.mts) (`delegateArena`, `linkArena`, `isValid`, `revokeArena`, `rotateEpoch` with `0b001`/`0b010`/`0b100` R/W/X permissions).
  4. [`ct-lattice.ts`](packages/@awesome-os/stealifylang-cli/ct-lattice.ts) (`createCapabilityToken`, `assertConstantTimeFlow`, `ObliviousSabArena.lookup`).

### 7.2 MicroABI Support Matrix

**Status:** `[IMPLEMENTED]`

| Target ABI | Dispatch Surface | Verified Source |
| :--- | :--- | :--- |
| **`wasi_snapshot_preview1`** | 20 POSIX-compatible WASI syscalls (`fd_read`, `fd_write`, `clock_time_get`, `environ_get`, `path_open`, etc.) | [`wasi-preview1.mts`](repository/wasi-host-implementations/src/core/wasi-preview1.mts) |
| **WASI 0.2 Component Model** | `wasi:cli/{environment,exit}@0.2.0`, `wasi:clocks/{wall-clock,monotonic-clock}@0.2.0`, `wasi:io/streams@0.2.0`, `wasi:random/random@0.2.0` | [`wasi-preview2.mts`](repository/wasi-host-implementations/src/core/wasi-preview2.mts) |
| **Win32 MicroABI (`b8g_windows_microabi`)** | `get_screen_metrics`, `query_performance_counter`, `enable_virtual_terminal` | [`windows-native-host.mts`](repository/wasi-host-implementations/src/compat-windows-nativ/windows-native-host.mts) |
| **Linux PID 1 / Darwin POSIX** | `b8g_linux_syscalls` (`epoll_*`, `eventfd`, `pivot_root`) & `b8g_darwin_mach` (`mach_absolute_time`, `kqueue`) | [`posix-native-host.mts`](repository/wasi-host-implementations/src/compat-posix-nativ/posix-native-host.mts) |
| **WinterCG & Web OPFS** | `WintercgWasiHost` (`node`, `deno`, `bun`, `workerd`) & `WebNativeHost` (`initOpfs`, `runWasm`) | [`wintercg-wasi-host.mts`](repository/wasi-host-implementations/src/compat-wintercg/wintercg-wasi-host.mts), [`web-native-host.mts`](repository/wasi-host-implementations/src/web/web-native-host.mts) |
| **UniversalKernel & Bare-Metal C** | `UniversalKernel` (`ArenaCapabilityFabric`, `LinuxVfs`, `VirtioNetFrameDriver`) & `universal_abi_baremetal.h` | [`b8g-kernel-api.mts`](packages/@awesome-os/b8g-emcc/src/b8g-kernel-api.mts), [`universal_abi_baremetal.h`](packages/@awesome-os/stealifylang-cli/universal_abi_baremetal.h) |

---

## 8. Distribution and Compilation Targets

**Status:** `[IMPLEMENTED]` (with cross-package format divergences and CLI caveats)

```
+----------------------------------------------------------------------------+
|                    StealifyLang Distribution Pipeline                      |
+----------------------------------------------------------------------------+
|  *.mts / *.ts / *.js                                                       |
|        |                                                                   |
|        +--> Erasable Syntax Stripping (erasableSyntaxOnly)                 |
|        +--> Subexponential Chunking & Block CAS                            |
|        |                                                                   |
|        v                                                                   |
|  +---------------------------------+   +---------------------------------+ |
|  |  .b8e Executable Container      |   |  .b8p CAS Asset Pack            | |
|  |  Code + VFS + Caps + Metadata   |   |  WASM Trie (or WASI flat table) | |
|  |  Magic: 0x4538427f ('\x7fB8E')  |   |  Magic: 0x50473842 ('B8GP')     | |
|  |                                 |   |  Env:   0x5a473842 ('B8GZ')     | |
|  +---------------------------------+   +---------------------------------+ |
+----------------------------------------------------------------------------+
```

### 8.1 B8gEngine In-Memory Linker and Runtimes

**Status:** `[IMPLEMENTED]`

- [`B8gInMemoryLinker`](repository/wasi-host-implementations/src/engine/b8g-engine.mts) pre-registers `b8g_kernel` (`yield_slice`, `get_timestamp_ns`, `arena_barrier`) and resolves cross-module namespaces in memory.
- [`B8gEngine`](repository/wasi-host-implementations/src/engine/b8g-engine.mts) executes `.wasm`, `.b8e`, `.mts`, `.ts`, and `.js` via `executeWasm`, `runFile`, and `runSource` (does **not** dispatch `.b8p` or `.stealify` directly).
- **Direct-Source Lookup Gap (`[PROPOSED / UNIMPLEMENTED]`):** `B8gEngine` and `ComponentLoader` ([`component-loader.mts`](packages/@awesome-os/b8g/lib/component-loader/component-loader.mts)) resolve local/VFS/embedded targets only and do **not** implement automatic remote GitHub/source URL **install-if-missing on lookup**.

### 8.2 Executable Container and CAS Asset Pack Formats

**Status:** `[IMPLEMENTED]` (two incompatible `.b8e` v1 headers and two `.b8p` layouts exist)

- **`.b8e` Container (`0x4538427f`, `"\x7fB8E"`):**
  - [`packages/@awesome-os/b8g-emcc/src/b8e-format.mts`](packages/@awesome-os/b8g-emcc/src/b8e-format.mts) (see [`B8E-SPEC.md`](packages/@awesome-os/b8g-emcc/B8E-SPEC.md) & [`b8e_abi.h`](packages/@awesome-os/b8g-emcc/src/b8e_abi.h)): 64B header with `u8` `version`/`subsystem`/`arch`/`reserved` at `0x04..0x07`, 8B-aligned sections, plus `wrapElf` (120B `Elf64`) and `wrapExe` (512B PE32+).
  - [`repository/wasi-host-implementations/src/dist/b8e-pack.mts`](repository/wasi-host-implementations/src/dist/b8e-pack.mts): 64B header with `u32` `version`/`subsystem`/`arch` at `0x04..0x0F`.
- **`.b8p` Asset Pack (`0x50473842`, `'B8GP'` / `0x5a473842`, `'B8GZ'`):**
  - Canonical WASM Trie layout ([`b8g-pack.mts`](Apps/host-manager/routers/build-adapters/b8g-pack.mts), [`cas-obj-pack.mts`](packages/@awesome-os/b8g-cxx/cas-obj-pack.mts)) with optional 16B `B8GZ` compressed envelope, 64B `B8GP` header, and 64B entry descriptors.
  - WASI flat table layout ([`b8p-pack.mts`](repository/wasi-host-implementations/src/dist/b8p-pack.mts)) with 64B header + 64B `(offset, length, route, mimeType)` entries.
  - *(Note: `container-cli.mts:34` contains a `0x50384742` hex typo.)*

### 8.3 Volume Mounts and CLI Toolchains

**Status:** `[IMPLEMENTED]` (with documented bugs and `:ro` enforcement gap)

```powershell
# 1. Execute StealifyLang file with host volume mount (use --volume due to b8g-shell -v bug)
b8g-shell run --volume ./data:/app/data main.mts

# 2. Execute self-contained .b8e container
b8g-shell run microservice.b8e

# 3. Inspect container metadata, headers, and VFS tree
b8g-shell inspect microservice.b8e

# 4. Pack or inspect containers via b8g-container / stealifylang
stealifylang container pack -o microservice.b8e --format b8e main.mts
```

- **VFS `:ro` Gap:** `parseVolumeSpec` (`b8g-engine.mts`) parses `host:guest:ro` (including Windows drive letters), but `VirtualFileSystem` (`virtual-fs.mts`) does not yet enforce `isReadonly` (`WASI_EROFS`), unlike `HostFsMountAdapter.writeFile` in [`linux-vfs.mts:104`](packages/@awesome-os/b8g-emcc/src/linux-vfs.mts).
- **`b8g-shell` `-v` Bug & `bin-shim` Collision:** `b8g-shell.mts:27` checks `args.includes('-v')` before `run`, causing `b8g-shell run -v ...` to print the version and exit `0`; `packages/@awesome-os/bin-shim/src/registry.mts:113-121` aliases `b8g-shell` to `shell-shim.mts` (host shell).

##### Canonical Direct-Source Distribution vs Neumann-OS Compatibility

- **Canonical Direct-Source Model (`[PROPOSED / UNIMPLEMENTED]` Install-on-Lookup):** Canonical StealifyLang avoids Node.js `package.json`, `node_modules/`, and central registry publishing in total — neither npm nor Wasmer publishing is intended or needed (note [`repository/stealify-lang/maintenance.mts:273-280`](repository/stealify-lang/maintenance.mts) `prep-release` only validates local `package.json` and logs a message). Modules import direct GitHub/source URLs, UVS Merkle trees, `.b8e` containers, and `.b8p` CAS packs via the `[PROPOSED / UNIMPLEMENTED]` **Stealify install-if-missing algorithm on lookup**.
- **Neumann-OS Backward-Compatibility Layers (`[IMPLEMENTED]` / `[PARTIAL]`):** [`@awesome-os/b8g-pm`](packages/@awesome-os/b8g-pm/README.md) (`[IMPLEMENTED]` — unpacks directories/tarballs and `package.json` `exports`/`main` into `node_modules/.b8g/deps.b8p` + `b8g-lock.b8p` for Node `node:module` `registerHooks`, skipping `http:`/`https:` URLs at [`loader.mts:34-35`](packages/@awesome-os/b8g-pm/loader.mts)), `@awesome-os/bin-shim` [`pnpm-shim.mts`](packages/@awesome-os/bin-shim/src/shims/pnpm-shim.mts) (`[PARTIAL]` — rewrites `npx`->`pnx` and `npm`/`yarn`/`corepack`->`pnpm` and spawns host binaries; no `cas-package-manager`), and workspace `package.json` manifests are transitional adapters for current Neumann-based OS infrastructures, not canonical StealifyLang semantics.

---

## 9. Specification Conformance Checklist

**Status:** `[IMPLEMENTED]` (live-verified 2026-11-17)

| Requirement | Conformance Test Suite (Qualified Path) | Verified Result |
| :--- | :--- | :--- |
| **Lexical Type Erasure** | [`repository/wasi-host-implementations/test/b8g-shell.test.mts`](repository/wasi-host-implementations/test/b8g-shell.test.mts) (`stripTypeScript`) | Passed |
| **Volume Overlay Mounting** | [`repository/wasi-host-implementations/test/b8g-shell.test.mts`](repository/wasi-host-implementations/test/b8g-shell.test.mts) (`B8gEngine: mountHostDirectory`) | Passed |
| **SAB Linear Arena** | [`repository/wasi-host-implementations/test/wasi-core.test.mts`](repository/wasi-host-implementations/test/wasi-core.test.mts) (`B8gMemoryArena`) | Passed |
| **Capability Token Verification** | [`repository/wasi-host-implementations/test/wasi-core.test.mts`](repository/wasi-host-implementations/test/wasi-core.test.mts) (`CapabilityFabric`) | Passed |
| **OCI v1.1 Spec Adherence** | [`repository/wasi-host-implementations/test/oci-b8e-b8p.test.mts`](repository/wasi-host-implementations/test/oci-b8e-b8p.test.mts) (`OciSpecEngine`) | Passed |
| **Microsecond In-Memory Link** | [`repository/wasi-host-implementations/maintenance.mts`](repository/wasi-host-implementations/maintenance.mts) (`runBench`, 500 iters) | Passed (`~212–283 µs / invocation` observed across 2026-11-17 point-in-time runs) |
| **Physical Memory Primitives** | [`repository/stealify-lang/maintenance.mts`](repository/stealify-lang/maintenance.mts) (`test`, 8/8 suites) | Passed (27/27 subtests) |
| **CLI, CAS, Lint, Bare-Metal, CT, UniversalABI** | [`packages/@awesome-os/stealifylang-cli/maintenance.mts`](packages/@awesome-os/stealifylang-cli/maintenance.mts) + `ct-lattice` + `universal-abi-microkernel` | Passed (14/14 + 12/12) |
| **Zero-Copy Component Schema** | [`packages/@awesome-os/stealify-schema/maintenance.mts`](packages/@awesome-os/stealify-schema/maintenance.mts) (`schema.test.mts`) | Passed (4/4) |
| **7-Tuple Execution Context Algebra & DevOps Hub** | [`packages/@awesome-os/stealifylang-cli/context-algebra.test.mts`](packages/@awesome-os/stealifylang-cli/context-algebra.test.mts) + [`intersections/b8g-devops/devops.test.mts`](intersections/b8g-devops/devops.test.mts) | Passed (9/9) |

---

## 10. 7-Tuple Execution Context Algebra & Total Admissibility

**Status:** `[IMPLEMENTED]` (`packages/@awesome-os/stealify-schema/src/algebra.mts`, `packages/@awesome-os/stealifylang-cli/context-algebra.mts`)

Every StealifyLang invocation, service, container, or desktop window executes inside a formal 7-tuple over finite lattices (backward-compatible with 6-tuple literals via default $\Omega = \text{consumer}$):

$$\mathcal{C}_{\text{cloud}} = (B,\; D,\; L,\; T,\; \kappa,\; \Lambda,\; \Omega)$$

- **$B$ (Boundary):** `bare-metal | host-win32 | host-posix | in-process | microvm | wasi`
- **$D$ (Display / WindowStation):** totally ordered `headless < background-job < interactive-fg`
- **$L$ (Lifetime):** `oneshot | window-bound | singleton-service`
- **$T$ (IPC Transport):** `arena-sab | os-pipe | cdp-pipe | external-http`
- **$\kappa$ (Capability):** `(tenantId, scopes, epoch, privateData)`
- **$\Lambda$ (Locality / Jurisdiction):** totally ordered `local-arena < lan-peer < sovereign-edge < cloud-region`
- **$\Omega$ (Persona / Observability Plane):** totally ordered `consumer < creator < devops < kernel-audit` (`PERSONA_RANK`: `0 < 1 < 2 < 3`; defaults to `consumer`, elevated via `B8G_PERSONA`, `B8G_DEVOPS=1`, or `CI=1`; composed via lattice join $\max(\text{personaRank})$ in `intersectContexts`)

An operation $\text{op}$ is admissible in caller context $\mathcal{C}_{\text{cur}}$ (`checkAdmissibility(req, cur)`) iff:
1. **Visual Reachability:** $D_{\text{req}} \preceq D_{\text{cur}}$
2. **Local IPC Purity (`B8G016`):** $(B_{\text{req}} = B_{\text{cur}}) \land (\neg\text{externalWeb}) \implies T_{\text{req}} \neq \text{external-http}$
3. **Capability Inclusion & Epoch Fence:** $\text{scopes}_{\text{req}} \subseteq \text{scopes}_{\text{cur}} \land \text{epoch}_{\text{req}} = \text{epoch}_{\text{cur}}$
4. **CISO Data-Locality Sovereignty:** $\text{privateData} \implies \Lambda_{\text{req}} \preceq \text{lan-peer}$
5. **Singleton Pipe Ownership:** $|\text{Owners}(p)| \le 1$ (`bind` if $0$, `attach` if $1$)
6. **Persona / Observability Isolation (`PERSONA_ISOLATION`):** $\Omega_{\text{req}} \preceq \Omega_{\text{cur}}$, and diagnostic emission obeys $\text{Emit}(e, \Omega_{\text{cur}}) \iff \Omega_e \preceq \Omega_{\text{cur}}$ (`shouldEmitForPersona`)

### 10.1 Centralized Observability Unit (`intersections/b8g-devops`)

All telemetry aggregation, health probes, trace inspection, and fleet diagnostics are centralized inside a single declarative intersection unit (`intersections/b8g-devops`, gated at $\Omega_{\text{req}} = \text{devops}$ via `isDevOpsAttached(ctx)`):

- **Zero-Cost Consumer Projection:** Under $\Omega_{\text{cur}} = \text{consumer}$, `intersections/b8g-devops` remains detached and diagnostic emitters short-circuit before allocation, preserving a clean consumer surface with zero DevOps CPU, RAM, or UI overhead.
- **Single Source of Truth:** Feature sections and intersections do not embed ad-hoc loggers, custom metrics servers, or bespoke debug HUDs; they expose typed schema fields and emit persona-tagged events consumed uniformly by `intersections/b8g-devops` over OS Named Pipes and `B8G_ARENA_V1`.

### 10.2 Emergent Web Streams Semantics (`intersection-stream.mts`)

**Status:** `[IMPLEMENTED]` ([`packages/@awesome-os/stealify-schema/src/intersection-stream.mts`](packages/@awesome-os/stealify-schema/src/intersection-stream.mts))

StealifyLang projects 7-tuple $\mathcal{C}_{\text{cloud}}$ composition onto pure, zero-`node:*` standard Web Streams (`ReadableStream` -> `TransformStream` -> `.tee()` -> `WritableStream`) over typed `StreamFrame<T>` envelopes (`kind`: `'data' | 'error' | 'advisory' | 'metric' | 'fix'`, `source`, `minPersona`, `payload`, `ts`, optional `violations`) and `ComposedIntersectionStream<TIn, TOut>` (`id`, `context`, `readable`, `writable`):

| Primitive | Signature | Formal Stream & $\mathcal{C}_{\text{cloud}}$ Semantics |
| :--- | :--- | :--- |
| **`createContextGateTransform`** | `createContextGateTransform<T>(reqCtx, callerCtx, opts?)` | Returns a `TransformStream<StreamFrame<T>, StreamFrame<T>>` that evaluates `checkAdmissibility(reqCtx, callerCtx)` once and enforces `shouldEmitForPersona(frame.minPersona, callerCtx.persona ?? 'consumer')` per frame. Drops frames with $\Omega_{\text{frame}} \succ \Omega_{\text{caller}}$ (zero leakage to `consumer`). In `strict: true` mode, errors the stream on admissibility failure; in non-strict mode, annotates `violations` on DevOps frames. |
| **`createPersonaTee`** | `createPersonaTee<T>(source, callerCtx)` | **Structural Zero-Cost Consumer Mode:** When `!isDevOpsAttached(callerCtx)` ($\Omega = \text{consumer}$), performs **zero `.tee()` calls**, pipes directly through a consumer-only filter `TransformStream`, and returns `{ consumer, devops: null }`. When `isDevOpsAttached(callerCtx)` ($\Omega \succeq \text{devops}$), calls `source.tee()` to fan out into isolated `consumer` and `devops` `TransformStream` branches (`{ consumer, devops }`). |
| **`composeIntersectionStreams`** | `composeIntersectionStreams(id, stages)` | Algebraically composes all stage contexts via `intersectContexts(id, stages.map(s => s.context))` and flattens multi-stage pipelines via `stages[0].readable.pipeThrough(stages[1]).pipeThrough(...)` into one `ComposedIntersectionStream` (`writable: stages[0].writable`, `readable: lastReadable`, `context`). |
| **`createFrameSource` / `createFrameCollector`** | `createFrameSource<T>(frames)` / `createFrameCollector<T>()` | Standard `ReadableStream` ingress and `WritableStream` (`{ writable, done }`) egress helpers for deterministic testing and DevOps sink composition (including `lumiBERT` 1:1 `error` -> `fix` pipelines via `intersections/b8g-devops-harness`). |

---

## 11. ABI-Versioned Incremental Linking & Single-Build Split-Sidecars

**Status:** `[IMPLEMENTED]` (Phase 1 `[DONE]`, Phase 2 `[IMPLEMENTED]`, Phases 3–4 `[PLANNED]`)

Canonical specification: [`docs/plans/B8G-ABI-VERSIONED-INCREMENTAL-LINKING-SPEC.md`](docs/plans/B8G-ABI-VERSIONED-INCREMENTAL-LINKING-SPEC.md).

Native `Sectium` + `B8G` modules replace legacy dual Debug/Release pipelines with a **Single-Build Split-Sidecar** and **Append-Only `B8gAbiHeader`** architecture:

- **Single-Build Split-Sidecar (`abi-versioned-reloc.mts`, `t2-sde-b8g/src/index.mts`):** One unified compilation emits shared `.b8p` relocatable objects stamped with a deterministic `SHA-256` `buildId`. Production binaries (`persona: 'consumer'`) link directly from those relocatables with **0 bytes of debug bloat** (`consumerDebugBytes === 0`), while the paired `.debug.b8p` sidecar shares the exact same `buildId` and is resolved on-demand exclusively through `intersections/b8g-devops` when $\Omega \succeq \text{devops}$ (`registerDebugSidecar` / `lookupDebugSymbolForDevOps`).
- **Append-Only `B8gAbiHeader` (`b8g_abi_vtable_header.h`):** Every native vtable begins with a 32-byte C11 header (`magic = 0x42384733`, `abi_version`, `struct_size`, `flags`, `schema_hash`, `build_id_lo`, verified via `_Static_assert`). Newer providers (`v4..vN`) serve older consumers (`v3`) without flag-day rebuilds via `checkAbiCompatibility`, while `schema_hash` fences binary layout drift.
- **Decoupled 3-Tier Dual-Linker:** Tier 1 shared `.b8p` relocatables and Tier 2 split `.debug.b8p` / `.profdata` sidecars feed both Tier 3A Dev In-RAM W^X Trampoline Hot-Linking (`< 50 ms`, Phase 3–4 `[PLANNED]`) and Tier 3B Offline Release `lld-link` + ThinLTO/PGO.

---

## 12. Multi-File Documentation and Discrepancy Index

**Status:** `[IMPLEMENTED]`

- **Documentation Index & Status Matrix:** [`docs/stealifylang/README.md`](docs/stealifylang/README.md)
- **Syntax, Toolchain, Lint, CT Lattice & Prologues (R1.1–R1.2):** [`docs/stealifylang/01-syntax-and-directives.md`](docs/stealifylang/01-syntax-and-directives.md)
- **Physical Memory, Rings, Backoff & UniversalABI (R1.3):** [`docs/stealifylang/02-physical-memory-arena.md`](docs/stealifylang/02-physical-memory-arena.md)
- **Container Lifecycles & Partial Primitives (R1.4):** [`docs/stealifylang/03-container-lifecycle.md`](docs/stealifylang/03-container-lifecycle.md)
- **Control-Flow Blocks & Kast LIFO Disambiguation (R1.5):** [`docs/stealifylang/04-control-flow-blocks.md`](docs/stealifylang/04-control-flow-blocks.md)
- **Microkernel ABI, Capabilities, `.b8e`/`.b8p`, VFS & CLIs (R1.6):** [`docs/stealifylang/05-microkernel-abi-and-formats.md`](docs/stealifylang/05-microkernel-abi-and-formats.md)
- **Zero-Copy Component Schema & Routing (§6):** [`docs/stealifylang/06-schema-and-components.md`](docs/stealifylang/06-schema-and-components.md)
- **Implementation Status & Discrepancy Catalog (R3):** [`docs/stealifylang/07-implementation-status-and-discrepancies.md`](docs/stealifylang/07-implementation-status-and-discrepancies.md)

---
*Published by the AwesomeOS Architecture Team | StealifyLang Working Group*
