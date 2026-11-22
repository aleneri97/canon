import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANGULAR_ANCHOR,
  ANGULAR_SCOPE,
  CHANNELS,
  DAY_FORMAT,
  ENCODING,
  ERROR_CODE,
  FALLBACK_NODE_VERSION,
  FILE,
  GUARD_NAMELESS,
  GUARD_PACKAGE,
  MS_PER_DAY,
  PRODUCTION_GUARDS,
  RIGOR,
  SHARED_TOOLS,
  SUMMARY_SEPARATOR,
  TEMPLATE_VALUE_NAME,
} from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';
import { compare, highest, parse, satisfies } from './semver.ts';

export type ChannelEntry = {
  channel: 'lts-active' | 'lts-maintenance' | 'latest-stable' | 'latest-minor' | 'pinned';
  source: string;
  resolved: string;
  resolvedAt: string;
  templateValue?: string;
  // Commit or digest of `resolved`, exposed to templates as `<templateValue>Pin`.
  pin?: string;
  // The latest patch of each recent minor, written by `canon refresh` for a package some module bounds:
  // `create` stays offline and picks among these the highest that every chosen module accepts.
  candidates?: string[];
};

// `broken` marks a hold written by `refresh --verify`: `until` is the version that failed, so the hold is over when
// a newer one ships, not when `until` does.
export type Hold = {
  until: string;
  reason: string;
  createdAt: string;
  broken?: true;
};

// Derived by `canon refresh` from the peer dependencies of what a module installs, never written by hand.
// `from` is the installed package that declares `range` on `package`.
export type Constraint = {
  package: string;
  range: string;
  from: string;
  version: string;
  reason: string;
  derivedAt: string;
};

export type VersionManifest = {
  schemaVersion: number;
  // The day `canon refresh` last looked at the sources (even if nothing changed): what `create` reads to say the
  // catalog is old. Absent in a manifest that was never refreshed after this existed.
  checkedAt?: string;
  runtime: Record<string, ChannelEntry>;
  packageManager: ChannelEntry & { name: string };
  packages: Record<string, ChannelEntry>;
  // Kept apart from `packages` so `describe` only lists what the project installs.
  tools?: Record<string, ChannelEntry>;
  holds: Record<string, Hold>;
  // module id → what the packages it installs require of a package canon chooses.
  constraints?: Record<string, Constraint[]>;
};

export function loadVersions(canonRoot: string): VersionManifest {
  const path = join(canonRoot, FILE.versions);

  if (!existsSync(path)) {
    throw new CanonError(ERROR_CODE.VERSIONS_MISSING, messages.errors.versionsMissing(path));
  }

  const raw: unknown = JSON.parse(readFileSync(path, ENCODING));
  validateManifest(raw);
  return raw as VersionManifest;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalid = (where: string, problem: string): CanonError =>
  new CanonError(ERROR_CODE.VERSIONS_INVALID, messages.errors.versionsInvalid(where, problem));

// What is read from versions.json ends up in workflows, package.json files and commands: its shape is checked once,
// here, so nothing downstream has to wonder whether a "version" is text that can be read as one.
function validateEntry(name: string, raw: unknown): void {
  if (!isRecord(raw)) throw invalid(name, 'must be an object');
  if (!CHANNELS.some((channel) => channel === raw.channel)) {
    throw invalid(name, `needs a "channel" of ${CHANNELS.join(', ')}`);
  }
  for (const field of ['source', 'resolved', 'resolvedAt'] as const) {
    if (typeof raw[field] !== 'string' || raw[field] === '') throw invalid(name, `needs a text "${field}"`);
  }
  if (parse(raw.resolved as string) === undefined) throw invalid(name, `has a "resolved" that is not a version`);
  if (raw.templateValue !== undefined && !TEMPLATE_VALUE_NAME.test(String(raw.templateValue))) {
    throw invalid(name, 'has a "templateValue" that is not a plain name');
  }
  if (raw.pin !== undefined && (typeof raw.pin !== 'string' || raw.pin === '' || /\s/.test(raw.pin))) {
    throw invalid(name, 'has a "pin" that is empty or has spaces');
  }
  const { candidates } = raw;
  if (candidates !== undefined) {
    if (
      !Array.isArray(candidates) ||
      candidates.some((entry) => typeof entry !== 'string' || parse(entry) === undefined)
    ) {
      throw invalid(name, 'has "candidates" that are not versions');
    }
  }
}

function validateManifest(raw: unknown): void {
  if (!isRecord(raw)) throw invalid('the file', 'must be an object');
  if (typeof raw.schemaVersion !== 'number') throw invalid('"schemaVersion"', 'must be a number');
  if (raw.checkedAt !== undefined && !(typeof raw.checkedAt === 'string' && DAY_FORMAT.test(raw.checkedAt))) {
    throw invalid('"checkedAt"', 'must be a day, YYYY-MM-DD');
  }

  for (const section of ['runtime', 'packages', 'tools'] as const) {
    const entries = raw[section];
    if (entries === undefined) continue;
    if (!isRecord(entries)) throw invalid(`"${section}"`, 'must be an object');
    for (const [name, entry] of Object.entries(entries)) validateEntry(`${section}.${name}`, entry);
  }
  if (raw.packageManager !== undefined) {
    validateEntry('packageManager', raw.packageManager);
    if (typeof (raw.packageManager as Record<string, unknown>).name !== 'string') {
      throw invalid('packageManager', 'needs a text "name"');
    }
  }
  if (raw.holds !== undefined) {
    if (!isRecord(raw.holds)) throw invalid('"holds"', 'must be an object');
    for (const [name, hold] of Object.entries(raw.holds)) {
      const entry = isRecord(hold) ? hold : {};
      if (['until', 'reason', 'createdAt'].some((field) => typeof entry[field] !== 'string' || entry[field] === '')) {
        throw invalid(`holds.${name}`, 'needs text "until", "reason" and "createdAt"');
      }
    }
  }
  if (raw.constraints !== undefined && !isRecord(raw.constraints)) throw invalid('"constraints"', 'must be an object');
}

export function templateValues(manifest: VersionManifest): Record<string, string> {
  const values: Record<string, string> = {
    nodeVersion: manifest.runtime.node?.resolved ?? FALLBACK_NODE_VERSION,
    packageManager: manifest.packageManager.name,
    packageManagerVersion: manifest.packageManager.resolved,
  };

  for (const entry of [...Object.values(manifest.packages), ...Object.values(manifest.tools ?? {})]) {
    if (entry.templateValue !== undefined) {
      values[entry.templateValue] = entry.resolved;
      if (entry.pin !== undefined) values[`${entry.templateValue}Pin`] = entry.pin;
    }
  }

  return values;
}

// The versions canon settles on for the chosen modules: `picks` says what every package they bound resolves to
// and `overrides` the template values that differ from canon's own number.
export type CompatProblem = {
  package: string;
  wants: { module: string; from: string; range: string }[];
  considered: string[];
};

export type Compat = {
  picks: Record<string, string>;
  overrides: Record<string, string>;
  problems: CompatProblem[];
};

// A package canon chooses has its own entry; an @angular/* package is whatever its CLI's version installs.
function knownVersion(name: string, manifest: VersionManifest): string | undefined {
  const own = manifest.packages[name]?.resolved;
  if (own !== undefined) return own;
  return name.startsWith(ANGULAR_SCOPE) ? manifest.packages[ANGULAR_ANCHOR]?.resolved : undefined;
}

// For each package that several chosen modules bound, the highest published version they all accept.
// It only goes down from canon's own number, so a hold (a person's decision) is never overridden, and a
// range nothing satisfies is reported instead of guessed: pnpm settles cascades at install time.
export function resolveVersions(moduleIds: string[], manifest: VersionManifest): Compat {
  const wanted = new Map<string, CompatProblem['wants']>();
  for (const id of moduleIds) {
    for (const constraint of manifest.constraints?.[id] ?? []) {
      wanted.set(constraint.package, [
        ...(wanted.get(constraint.package) ?? []),
        { module: id, from: constraint.from, range: constraint.range },
      ]);
    }
  }

  const result: Compat = { picks: {}, overrides: {}, problems: [] };
  for (const [name, wants] of wanted) {
    const own = knownVersion(name, manifest);
    if (own === undefined) continue;
    const entry = manifest.packages[name];
    const considered = [own, ...(entry?.candidates ?? []).filter((version) => compare(version, own) <= 0)];
    const pick = highest(considered.filter((version) => wants.every((want) => satisfies(version, want.range))));

    if (pick === undefined) {
      result.problems.push({ package: name, wants, considered });
      continue;
    }
    result.picks[name] = pick;
    if (pick !== own && entry?.templateValue !== undefined) result.overrides[entry.templateValue] = pick;
  }

  return result;
}

export function compatError(problem: CompatProblem): CanonError {
  return new CanonError(ERROR_CODE.COMPAT_UNSATISFIED, messages.versions.compatUnsatisfied(problem));
}

// What every project gets from core-quality, with the real numbers, so nothing here goes stale by hand.
// When chosen modules bound TypeScript, the line shows the minor the choice settles on ("6.0.x").
export function sharedSummary(manifest: VersionManifest, moduleIds: string[] = []): string[] {
  const { packages, packageManager, runtime } = manifest;
  const picked = resolveVersions(moduleIds, manifest).picks.typescript;
  const own = packages.typescript?.resolved;
  const parsed = picked === undefined ? undefined : parse(picked);
  const typescript =
    picked === undefined || picked === own || parsed === undefined ? (own ?? '?') : `${parsed.major}.${parsed.minor}.x`;
  return [
    `TypeScript ${typescript}`,
    `${packageManager.name} ${packageManager.resolved} · Node ${runtime.node?.resolved ?? messages.versions.unknownNode}`,
    SHARED_TOOLS.flatMap(([label, name]) => {
      const resolved = packages[name]?.resolved;
      return resolved === undefined ? [] : [`${label} ${resolved}`];
    }).join(SUMMARY_SEPARATOR),
  ];
}

// Guards by rigor level, with the real numbers: `production` adds the tools whose versions
// live under `tools`, not `packages`. Gitleaks has no entry yet (it is a binary, not a
// package): it stays name-only until phase 1's machine tools give it one.
export function guardsSummary(manifest: VersionManifest, rigor: string): string {
  const { packages, tools = {} } = manifest;
  const numbered = (label: string, resolved: string | undefined): string[] =>
    resolved === undefined ? [] : [`${label} ${resolved}`];

  return [
    GUARD_NAMELESS,
    ...numbered(GUARD_PACKAGE.label, packages[GUARD_PACKAGE.name]?.resolved),
    ...(rigor === RIGOR.production
      ? PRODUCTION_GUARDS.flatMap(([label, name]) => numbered(label, tools[name]?.resolved))
      : []),
  ].join(SUMMARY_SEPARATOR);
}

export function describe(manifest: VersionManifest, only?: ReadonlySet<string>): string[] {
  const node = manifest.runtime.node?.resolved ?? messages.versions.unknownNode;
  const lines = [`node ${node}  ${manifest.packageManager.name} ${manifest.packageManager.resolved}`];

  for (const [name, entry] of Object.entries(manifest.packages)) {
    if (only !== undefined && !only.has(name)) continue;
    const hold = manifest.holds[name];
    const suffix = hold === undefined ? '' : `  · ${messages.versions.held(hold.until)}`;
    lines.push(`${name} ${entry.resolved}${suffix}`);
  }

  return lines;
}

// Keeps the key next to `schemaVersion`, where a person reading the file looks for it.
export function withChecked(manifest: VersionManifest, day: string): VersionManifest {
  const { schemaVersion, checkedAt: _previous, ...rest } = manifest;
  return { schemaVersion, checkedAt: day, ...rest };
}

// How long ago the sources were last looked at. A manifest that predates `checkedAt` is judged by its newest entry,
// which is a lower bound: it only moves when a version changes.
export function daysSinceCheck(manifest: VersionManifest, today: string): number | undefined {
  const entries = [
    ...Object.values(manifest.runtime ?? {}),
    ...Object.values(manifest.packages ?? {}),
    ...Object.values(manifest.tools ?? {}),
  ];
  const last =
    manifest.checkedAt ??
    entries
      .map((entry) => entry.resolvedAt)
      .sort()
      .at(-1);
  if (last === undefined) return undefined;
  const days = Math.floor((Date.parse(today) - Date.parse(last)) / MS_PER_DAY);
  return Number.isNaN(days) ? undefined : Math.max(days, 0);
}
