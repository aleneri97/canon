import { join } from 'node:path';
import {
  CHANNEL,
  FILE,
  INDENT,
  MATRIX_KIND,
  MATRIX_STEP,
  REFRESH_VERIFY_DIR,
  SYMBOL,
  VERIFY_COPY,
  VERIFY_SKIP,
} from './constants.ts';
import { formatJson, today, ui } from './core.ts';
import { copyCatalog, removeFiles, writeCatalogFiles } from './engine.ts';
import { logOf, reasonFrom } from './failure-report.ts';
import { textOf } from './fingerprint.ts';
import { runMatrix, selectCases } from './matrix-run.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { loadModules } from './modules.ts';
import type { Fetcher, Finding, Located } from './refresh.ts';
import {
  fetchJson,
  findRefresh,
  installedBy,
  proposeManifest,
  versionsBetween,
  withHold,
  withoutHold,
} from './refresh.ts';
import { compare, parse } from './semver.ts';
import type { VersionManifest } from './versions.ts';
import { loadVersions, withChecked } from './versions.ts';

export { reasonFrom } from './failure-report.ts';

export type Change = Extract<Finding, { kind: 'change' }>;

// One case that did not pass: where it stopped and the line of its log that says why.
export type Failure = { id: string; step: string; reason: string };

// Empty means every case passed. The real one runs the matrix on a copy of the catalog; a test passes its own.
export type Verifier = (manifest: VersionManifest, caseIds: string[]) => Promise<Failure[]>;

const PLACEHOLDER = '0.0.0';

const isChange = (finding: Finding): finding is Change => finding.kind === 'change';

// A hold that `refresh --verify` wrote for a version that failed, whose newer version has now shipped.
const isRetry = (finding: Finding): finding is Extract<Finding, { kind: 'held' }> =>
  finding.kind === 'held' && finding.hold.broken === true && finding.released && finding.at.entry.pin === undefined;

// A major version of a package on latest-stable is where an API breaks: it waits for --majors. A latest-minor
// package never crosses one by itself, and a 0.0.0 placeholder has no major to cross from.
export function isMajorJump(change: Change): boolean {
  const { entry } = change.at;
  if (entry.channel !== CHANNEL.latestStable || entry.resolved === PLACEHOLDER) return false;
  const from = parse(entry.resolved)?.major;
  const to = parse(change.to)?.major;
  return from !== undefined && to !== undefined && to > from;
}

export function splitMajors(changes: Change[], includeMajors: boolean): { apply: Change[]; withheld: Change[] } {
  const majors = changes.filter(isMajorJump);
  return includeMajors
    ? { apply: changes, withheld: [] }
    : { apply: changes.filter((change) => !majors.includes(change)), withheld: majors };
}

// The modules a changed entry reaches: the ones that install the package, and the ones whose templates read its value.
function modulesUsing(
  at: Located,
  modules: CanonModule[],
  texts: Map<string, string>,
  manifest: VersionManifest,
): string[] {
  const value = at.entry.templateValue;
  const needles = value === undefined ? [] : [`{{${value}}}`, `{{${value}Pin}}`];
  return modules
    .filter(
      (module) =>
        installedBy(module, manifest).some((installed) => installed.name === at.name) ||
        needles.some((needle) => (texts.get(module.id) ?? '').includes(needle)),
    )
    .map((module) => module.id);
}

// What to run for a set of changes: the base cases of every recipe (they hold every module of the Default, so any
// change is seen at least there) and the case that exists for each module a change reaches, which tries it where a
// recipe does not already.
export function casesFor(
  canonRoot: string,
  changes: Located[],
  manifest: VersionManifest,
  modules: CanonModule[],
): string[] {
  const all = selectCases(canonRoot, undefined);
  const texts = new Map(modules.map((module) => [module.id, textOf(module)]));
  const affected = changes.flatMap((at) => modulesUsing(at, modules, texts, manifest));
  const always = all.filter((entry) => entry.kind === MATRIX_KIND.base || entry.kind === MATRIX_KIND.extra);
  const specific = all.filter((entry) =>
    entry.kind === MATRIX_KIND.pair
      ? entry.modules.some((id) => affected.includes(id))
      : affected.some((id) => entry.id.endsWith(`with-${id}`)),
  );
  return [...new Set([...always, ...specific].map((entry) => entry.id))];
}

// Runs the matrix on a copy of the catalog whose versions.json is the proposal, so the real one is never touched.
export function matrixVerifier(canonRoot: string, options: { jobs: number; stamp: string }): Verifier {
  let round = 0;
  const base = join(canonRoot, REFRESH_VERIFY_DIR);

  return async (manifest, caseIds) => {
    round += 1;
    const name = `${options.stamp}/${round}`;
    const root = join(base, name);
    copyCatalog(canonRoot, root, VERIFY_COPY, VERIFY_SKIP);
    writeCatalogFiles(root, [{ path: FILE.versions, content: formatJson(manifest) }]);

    const run = await runMatrix(root, { ids: caseIds, jobs: options.jobs, keep: false, stamp: 'run', quiet: true });
    const failures = Object.entries(run.results)
      .filter(([, result]) => !result.passed)
      .map(([id, result]) => {
        const step = result.failedStep ?? MATRIX_STEP.create;
        return { id, step, reason: reasonFrom(logOf(run.runDir, id, step)) };
      });

    // A failed project is hundreds of megabytes; its log is what is worth keeping.
    removeFiles(
      run.runDir,
      failures.map((failure) => failure.id),
    );
    if (failures.length === 0) removeFiles(base, [name]);
    return failures;
  };
}

export type VerifyOptions = {
  majors: boolean;
  dryRun: boolean;
  jobs: number;
  fetcher?: Fetcher;
  modules?: CanonModule[];
  today?: string;
  now?: number;
  verifier?: Verifier;
  // Tests pass their own; the real one reads the catalog.
  cases?: (changes: Located[]) => string[];
  stamp?: string;
};

type Held = { change: Change; failure: Failure };

export async function refreshVerify(canonRoot: string, options: VerifyOptions): Promise<number> {
  const { refreshVerify: words } = messages;
  const day = options.today ?? today();
  const fetcher = options.fetcher ?? fetchJson;
  const manifest = loadVersions(canonRoot);
  const modules = options.modules ?? [...loadModules(canonRoot).values()];
  const stamp = options.stamp ?? new Date().toISOString().replace(/[:.]/g, '-');
  const casesOf = options.cases ?? ((changes: Located[]) => casesFor(canonRoot, changes, manifest, modules));
  const say = (line: string): void => ui.say(`${INDENT}${line}`);

  ui.say();
  say(ui.bold(words.title));
  ui.say();

  const findings = await findRefresh(manifest, {
    fetcher,
    today: day,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const unchecked = findings.filter(
    (finding): finding is Extract<Finding, { kind: 'failed' }> => finding.kind === 'failed',
  );
  if (unchecked.length > 0) {
    say(ui.warn(words.couldNotCheck(unchecked.length, unchecked[0]?.reason ?? '')));
    ui.say();
  }
  const retries = findings.filter(isRetry);
  const retried = new Set(retries.map((finding) => finding.at.name));
  const again: Change[] = retries.map((finding) => ({ kind: 'change', at: finding.at, to: finding.candidate }));
  const { apply, withheld } = splitMajors([...findings.filter(isChange), ...again], options.majors);
  for (const finding of retries) {
    if (apply.some((change) => change.at.name === finding.at.name)) {
      say(ui.dim(words.retryingHold(finding.at.name, finding.hold.until, finding.candidate)));
    }
  }

  if (withheld.length > 0) {
    say(ui.bold(words.majorsGroup));
    for (const change of withheld) {
      say(`  ${change.at.name.padEnd(28)}${words.majorLine(change.at.entry.resolved, change.to)}`);
    }
    ui.say();
  }
  if (apply.length === 0) {
    // A pinned entry is never looked up, so it says nothing about the network.
    const lookedUp = findings.filter(
      (finding) => finding.kind !== 'current' || finding.at.entry.channel !== CHANNEL.pinned,
    );
    if (unchecked.length === lookedUp.length) {
      say(ui.bad(words.nothingChecked));
      ui.say();
      return 1;
    }
    say(words.nothingToVerify);
    if (!options.dryRun) {
      writeCatalogFiles(canonRoot, [{ path: FILE.versions, content: formatJson(withChecked(manifest, day)) }]);
    }
    ui.say();
    return 0;
  }

  const planned = casesOf(apply.map((change) => change.at)).length;
  if (options.dryRun) {
    say(ui.dim(words.dryRun(apply.length, planned)));
    ui.say();
    return 0;
  }
  say(words.plan(apply.length, planned));

  const verifier = options.verifier ?? matrixVerifier(canonRoot, { jobs: options.jobs, stamp });
  const passes = async (subset: Change[], ids: string[]): Promise<Failure[]> => {
    const proposal = await proposeManifest(manifest, subset, modules, fetcher, day);
    return verifier(proposal.final, ids);
  };

  // Splitting the suspects in halves finds each package that breaks the one case with few runs; a pair that only
  // breaks together is reported, not guessed.
  const culpritsFor = async (suspects: Change[], id: string): Promise<Change[]> => {
    if (suspects.length === 0) return [];
    say(ui.dim(words.probing(suspects.map((change) => change.at.name).join(', '))));
    if ((await passes(suspects, [id])).length === 0) return [];
    if (suspects.length === 1) return suspects;
    const middle = Math.ceil(suspects.length / 2);
    return [...(await culpritsFor(suspects.slice(0, middle), id)), ...(await culpritsFor(suspects.slice(middle), id))];
  };

  // The newest release below a broken one that still passes the case that broke, found by halving the list: the
  // package moves as far as it can instead of staying where it was.
  const lowerFor = async (broken: Change, id: string): Promise<Change | undefined> => {
    const between = await versionsBetween(broken.at, broken.to, {
      fetcher,
      now: options.now ?? Date.now(),
      majors: options.majors,
    });
    if (between.length === 0) return undefined;
    say(words.lowering(broken.at.name, broken.to, between.length));
    let good = -1;
    let bad = between.length;
    while (bad - good > 1) {
      const middle = Math.floor((good + bad) / 2);
      const probe: Change = { ...broken, to: between[middle] as string };
      if ((await passes([probe], [id])).length === 0) good = middle;
      else bad = middle;
    }
    const version = between[good];
    if (version === undefined) return undefined;
    say(words.lowered(broken.at.name, version));
    return { ...broken, to: version };
  };

  let current = [...apply];
  const held: Held[] = [];
  let round = 0;
  let final: VersionManifest = manifest;

  for (;;) {
    round += 1;
    const ids = casesOf(current.map((change) => change.at));
    say(words.round(round, ids.length));
    const proposal = await proposeManifest(manifest, current, modules, fetcher, day);
    let failures = await verifier(proposal.final, ids);
    // A scaffolder or a registry can fail once under load: a case counts as broken only if it fails twice.
    if (failures.length > 0) {
      say(words.retrying(failures.length));
      failures = await verifier(
        proposal.final,
        failures.map((failure) => failure.id),
      );
    }

    // A case that fails without any change as well is not a package's doing (a host that is down, an upstream
    // template that moved): blaming it would hold back versions that did nothing.
    if (failures.length > 0) {
      const baseline = await verifier(
        manifest,
        failures.map((failure) => failure.id),
      );
      const unrelated = failures.filter((failure) => baseline.some((other) => other.id === failure.id));
      for (const failure of unrelated) say(ui.dim(words.preexisting(failure.id, failure.step, failure.reason)));
      failures = failures.filter((failure) => !unrelated.includes(failure));
    }

    if (failures.length === 0) {
      final = proposal.final;
      say(ui.ok(words.allPassed));
      break;
    }
    for (const failure of failures)
      say(ui.bad(`${SYMBOL.cross} ${words.caseFailed(failure.id, failure.step, failure.reason)}`));

    const [first] = failures;
    if (first === undefined) break;
    const suspects = current.filter((change) => casesOf([change.at]).includes(first.id));
    say(words.searching(first.id, suspects.length));
    let culprits = await culpritsFor(suspects, first.id);
    // A case that every recipe also runs can fail for a change that has no module of its own in it.
    if (culprits.length === 0 && suspects.length < current.length) {
      say(words.widening(first.id, current.length));
      culprits = await culpritsFor(current, first.id);
    }
    if (culprits.length === 0) {
      say(ui.bad(words.unexplained));
      ui.say();
      return 1;
    }
    for (const change of culprits) {
      held.push({ change, failure: first });
      say(words.culprit(change.at.name, change.to));
    }
    current = current.filter((change) => !culprits.includes(change));
    for (const change of culprits) {
      const lower = await lowerFor(change, first.id);
      if (lower !== undefined) current.push(lower);
    }
    if (current.length === 0) break;
  }

  // A package can break at several versions on the way down: the hold keeps the newest one that failed.
  const newest = held.filter(
    ({ change }) =>
      !held.some((other) => other.change.at.name === change.at.name && compare(other.change.to, change.to) > 0),
  );
  let next = final;
  for (const { change, failure } of newest) {
    const reason = `refresh --verify: ${failure.id} failed at ${failure.step}: ${failure.reason}`;
    next = withHold(next, change.at.name, { until: change.to, reason, createdAt: day, broken: true });
  }
  for (const change of current) {
    if (retried.has(change.at.name) && !newest.some((entry) => entry.change.at.name === change.at.name)) {
      next = withoutHold(next, change.at.name);
    }
  }
  writeCatalogFiles(canonRoot, [{ path: FILE.versions, content: formatJson(withChecked(next, day)) }]);

  ui.say();
  if (current.length > 0) {
    say(ui.bold(words.groupApplied));
    for (const change of current) say(`  ${words.applied(change.at.name, change.at.entry.resolved, change.to)}`);
  } else {
    say(words.nothingApplied);
  }
  if (newest.length > 0) {
    ui.say();
    say(ui.bold(words.groupHeld));
    for (const { change, failure } of newest) say(`  ${words.held(change.at.name, change.to, failure.reason)}`);
    say(ui.dim(words.logsAt(join(REFRESH_VERIFY_DIR, stamp))));
  }
  ui.say();
  say(`${ui.ok(SYMBOL.check)} ${words.written(current.length, newest.length)}`);
  say(ui.dim(words.evidenceHint));
  ui.say();
  return 0;
}
