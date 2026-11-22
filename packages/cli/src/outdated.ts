import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANGULAR_ANCHOR,
  ANGULAR_SCOPE,
  DEPENDENCY_SECTIONS,
  ENCODING,
  ERROR_CODE,
  INDENT,
  NODE_VERSION_FILE,
  PACKAGE_JSON,
  PACKAGE_MANAGER_SEPARATOR,
  RANGE_PREFIX,
  STALE_VERSIONS_DAYS,
  STATUS,
  TOPOLOGY,
  VERSION_GAP,
  type VersionGap,
  WORKSPACE_FOLDERS,
} from './constants.ts';
import { CanonError, today, ui } from './core.ts';
import type { ProjectState } from './engine.ts';
import { readState } from './engine.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { loadModules } from './modules.ts';
import { compare, parse } from './semver.ts';
import type { VersionManifest } from './versions.ts';
import { daysSinceCheck, loadVersions, resolveVersions } from './versions.ts';

export type PackageFile = { where: string; json: Record<string, unknown> };

export type Finding = { name: string; where: string; have: string; want: string; gap: VersionGap; held?: string };

export type OutdatedReport = {
  behind: Finding[];
  ahead: Finding[];
  same: number;
  skipped: number;
  node?: { have: string; want: string };
  manager?: { name: string; have: string; want: string };
  rejected: { id: string; at: string; reason: string }[];
  gone: string[];
  catalogAge?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// What canon would install for this package in a project with these modules: the version the modules agree on when they
// bound it, otherwise canon's own number. An @angular/* package is whatever its CLI's version installs.
function wantedVersion(name: string, manifest: VersionManifest, picks: Record<string, string>): string | undefined {
  return (
    picks[name] ??
    manifest.packages[name]?.resolved ??
    (name.startsWith(ANGULAR_SCOPE) ? manifest.packages[ANGULAR_ANCHOR]?.resolved : undefined)
  );
}

// The exact version a range names, or nothing when it is not one (`workspace:*`, `latest`, `>=1 <3`).
const exactVersion = (range: string): string | undefined => {
  const bare = range.replace(RANGE_PREFIX, '');
  const parsed = parse(bare);
  return parsed === undefined || bare.split('.').length < 3 ? undefined : bare;
};

function gapBetween(have: string, want: string): VersionGap {
  const left = parse(have);
  const right = parse(want);
  if (left === undefined || right === undefined) return VERSION_GAP.prerelease;
  if (left.major !== right.major) return VERSION_GAP.major;
  if (left.minor !== right.minor) return VERSION_GAP.minor;
  if (left.patch !== right.patch) return VERSION_GAP.patch;
  return VERSION_GAP.prerelease;
}

const lastTransition = (module: CanonModule): { at: string; reason: string } => {
  const last = module.history.at(-1);
  return { at: last?.at ?? '', reason: last?.reason ?? '' };
};

// Pure: the project's files and canon's catalog in, a report out. Reading the disk is `outdated`'s job.
export function compareProject(input: {
  state: ProjectState;
  manifest: VersionManifest;
  catalog: Map<string, CanonModule>;
  packages: PackageFile[];
  nodeFile?: string;
  day: string;
}): OutdatedReport {
  const { state, manifest, catalog, packages, nodeFile, day } = input;
  const picks = resolveVersions(state.modules, manifest).picks;
  const report: OutdatedReport = { behind: [], ahead: [], same: 0, skipped: 0, rejected: [], gone: [] };
  const age = daysSinceCheck(manifest, day);
  if (age !== undefined) report.catalogAge = age;

  for (const file of packages) {
    for (const section of DEPENDENCY_SECTIONS) {
      const declared = file.json[section];
      if (!isRecord(declared)) continue;
      for (const [name, range] of Object.entries(declared)) {
        const want = wantedVersion(name, manifest, picks);
        if (want === undefined || typeof range !== 'string') continue;
        const have = exactVersion(range);
        if (have === undefined) {
          report.skipped += 1;
          continue;
        }
        const order = compare(have, want);
        if (order === 0) {
          report.same += 1;
          continue;
        }
        const hold = manifest.holds[name];
        const finding: Finding = {
          name,
          where: file.where,
          have,
          want,
          gap: gapBetween(have, want),
          ...(hold === undefined ? {} : { held: hold.reason }),
        };
        (order < 0 ? report.behind : report.ahead).push(finding);
      }
    }
  }

  const wantedNode = manifest.runtime.node?.resolved;
  const haveNode = nodeFile?.trim();
  if (
    wantedNode !== undefined &&
    haveNode !== undefined &&
    haveNode !== '' &&
    parse(haveNode)?.major !== parse(wantedNode)?.major
  ) {
    report.node = { have: haveNode, want: wantedNode };
  }

  const root = packages.find((file) => file.where === '.')?.json;
  const declaredManager = typeof root?.packageManager === 'string' ? root.packageManager : undefined;
  if (declaredManager !== undefined) {
    const [name, have] = declaredManager.split(PACKAGE_MANAGER_SEPARATOR);
    const want = manifest.packageManager.resolved;
    if (name === manifest.packageManager.name && have !== undefined && compare(have, want) !== 0) {
      report.manager = { name, have, want };
    }
  }

  for (const id of state.modules) {
    const module = catalog.get(id);
    if (module === undefined) report.gone.push(id);
    else if (module.status === STATUS.rejected) report.rejected.push({ id, ...lastTransition(module) });
  }

  const order = { [VERSION_GAP.major]: 0, [VERSION_GAP.minor]: 1, [VERSION_GAP.patch]: 2, [VERSION_GAP.prerelease]: 3 };
  report.behind.sort(
    (a, b) => order[a.gap] - order[b.gap] || a.name.localeCompare(b.name) || a.where.localeCompare(b.where),
  );
  report.ahead.sort((a, b) => a.name.localeCompare(b.name) || a.where.localeCompare(b.where));
  return report;
}

function readPackage(root: string, where: string): PackageFile | undefined {
  const path = join(root, where, PACKAGE_JSON);
  if (!existsSync(path)) return undefined;
  const json: unknown = JSON.parse(readFileSync(path, ENCODING));
  return isRecord(json) ? { where, json } : undefined;
}

// The root package.json, and in a monorepo the one of each app and package.
export function projectPackages(root: string, topology: string): PackageFile[] {
  const places = ['.'];
  if (topology === TOPOLOGY.monorepo) {
    for (const folder of WORKSPACE_FOLDERS) {
      const dir = join(root, folder);
      if (!existsSync(dir)) continue;
      places.push(
        ...readdirSync(dir)
          .sort()
          .map((name) => join(folder, name)),
      );
    }
  }
  return places.flatMap((where) => readPackage(root, where) ?? []);
}

export function printOutdated(report: OutdatedReport): void {
  const text = messages.outdated;
  const say = (line = ''): void => ui.say(line === '' ? line : `${INDENT}${line}`);
  const width = (findings: Finding[]): number => Math.max(0, ...findings.map((finding) => finding.name.length)) + 2;

  say();
  say(ui.bold(text.title));
  say(ui.dim(report.catalogAge === undefined ? text.neverChecked : text.checked(report.catalogAge)));
  if (report.catalogAge !== undefined && report.catalogAge > STALE_VERSIONS_DAYS) {
    say(ui.warn(text.staleCatalog(report.catalogAge)));
  }

  if (report.node !== undefined || report.manager !== undefined) {
    say();
    say(ui.accent(text.runtime));
    if (report.node !== undefined) say(`${INDENT}${text.nodeLine(report.node.have, report.node.want)}`);
    if (report.manager !== undefined) {
      say(`${INDENT}${text.managerLine(report.manager.name, report.manager.have, report.manager.want)}`);
    }
  }

  const list = (findings: Finding[]): void => {
    const nameWidth = width(findings);
    const gapWidth = Math.max(...Object.values(VERSION_GAP).map((gap) => gap.length)) + 2;
    for (const finding of findings) {
      const held = finding.held === undefined ? '' : `  ${ui.dim(text.held(finding.held))}`;
      say(
        `${INDENT}${finding.gap.padEnd(gapWidth)}${finding.name.padEnd(nameWidth)}${finding.have} → ${finding.want}  ${ui.dim(finding.where)}${held}`,
      );
    }
  };

  say();
  if (report.behind.length === 0) {
    say(ui.ok(text.nothingBehind));
  } else {
    say(ui.accent(text.behind(report.behind.length)));
    list(report.behind);
  }
  if (report.ahead.length > 0) {
    say();
    say(ui.accent(text.ahead(report.ahead.length)));
    list(report.ahead);
  }

  if (report.rejected.length > 0 || report.gone.length > 0) {
    say();
    say(ui.accent(text.modulesTitle));
    for (const module of report.rejected)
      say(`${INDENT}${ui.warn(text.rejected(module.id, module.at, module.reason))}`);
    for (const id of report.gone) say(`${INDENT}${ui.warn(text.gone(id))}`);
  }

  say();
  say(ui.dim(text.summary(report.same, report.skipped)));
  say(ui.dim(text.reading));
  say();
}

export function outdated(canonRoot: string): void {
  const state = readState(process.cwd());
  if (state === undefined) throw new CanonError(ERROR_CODE.NOT_A_CANON_PROJECT, messages.errors.notACanonProject);

  printOutdated(
    compareProject({
      state,
      manifest: loadVersions(canonRoot),
      catalog: loadModules(canonRoot),
      packages: projectPackages(process.cwd(), state.topology),
      ...(existsSync(join(process.cwd(), NODE_VERSION_FILE))
        ? { nodeFile: readFileSync(join(process.cwd(), NODE_VERSION_FILE), ENCODING) }
        : {}),
      day: today(),
    }),
  );
}
