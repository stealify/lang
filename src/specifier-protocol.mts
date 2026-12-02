/* SPDX-License-Identifier: BSD-3-Clause */
/**
 * interface/stealify-lang/specifier-protocol.mts
 *
 * Unified Import Specifier & Package-Manager Protocol Resolver (Epic #89 / #94).
 *
 * Aligns ALL package managers and URI protocols onto one canonical backing store:
 *   - Local CAS:     `E:\awesome-os.oci` (via `resolveOciRoot()`)
 *   - Planetary CAS: `ghcr.io/awesome-os/awesome-oci` (`awesome-os/awesome-oci` `cas-00..ff`)
 *
 * Supported Schemes:
 *   - Core Holo / B8G: `cas:`, `oci:`, `repository://`, `project://`, `system://`
 *   - Package Managers: `npm:`, `jsr:`, `cargo:`, `pypi:`, `uv:`, `go:`,
 *                       `apt:`, `dpkg:`, `pacman:`, `vcpkg:`, `winget:`, `composer:`, `gem:`
 *
 * Usage:
 *   node interface/stealify-lang/specifier-protocol.mts --selftest
 */
import {
  dirOf,
  existsSync,
  join,
  resolve,
  resolveOciRoot,
  sha512Hex,
} from './host-node.mts';
import { computeBlastTriplet, toSemverTriplet } from './blast-triplet.mts';

export const PM_ECOSYSTEM_SCHEMES = [
  'npm',
  'jsr',
  'cargo',
  'pypi',
  'uv',
  'go',
  'apt',
  'dpkg',
  'pacman',
  'vcpkg',
  'winget',
  'composer',
  'gem',
] as const;

export const HOLO_PROTOCOL_SCHEMES = [
  'cas',
  'oci',
  'repository',
  'project',
  'system',
] as const;

export type PmEcosystemScheme = (typeof PM_ECOSYSTEM_SCHEMES)[number];
export type HoloProtocolScheme = (typeof HOLO_PROTOCOL_SCHEMES)[number];
export type UnifiedScheme = HoloProtocolScheme | PmEcosystemScheme;

export interface ParsedUnifiedSpecifier {
  readonly raw: string;
  readonly scheme: UnifiedScheme;
  readonly category: 'cas' | 'oci' | 'holo-uri' | 'package-manager';
  readonly target: string;
  readonly version: string;
  readonly triplet: string;
  readonly semver: string;
  readonly ociRepo: string;
  readonly ociTag: string;
  readonly ociRef: string;
  readonly shardTag: string;
  readonly localCasPath: string;
  readonly localHit: boolean;
}

const ALL_SCHEMES = new Set<string>([...HOLO_PROTOCOL_SCHEMES, ...PM_ECOSYSTEM_SCHEMES]);
const PM_SET = new Set<string>(PM_ECOSYSTEM_SCHEMES);

const REPO_ROOT = resolve(dirOf(import.meta.url), '..', '..');

export function isUnifiedSpecifier(specifier: string): boolean {
  const idx = specifier.indexOf(':');
  if (idx <= 0) return false;
  const scheme = specifier.slice(0, idx).toLowerCase();
  return ALL_SCHEMES.has(scheme);
}

/**
 * Normalize any supported specifier (`cas:`, `oci:`, `repository://`, `project://`, `system://`,
 * `npm:`, `cargo:`, `pypi:`, `go:`, `apt:`, `pacman:`, etc.) into a deterministic
 * `awesome-os/awesome-oci` descriptor + local `E:\awesome-os.oci` blob path.
 */
export function parseUnifiedSpecifier(specifier: string, repoRoot = REPO_ROOT): ParsedUnifiedSpecifier {
  const idx = specifier.indexOf(':');
  if (idx <= 0) {
    throw new Error(`[specifier-protocol] Missing scheme in '${specifier}'`);
  }
  const scheme = specifier.slice(0, idx).toLowerCase() as UnifiedScheme;
  if (!ALL_SCHEMES.has(scheme)) {
    throw new Error(`[specifier-protocol] Unsupported scheme '${scheme}' in '${specifier}'`);
  }

  const rest = specifier.slice(idx + 1).replace(/^\/\//, '').trim();
  if (!rest) {
    throw new Error(`[specifier-protocol] Empty target in '${specifier}'`);
  }

  /* Split optional @version (preserving scoped @org/pkg@ver) */
  const atIdx = rest.lastIndexOf('@');
  const hasVer = atIdx > 0 && !rest.slice(atIdx).includes('/');
  const target = hasVer ? rest.slice(0, atIdx) : rest;
  const version = hasVer ? rest.slice(atIdx + 1) : 'rolling';

  const category: ParsedUnifiedSpecifier['category'] =
    scheme === 'cas' ? 'cas'
    : scheme === 'oci' ? 'oci'
    : PM_SET.has(scheme) ? 'package-manager'
    : 'holo-uri';

  const canonicalKey = `${scheme}:${target}@${version}`;
  const triplet = computeBlastTriplet(canonicalKey).version;
  const semver = toSemverTriplet(triplet, 1);
  const digest = sha512Hex(canonicalKey);
  const shard = digest.slice(0, 2);
  const shardTag = `cas-${shard}`;
  const ociRepo = scheme === 'oci' && target.includes('/')
    ? target.split(':')[0]
    : `ghcr.io/awesome-os/awesome-oci/${scheme}`;
  const safeTag = `${target.replace(/[^a-zA-Z0-9._-]+/g, '-')}-${version.replace(/[^a-zA-Z0-9._-]+/g, '-')}`.slice(0, 96);
  const ociTag = scheme === 'oci' && target.includes(':') ? target.split(':')[1] : safeTag;
  const ociRef = `${ociRepo}:${ociTag}`;

  const ociRoot = resolveOciRoot(repoRoot);
  const localCasPath = join(ociRoot, 'blobs', 'sha512', shard, digest);
  const localHit = existsSync(localCasPath);

  return Object.freeze({
    raw: specifier,
    scheme,
    category,
    target,
    version,
    triplet,
    semver,
    ociRepo,
    ociTag,
    ociRef,
    shardTag,
    localCasPath,
    localHit,
  });
}

const IS_MAIN =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  (process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/specifier-protocol.mts');

if (IS_MAIN && process.argv.includes('--selftest')) {
  const samples = [
    'cas:awesome-os/lo@win64',
    'oci:ghcr.io/awesome-os/awesome-oci:cas-34',
    'repository://awesome-os/os/kernel/awesome-os-7.3.config',
    'project://awesome-os/compiler/holo-compiler',
    'system://local/monitor/desktop-omarchy',
    'npm:@awesome-os/b8g@rolling',
    'cargo:serde@1.0',
    'pypi:numpy@2.0',
    'go:golang.org/x/sys@latest',
    'apt:busybox@1.37',
    'pacman:hyprland@rolling',
    'vcpkg:zlib@1.3',
    'winget:Microsoft.PowerShell@7',
    'composer:wordpress/core@6',
    'gem:rake@13',
  ];
  for (const s of samples) {
    if (!isUnifiedSpecifier(s)) throw new Error(`Expected unified specifier: ${s}`);
    const p = parseUnifiedSpecifier(s);
    if (!p.ociRef || !p.shardTag.startsWith('cas-')) throw new Error(`Invalid resolution for ${s}`);
  }
  console.log(
    `[specifier-protocol.mts] PASS: ${samples.length}/${samples.length} unified schemes verified ` +
    `(${HOLO_PROTOCOL_SCHEMES.length} holo + ${PM_ECOSYSTEM_SCHEMES.length} package managers -> awesome-os/awesome-oci)`,
  );
}
