import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENCODING, MATRIX_STEP, REASON_LIMIT } from './constants.ts';
import type { CanonModule } from './modules.ts';
import { installedBy } from './refresh.ts';
import type { VersionManifest } from './versions.ts';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const ERROR_LINE = /error|ERR_|ERESOLVE|failed|FAIL|✗|✖/i;

// The line of a log that says why it stopped: the first one that reads like an error, else the last one.
export function reasonFrom(log: string): string {
  const lines = log
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return (lines.find((line) => ERROR_LINE.test(line)) ?? lines.at(-1) ?? '').slice(0, REASON_LIMIT);
}

export function logOf(runDir: string, id: string, step: string): string {
  const exact = join(runDir, `${id}.${step}.log`);
  if (existsSync(exact)) return readFileSync(exact, ENCODING);
  // A proof is numbered: the first one that failed is the first log.
  const proof = readdirSync(runDir).find((name) => name.startsWith(`${id}.${MATRIX_STEP.proof}-`));
  return proof === undefined ? '' : readFileSync(join(runDir, proof), ENCODING);
}

export type VersionChange = { name: string; from: string | undefined; to: string | undefined };

// What moved between two snapshots of versions.json, by name: the first thing to look at when a case that passed fails.
export function versionChanges(before: Record<string, string>, after: Record<string, string>): VersionChange[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .sort()
    .map((name) => ({ name, from: before[name], to: after[name] }));
}

// The modules of a case that install a package which changed: where a person would start reading.
export function modulesInstalling(
  moduleIds: string[],
  catalog: Map<string, CanonModule>,
  manifest: VersionManifest,
  changed: VersionChange[],
): string[] {
  const names = new Set(changed.map((change) => change.name));
  return moduleIds.filter((id) => {
    const module = catalog.get(id);
    return module !== undefined && installedBy(module, manifest).some((installed) => names.has(installed.name));
  });
}
