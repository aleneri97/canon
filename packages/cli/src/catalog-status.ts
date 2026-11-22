import type { Change } from './catalog-changes.ts';
import { STATUS } from './constants.ts';
import type { MatrixResults } from './matrix.ts';
import { messages } from './messages.ts';
import type { CanonModule, Transition } from './modules.ts';
import type { VersionManifest } from './versions.ts';

export type TransitionInput = {
  at: string;
  by: string;
  reason?: string;
  context?: NonNullable<Transition['context']>;
};

// The version canon holds for the module's own package today, so a transition says what it was decided against.
export function versionOf(module: CanonModule, manifest: VersionManifest): string | undefined {
  const name = module.packages?.[0];
  return name === undefined ? undefined : (manifest.packages[name] ?? manifest.tools?.[name])?.resolved;
}

// One appended `history` entry, never an overwrite. A trial or rejected module cannot stay recommended.
export function transitionChanges(module: CanonModule, to: keyof typeof STATUS, input: TransitionInput): Change[] {
  const context = Object.fromEntries(Object.entries(input.context ?? {}).filter(([, value]) => value !== ''));
  const entry: Transition = {
    to,
    at: input.at,
    by: input.by,
    ...(input.reason === undefined || input.reason === '' ? {} : { reason: input.reason }),
    ...(Object.keys(context).length === 0 ? {} : { context }),
  };

  return [
    {
      kind: 'patch-module',
      id: module.id,
      set: { status: to, history: [...module.history, entry] },
      ...(to !== STATUS.approved && module.recommended !== undefined ? { unset: ['recommended'] } : {}),
    },
  ];
}

export function lastRejection(module: CanonModule): { transition: Transition; count: number } | undefined {
  const rejections = module.history.filter((entry) => entry.to === STATUS.rejected);
  const transition = rejections.at(-1);
  return transition === undefined ? undefined : { transition, count: rejections.length };
}

export type Probe = { id: string; packages: string[]; bins: string[] };

// A module counts as "the same thing" by id, by an npm package it installs, or by the binary it checks.
export function findRejected(modules: Iterable<CanonModule>, probe: Probe): CanonModule[] {
  const wanted = new Set([...probe.packages, ...probe.bins].map((name) => name.toLowerCase()));

  return [...modules].filter((module) => {
    if (module.status !== STATUS.rejected) return false;
    if (module.id === probe.id) return true;
    const names = [...(module.packages ?? []), ...(module.machine === undefined ? [] : [module.machine.bin])];
    return names.some((name) => wanted.has(name.toLowerCase()));
  });
}

// The most recent rejection is what matters; the whole history is one `canon why --history` away.
export function rejectionLines(module: CanonModule): string[] {
  const { rejectedBefore: words } = messages.catalog;
  const last = lastRejection(module);
  if (last === undefined) return [];

  const { transition, count } = last;
  const context = [transition.context?.version, transition.context?.stack, transition.context?.project].filter(
    (part): part is string => part !== undefined,
  );
  return [
    words.headline(module.label ?? module.id, transition.at, transition.by, count),
    ...(transition.reason === undefined ? [] : [words.reason(transition.reason)]),
    ...(context.length === 0 ? [] : [words.context(context.join(', '))]),
    ...(module.reconsiderWhen === undefined ? [] : [words.reconsiderWhen(module.reconsiderWhen)]),
  ];
}

export type Evidence = { caseId: string; at: string; commit: string; dirty: boolean };

export type EvidenceReport = {
  valid: Evidence[];
  // Passing cases recorded against versions that have since moved: they say nothing about today's.
  stale: string[];
  failed: string[];
};

// The packages that decide whether a case still speaks for the module: what it installs, in any variant.
const packagesOf = (module: CanonModule): string[] => [
  ...(module.packages ?? []),
  ...Object.values(module.variants ?? {}),
];

// A matrix case counts when it named the module, passed, and ran against the versions canon holds now.
export function evidenceFor(
  module: CanonModule,
  results: MatrixResults,
  manifest: VersionManifest,
  // Whether what a case is built from changed since its result was written (`canon matrix --changed` asks the same):
  // such a result says nothing about today's catalog.
  changedSince: (caseId: string) => boolean = () => false,
): EvidenceReport {
  const report: EvidenceReport = { valid: [], stale: [], failed: [] };
  const current = (name: string): string | undefined => (manifest.packages[name] ?? manifest.tools?.[name])?.resolved;

  for (const [caseId, result] of Object.entries(results.results)) {
    if (!result.modules.includes(module.id)) continue;
    if (!result.passed) {
      report.failed.push(caseId);
      continue;
    }
    const moved =
      changedSince(caseId) ||
      packagesOf(module).some((name) => current(name) !== undefined && result.versions[name] !== current(name));
    if (moved) report.stale.push(caseId);
    else report.valid.push({ caseId, at: result.at, commit: result.canon.commit, dirty: result.canon.dirty });
  }
  return report;
}

export const evidenceLabel = (evidence: Evidence): string => `${evidence.caseId}@${evidence.commit || 'unknown'}`;
