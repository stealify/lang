# `stealify/lang`

> **Stealify Lang** — designed to replace C and Rust incrementally via tagged-template C11 lowering, erasable TypeScript, `BlastTriplet` (`0.0.0-<inc>+<abi12>.<ast12>.<src12>`) versioning, and the 18-scheme unified import specifier protocol.

*(Paired with [`stealify/stealify`](https://github.com/stealify/stealify) runtime and [`awesome-os/awesome-os`](https://github.com/awesome-os/awesome-os).)*

## Live Implementation (`src/`)

| File | Role |
| :--- | :--- |
| [`src/c-template.mts`](./src/c-template.mts) | Generic C11 tagged templates (`C`, `cTemplate`, `cFn`, `cFromJs`, `cModule`) — pure-JS to C11 lowering. |
| [`src/ts-strip.mts`](./src/ts-strip.mts) | Fast zero-dependency erasable TypeScript stripper (`host-node` → `host-lo` rewrite). |
| [`src/blast-triplet.mts`](./src/blast-triplet.mts) | 3-gate `BlastTriplet` (`<abi12>.<ast12>.<src12>`) + SemVer 2.0.0 (`0.0.0-<inc>+<triplet>`). |
| [`src/specifier-protocol.mts`](./src/specifier-protocol.mts) | 18-scheme unified import specifier protocol (`cas:`, `oci:`, `repository://`, `project://`, `system://`, plus 13 package managers → `awesome-os/awesome-oci`). |
| [`src/holo-swarm-streams.mts`](./src/holo-swarm-streams.mts) | 7-tuple Web Streams `.tee()` + disjoint ownership `wedge (^)` proofs. |
| [`src/stdlib.mts`](./src/stdlib.mts) | Fluent least-privilege `caps()` capability builder & core stdlib. |
| [`STEALIFYLANG-SPEC.md`](./STEALIFYLANG-SPEC.md) | Formal StealifyLang specification. |

## 3 Flavors: `.md`, `.stealify`, and `.mts`/`.js`

Stealify supports Markdown literate execution (via `b8g-si-ingest --ingest-doc`), tagged-template polyglot blocks (`c\`...\``, `js\`...\``, `stealify\`...\``), and direct erasable TypeScript execution with zero downlevel build loops.
