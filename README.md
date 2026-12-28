<div align="center">
  <img src="https://raw.githubusercontent.com/stealify/.github/main/assets/stealify-wordmark-hud.svg" alt="STEALIFY // VAMPIRE EDITION • BARE METAL" width="760" />
  <br /><br />
  <p>
    <img src="https://raw.githubusercontent.com/stealify/.github/main/assets/badge-bare-metal.svg" alt="RUNTIME: 0B BARE METAL" />
    <img src="https://raw.githubusercontent.com/stealify/.github/main/assets/badge-arena-speed.svg" alt="ARENA QUERY: 9.34 µs" />
    <img src="https://raw.githubusercontent.com/stealify/.github/main/assets/badge-partition.svg" alt="11,257 FILES: 267 ms" />
  </p>
</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/stealify/.github/main/assets/uv-plasma-divider.svg" alt="UV Plasma Divider" width="100%" />
</p>

# `stealify/lang`

> **Stealify Lang** — designed to replace C and Rust incrementally via tagged-template C11 lowering, erasable TypeScript, `BlastTriplet` (`0.0.0-<inc>+<abi12>.<ast12>.<src12>`) versioning, and the 18-scheme unified import specifier protocol.

*(Paired with [`stealify/stealify`](https://github.com/stealify/stealify) runtime and [`awesome-os/awesome-os`](https://github.com/awesome-os/awesome-os).)*

## Live Implementation (`src/`)

| File | Role |
| :--- | :--- |
| [`src/c-template.mts`](./src/c-template.mts) | Generic C11 tagged templates (`C`, `cTemplate`, `cFn`, `cFromJs`, `cModule`) — pure-JS to C11 lowering. |
| [`src/ts-strip.mts`](./src/ts-strip.mts) | Fast zero-dependency erasable TypeScript stripper (`host-node` → `host-lo` rewrite). |
| [`src/diagnostics.mts`](./src/diagnostics.mts) | Structured JSONL diagnostics (`--diagnostics-format=json`) and safe reverse-offset `applyFixIts()`. |
| [`src/compile-time-data.mts`](./src/compile-time-data.mts) | Zero-runtime-cost JSON (`__load`) and SQL `CREATE TABLE` (`__import`) → typed C11 struct lowers. |
| [`src/plugins.mts`](./src/plugins.mts) | Zero-rebuild compile-time plugin registry (`load`, `import`, `literal`) with deterministic fingerprinting. |
| [`src/diff-opt.mts`](./src/diff-opt.mts) | `--diff-opt` UB / optimizer-divergence oracle comparing `-O0` vs `-O3` runs. |
| [`src/blast-triplet.mts`](./src/blast-triplet.mts) | 3-gate `BlastTriplet` (`<abi12>.<ast12>.<src12>`) + SemVer 2.0.0 (`0.0.0-<inc>+<triplet>`). |
| [`src/specifier-protocol.mts`](./src/specifier-protocol.mts) | 18-scheme unified import specifier protocol (`cas:`, `oci:`, `repository://`, `project://`, `system://`, plus 13 package managers → `awesome-os/awesome-oci`). |
| [`src/holo-swarm-streams.mts`](./src/holo-swarm-streams.mts) | 7-tuple Web Streams `.tee()` + disjoint ownership `wedge (^)` proofs. |
| [`src/stdlib.mts`](./src/stdlib.mts) | Fluent least-privilege `caps()` capability builder & core stdlib. |
| [`STEALIFYLANG-SPEC.md`](./STEALIFYLANG-SPEC.md) | Formal StealifyLang specification. |

## 3 Flavors: `.md`, `.stealify`, and `.mts`/`.js`

Stealify supports Markdown literate execution (via `b8g-si-ingest --ingest-doc`), tagged-template polyglot blocks (`c\`...\``, `js\`...\``, `stealify\`...\``), and direct erasable TypeScript execution with zero downlevel build loops.
