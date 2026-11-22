import {
  ANGULAR_CORE,
  ANGULAR_SCOPE,
  CANDIDATE_LIMIT,
  CANDIDATE_MAJORS,
  CHANNEL,
  CHOICE,
  COMMIT_PIN,
  ERROR_CODE,
  FETCH_POLICY,
  FILE,
  GITHUB_TOKEN_ENV,
  HTTP,
  INDENT,
  MIN_RELEASE_AGE_MS,
  SOURCE,
  SOURCE_URL,
  SYMBOL,
  UNRESOLVED_VERSION,
} from './constants.ts';
import { CanonError, formatJson, render, today, ui } from './core.ts';
import { writeCatalogFiles } from './engine.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { loadModules } from './modules.ts';
import { interactive, select } from './prompt.ts';
import { compare, highest, isStable, parse, satisfies } from './semver.ts';
import type { ChannelEntry, Constraint, Hold, VersionManifest } from './versions.ts';
import { loadVersions, templateValues, withChecked } from './versions.ts';

const SHORT_PIN = 7;
const TAG_PREFIX = /^v/;

// Parsed JSON, or a thrown CanonError. Tests pass their own so they never touch the network.
export type Fetcher = (url: string, headers: Record<string, string>) => Promise<unknown>;

type FetchOptions = {
  fetchImpl?: typeof fetch;
  concurrency?: number;
  retries?: number;
  backoffMs?: number;
  timeoutMs?: number;
};

const transient = (status: number): boolean =>
  status === FETCH_POLICY.retryStatus || status >= FETCH_POLICY.serverErrorFrom;

// A fetcher that never has more than `concurrency` requests in flight and retries what a second try can fix: a
// dropped connection, a 429 or a 5xx. Any other status is an answer and fails at once.
export function createFetchJson(options: FetchOptions = {}): Fetcher {
  const request = options.fetchImpl ?? fetch;
  const concurrency = options.concurrency ?? FETCH_POLICY.concurrency;
  const retries = options.retries ?? FETCH_POLICY.retries;
  const backoffMs = options.backoffMs ?? FETCH_POLICY.backoffMs;
  const timeoutMs = options.timeoutMs ?? FETCH_POLICY.timeoutMs;
  const waiting: Array<() => void> = [];
  let running = 0;

  const acquire = async (): Promise<void> => {
    if (running < concurrency) {
      running += 1;
      return;
    }
    await new Promise<void>((resume) => waiting.push(resume));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  };

  const attempt = async (url: string, headers: Record<string, string>, left: number): Promise<unknown> => {
    // Not AbortSignal.timeout: its timer does not keep Node running, so a request that never answers could let the
    // process end before the request is abandoned.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const retry = async (): Promise<unknown> => {
      clearTimeout(timer);
      await new Promise((resume) => setTimeout(resume, backoffMs * (retries - left + 1)));
      return attempt(url, headers, left - 1);
    };
    try {
      let response: Response;
      try {
        response = await request(url, {
          headers: { 'User-Agent': HTTP.userAgent, ...headers },
          signal: controller.signal,
        });
      } catch (error) {
        if (left === 0) throw error;
        return await retry();
      }
      if (!response.ok) {
        if (transient(response.status) && left > 0) return await retry();
        throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.httpStatus(url, response.status));
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  };

  return async (url, headers) => {
    await acquire();
    try {
      return await attempt(url, headers, retries);
    } finally {
      release();
    }
  };
}

export const fetchJson: Fetcher = createFetchJson();

export type Section = 'runtime' | 'packageManager' | 'packages' | 'tools';

export type Located = { section: Section; name: string; entry: ChannelEntry };

export type Finding =
  | { kind: 'change'; at: Located; to: string; pin?: string }
  | { kind: 'current'; at: Located }
  | { kind: 'held'; at: Located; hold: Hold; candidate: string; latest: string; released: boolean }
  | { kind: 'upcoming'; at: Located; cycle: string; from: string }
  | { kind: 'byHand'; at: Located; to: string }
  | { kind: 'failed'; at: Located; reason: string };

type Source = { kind: 'npm' | 'github' | 'pypi' | 'endoflife'; id: string };

// `candidate` follows the entry's channel; `latest` is the newest stable release at all, which is
// what decides whether a hold's `until` has shipped.
type Resolution = { candidate: string; latest: string; tag?: string; upcoming?: { cycle: string; from: string } };

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown, url: string): string => {
  if (typeof value !== 'string' || value === '') {
    throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unexpected(url));
  }
  return value;
};

// A version read from a registry is about to be written into a manifest, a workflow or a command: text that cannot
// be read as a version is an unexpected answer, not a candidate.
const version = (value: unknown, url: string): string => {
  const found = text(value, url);
  if (parse(found) === undefined) throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unexpected(url));
  return found;
};

export function locate(manifest: VersionManifest): Located[] {
  return [
    ...Object.entries(manifest.runtime).map(([name, entry]) => ({ section: 'runtime' as const, name, entry })),
    { section: 'packageManager', name: manifest.packageManager.name, entry: manifest.packageManager },
    ...Object.entries(manifest.packages).map(([name, entry]) => ({ section: 'packages' as const, name, entry })),
    ...Object.entries(manifest.tools ?? {}).map(([name, entry]) => ({ section: 'tools' as const, name, entry })),
  ];
}

function sourceOf(at: Located): Source | undefined {
  const { source } = at.entry;
  if (source === SOURCE.npm) return { kind: 'npm', id: at.name };
  const prefixes = [
    [SOURCE.npmPrefix, 'npm'],
    [SOURCE.githubPrefix, 'github'],
    [SOURCE.pypiPrefix, 'pypi'],
    [SOURCE.endoflifePrefix, 'endoflife'],
  ] as const;
  const match = prefixes.find(([prefix]) => source.startsWith(prefix));
  return match === undefined ? undefined : { kind: match[1], id: source.slice(match[0].length) };
}

const githubHeaders = (): Record<string, string> => {
  const token = process.env[GITHUB_TOKEN_ENV];
  return {
    Accept: HTTP.githubJson,
    ...(token === undefined || token === '' ? {} : { Authorization: `Bearer ${token}` }),
  };
};

// A candidate that pnpm would refuse for being too new (minimumReleaseAge) is replaced by the newest release old enough,
// or by what is already resolved, so a refresh never proposes something the next `create` cannot install.
async function matured(
  url: string,
  entry: ChannelEntry,
  candidate: string,
  fetcher: Fetcher,
  now: number,
): Promise<string> {
  if (compare(candidate, entry.resolved) <= 0) return candidate;

  const times = record(record(await fetcher(url, {})).time);
  const old = (version: string): boolean => now - Date.parse(text(times[version], url)) >= MIN_RELEASE_AGE_MS;
  if (old(candidate)) return candidate;

  const sameMajor = (version: string): boolean =>
    entry.channel !== CHANNEL.latestMinor || parse(version)?.major === parse(candidate)?.major;
  const eligible = Object.keys(times).filter(
    (version) =>
      isStable(version) &&
      compare(version, entry.resolved) > 0 &&
      compare(version, candidate) < 0 &&
      sameMajor(version) &&
      old(version),
  );
  return highest(eligible) ?? entry.resolved;
}

// The releases a package could still take between what it has and a version that broke, oldest first: stable,
// old enough for pnpm, and (unless a major is allowed) inside the major it has. Anything that cannot be listed
// (not an npm package, a commit pin, a registry that does not answer) has none, so the caller holds as before.
export async function versionsBetween(
  at: Located,
  below: string,
  options: { fetcher: Fetcher; now: number; majors: boolean },
): Promise<string[]> {
  const source = sourceOf(at);
  if (source?.kind !== 'npm' || at.entry.pin !== undefined) return [];
  const url = `${SOURCE_URL.npm}/${source.id}`;
  try {
    const times = record(record(await options.fetcher(url, {})).time);
    const major = parse(at.entry.resolved)?.major;
    return Object.keys(times)
      .filter(
        (version) =>
          isStable(version) &&
          compare(version, at.entry.resolved) > 0 &&
          compare(version, below) < 0 &&
          (options.majors || parse(version)?.major === major) &&
          options.now - Date.parse(text(times[version], url)) >= MIN_RELEASE_AGE_MS,
      )
      .sort(compare);
  } catch {
    return [];
  }
}

async function fromNpm(id: string, entry: ChannelEntry, fetcher: Fetcher, now: number): Promise<Resolution> {
  const url = `${SOURCE_URL.npm}/${id}`;

  // A package nobody has resolved has no major to follow, so its first resolution is the newest stable release.
  if (entry.channel !== CHANNEL.latestMinor || entry.resolved === UNRESOLVED_VERSION) {
    const latest = version(record(await fetcher(`${url}/latest`, {})).version, url);
    return { candidate: await matured(url, entry, latest, fetcher, now), latest };
  }

  const document = record(await fetcher(url, { Accept: HTTP.npmAbbreviated }));
  const latest = version(record(document['dist-tags']).latest, url);
  const major = parse(entry.resolved)?.major;
  const sameMajor = Object.keys(record(document.versions)).filter(
    (version) => isStable(version) && parse(version)?.major === major,
  );
  const candidate = highest(sameMajor);
  if (candidate === undefined) throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.noVersion(url));
  return { candidate: await matured(url, entry, candidate, fetcher, now), latest };
}

type Cycle = { cycle: string; lts: unknown; support: unknown; eol: unknown };

// endoflife.date gives each field as a date, or as a boolean when there is none (`eol: false`: not ended).
async function fromEndoflife(id: string, entry: ChannelEntry, day: string, fetcher: Fetcher): Promise<Resolution> {
  const url = `${SOURCE_URL.endoflife}/${id}.json`;
  const raw = await fetcher(url, {});
  if (!Array.isArray(raw)) throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unexpected(url));

  const cycles: Cycle[] = raw.map((item) => {
    const cycle = record(item);
    return { cycle: String(cycle.cycle), lts: cycle.lts, support: cycle.support, eol: cycle.eol };
  });
  const dated = (value: unknown): value is string => typeof value === 'string';
  const isLts = (cycle: Cycle): cycle is Cycle & { lts: string } => dated(cycle.lts) && cycle.lts <= day;
  const supported = (cycle: Cycle): boolean => cycle.support === true || (dated(cycle.support) && cycle.support > day);
  const alive = (cycle: Cycle): boolean => cycle.eol === false || (dated(cycle.eol) && cycle.eol > day);

  const pools: Record<string, Cycle[]> = {
    [CHANNEL.ltsActive]: cycles.filter((cycle) => isLts(cycle) && supported(cycle)),
    [CHANNEL.ltsMaintenance]: cycles.filter((cycle) => isLts(cycle) && !supported(cycle) && alive(cycle)),
  };
  const pool = pools[entry.channel];
  if (pool === undefined) {
    throw new CanonError(
      ERROR_CODE.SOURCE_FAILED,
      messages.refresh.unsupportedChannel(entry.channel, 'endoflife.date'),
    );
  }

  const candidate = highest(pool.map((cycle) => cycle.cycle));
  if (candidate === undefined) throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.noVersion(url));
  version(candidate, url);

  // An LTS already announced but not started yet: shown, never applied before its date.
  const next = cycles
    .filter((cycle) => dated(cycle.lts) && cycle.lts > day)
    .sort((a, b) => compare(a.cycle, b.cycle))
    .at(-1);
  const upcoming =
    entry.channel === CHANNEL.ltsActive && next !== undefined && dated(next.lts)
      ? { cycle: next.cycle, from: next.lts }
      : undefined;

  return { candidate, latest: candidate, ...(upcoming === undefined ? {} : { upcoming }) };
}

// npm is held back by its publish time; a GitHub release has one too, and the same day of waiting applies: a release
// younger than pnpm's minimum age is seen but not proposed, so a hijacked tag has a day to be noticed.
async function fromGithub(repo: string, entry: ChannelEntry, fetcher: Fetcher, now: number): Promise<Resolution> {
  const url = `${SOURCE_URL.github}/repos/${repo}/releases/latest`;
  const release = record(await fetcher(url, githubHeaders()));
  const tag = text(release.tag_name, url);
  const latest = version(tag.replace(TAG_PREFIX, ''), url);
  const published = release.published_at === undefined ? undefined : Date.parse(text(release.published_at, url));
  if (published !== undefined && Number.isNaN(published)) {
    throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unexpected(url));
  }
  const tooNew = published !== undefined && now - published < MIN_RELEASE_AGE_MS && compare(latest, entry.resolved) > 0;
  return { candidate: tooNew ? entry.resolved : latest, latest, tag };
}

async function commitOf(repo: string, tag: string, fetcher: Fetcher): Promise<string> {
  const url = `${SOURCE_URL.github}/repos/${repo}/commits/${tag}`;
  const sha = text(record(await fetcher(url, githubHeaders())).sha, url);
  if (!COMMIT_PIN.test(sha)) throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unexpected(url));
  return sha;
}

async function fromPypi(id: string, fetcher: Fetcher): Promise<Resolution> {
  const url = `${SOURCE_URL.pypi}/${id}/json`;
  const latest = version(record(record(await fetcher(url, {})).info).version, url);
  return { candidate: latest, latest };
}

function resolve(source: Source, at: Located, day: string, fetcher: Fetcher, now: number): Promise<Resolution> {
  if (source.kind === 'npm') return fromNpm(source.id, at.entry, fetcher, now);
  if (source.kind === 'endoflife') return fromEndoflife(source.id, at.entry, day, fetcher);
  if (at.entry.channel !== CHANNEL.latestStable) {
    throw new CanonError(ERROR_CODE.SOURCE_FAILED, messages.refresh.unsupportedChannel(at.entry.channel, source.kind));
  }
  return source.kind === 'github' ? fromGithub(source.id, at.entry, fetcher, now) : fromPypi(source.id, fetcher);
}

async function examine(
  at: Located,
  hold: Hold | undefined,
  day: string,
  fetcher: Fetcher,
  now: number,
): Promise<Finding[]> {
  if (at.entry.channel === CHANNEL.pinned) return [{ kind: 'current', at }];

  const source = sourceOf(at);
  if (source === undefined) return [{ kind: 'failed', at, reason: messages.refresh.unknownSource(at.entry.source) }];

  try {
    const resolution = await resolve(source, at, day, fetcher, now);
    const found: Finding[] =
      resolution.upcoming === undefined ? [] : [{ kind: 'upcoming', at, ...resolution.upcoming }];

    // A hold freezes `resolved` whatever the source says; it only reports when its version has shipped.
    if (hold !== undefined) {
      const released =
        compare(resolution.latest, hold.until) >= (hold.broken === true ? 1 : 0) &&
        (hold.broken !== true || compare(resolution.candidate, hold.until) > 0);
      return [
        ...found,
        { kind: 'held', at, hold, candidate: resolution.candidate, latest: resolution.latest, released },
      ];
    }

    // Only forward: a registry whose `latest` moved back is not a reason to downgrade.
    if (compare(resolution.candidate, at.entry.resolved) <= 0) return [...found, { kind: 'current', at }];

    const to = resolution.candidate;
    if (at.entry.pin === undefined) return [...found, { kind: 'change', at, to }];
    if (source.kind !== 'github' || resolution.tag === undefined || !COMMIT_PIN.test(at.entry.pin)) {
      return [...found, { kind: 'byHand', at, to }];
    }
    return [...found, { kind: 'change', at, to, pin: await commitOf(source.id, resolution.tag, fetcher) }];
  } catch (error) {
    return [{ kind: 'failed', at, reason: error instanceof Error ? error.message : String(error) }];
  }
}

export async function findRefresh(
  manifest: VersionManifest,
  options: { fetcher: Fetcher; today: string; now?: number; only?: string },
): Promise<Finding[]> {
  const now = options.now ?? Date.now();
  const found = await Promise.all(
    locate(manifest)
      .filter((at) => options.only === undefined || at.name === options.only)
      .map((at) => examine(at, manifest.holds[at.name], options.today, options.fetcher, now)),
  );
  return found.flat();
}

// A copy of the manifest with the changes applied; `_comment` and every other key survive untouched.
export function applyFindings(manifest: VersionManifest, findings: Finding[], day: string): VersionManifest {
  const next = structuredClone(manifest);

  for (const finding of findings) {
    if (finding.kind !== 'change') continue;
    const { section, name } = finding.at;
    const target =
      section === 'packageManager'
        ? next.packageManager
        : section === 'tools'
          ? next.tools?.[name]
          : next[section][name];
    if (target === undefined) continue;
    target.resolved = finding.to;
    target.resolvedAt = day;
    if (finding.pin !== undefined) target.pin = finding.pin;
  }

  return next;
}

// What refresh found for one package a module installs. `previous` is the range versions.json had.
export type Derivation =
  | {
      kind: 'derived';
      module: string;
      package: string;
      from: string;
      version: string;
      range: string;
      previous?: string;
    }
  | { kind: 'dropped'; module: string; package: string; from: string; previous: string }
  | { kind: 'failed'; module: string; from: string; reason: string };

export const isConstraintChange = (derivation: Derivation): boolean =>
  derivation.kind === 'dropped' || (derivation.kind === 'derived' && derivation.range !== derivation.previous);

// A package canon chooses the version of has its own entry; the scaffolder's own packages are checked against its CLI.
const controlled = (name: string, manifest: VersionManifest): boolean =>
  name in manifest.packages || name.startsWith(ANGULAR_SCOPE);

type Installed = { name: string; version: string };

// Every @angular/* package a module peers on shares one version, so the same range on several of them says
// one thing: keep the first (core when there). Ranges that differ (@angular/ssr follows the CLI) stay.
function oneAngularPerRange(peers: [string, unknown][]): [string, unknown][] {
  const seen = new Set<string>();
  const ordered = [...peers].sort(([a], [b]) => (a === ANGULAR_CORE ? -1 : b === ANGULAR_CORE ? 1 : 0));
  return ordered.filter(([name, range]) => {
    if (!name.startsWith(ANGULAR_SCOPE)) return true;
    if (seen.has(String(range))) return false;
    seen.add(String(range));
    return true;
  });
}

// Everything a module installs with a version canon knows: its packages, the packages of its variants, and
// what a scaffolder brings along at a version given as a template.
export function installedBy(
  module: CanonModule,
  manifest: VersionManifest,
  capabilities?: ReadonlySet<string>,
): Installed[] {
  const variants = Object.entries(module.variants ?? {})
    .filter(([capability]) => capabilities === undefined || capabilities.has(capability))
    .map(([, name]) => name);
  const named = [...(module.packages ?? []), ...variants];
  const own = named.flatMap((name) => {
    const entry = manifest.packages[name];
    return entry === undefined ? [] : [{ name, version: entry.resolved }];
  });
  const along = Object.entries(module.alsoInstalls ?? {}).map(([name, version]) => ({
    name,
    version: render(version, templateValues(manifest)),
  }));
  return [...own, ...along].filter((item, index, all) => all.findIndex((other) => other.name === item.name) === index);
}

const keyOf = (module: string, from: string, name = ''): string => `${module}\u0000${from}\u0000${name}`;

// Reads each installed package's peer dependencies at the exact version canon would install, so a new
// Angular brings its own ranges. Only peers on packages canon chooses (or checks) are kept.
export async function deriveConstraints(
  modules: CanonModule[],
  manifest: VersionManifest,
  fetcher: Fetcher,
): Promise<Derivation[]> {
  const documents = new Map<string, Promise<Record<string, unknown>>>();
  const peersOf = (item: Installed): Promise<Record<string, unknown>> => {
    const url = `${SOURCE_URL.npm}/${item.name}/${item.version}`;
    const cached = documents.get(url);
    if (cached !== undefined) return cached;
    const fetched = fetcher(url, {}).then((body) => record(record(body).peerDependencies));
    documents.set(url, fetched);
    return fetched;
  };
  const previous = Object.entries(manifest.constraints ?? {}).flatMap(([module, list]) =>
    list.map((constraint) => ({ module, constraint })),
  );

  const found = await Promise.all(
    modules.flatMap((module) =>
      installedBy(module, manifest).map(async (item): Promise<Derivation[]> => {
        try {
          const peers = await peersOf(item);
          return oneAngularPerRange(
            Object.entries(peers).filter(
              ([name, range]) => name !== item.name && typeof range === 'string' && controlled(name, manifest),
            ),
          ).map(([name, range]): Derivation => {
            const before = previous.find(
              (entry) =>
                entry.module === module.id && entry.constraint.from === item.name && entry.constraint.package === name,
            );
            return {
              kind: 'derived',
              module: module.id,
              package: name,
              from: item.name,
              version: item.version,
              range: range as string,
              ...(before === undefined ? {} : { previous: before.constraint.range }),
            };
          });
        } catch (error) {
          return [
            {
              kind: 'failed',
              module: module.id,
              from: item.name,
              reason: error instanceof Error ? error.message : String(error),
            },
          ];
        }
      }),
    ),
  );

  const derivations = found.flat();
  // A package a module stopped declaring, or a module that is gone, is dropped, unless its source failed to read.
  const seen = new Set(
    derivations.flatMap((entry) => (entry.kind === 'derived' ? [keyOf(entry.module, entry.from, entry.package)] : [])),
  );
  const failedSources = new Set(
    derivations.flatMap((entry) => (entry.kind === 'failed' ? [keyOf(entry.module, entry.from)] : [])),
  );
  const dropped = previous
    .filter(
      ({ module, constraint }) =>
        !seen.has(keyOf(module, constraint.from, constraint.package)) &&
        !failedSources.has(keyOf(module, constraint.from)),
    )
    .map(
      ({ module, constraint }): Derivation => ({
        kind: 'dropped',
        module,
        package: constraint.package,
        from: constraint.from,
        previous: constraint.range,
      }),
    );

  return [...derivations, ...dropped];
}

// An unchanged range keeps its date, and a source that failed to read keeps its last known ranges.
export function applyConstraints(manifest: VersionManifest, derivations: Derivation[], day: string): VersionManifest {
  const next = structuredClone(manifest);
  const failedSources = new Set(
    derivations.flatMap((entry) => (entry.kind === 'failed' ? [keyOf(entry.module, entry.from)] : [])),
  );
  const constraints: Record<string, Constraint[]> = {};
  const add = (module: string, constraint: Constraint): void => {
    constraints[module] = [...(constraints[module] ?? []), constraint];
  };

  for (const [module, list] of Object.entries(manifest.constraints ?? {})) {
    for (const constraint of list) {
      if (failedSources.has(keyOf(module, constraint.from))) add(module, constraint);
    }
  }
  for (const derivation of derivations) {
    if (derivation.kind !== 'derived') continue;
    const kept = manifest.constraints?.[derivation.module]?.find(
      (constraint) => constraint.from === derivation.from && constraint.package === derivation.package,
    );
    add(
      derivation.module,
      kept !== undefined && kept.range === derivation.range && kept.version === derivation.version
        ? kept
        : {
            package: derivation.package,
            range: derivation.range,
            from: derivation.from,
            version: derivation.version,
            reason: messages.refresh.constraintReason(
              derivation.from,
              parse(derivation.version)?.major ?? derivation.version,
              derivation.package,
              derivation.range,
            ),
            derivedAt: kept !== undefined && kept.range === derivation.range ? kept.derivedAt : day,
          },
    );
  }

  for (const list of Object.values(constraints)) {
    list.sort((a, b) => a.package.localeCompare(b.package) || a.from.localeCompare(b.from));
  }
  const ordered = Object.fromEntries(Object.entries(constraints).sort(([a], [b]) => a.localeCompare(b)));
  if (Object.keys(ordered).length === 0) delete next.constraints;
  else next.constraints = ordered;
  return next;
}

// What `create` may pick from, offline: the latest patch of each minor, no higher than canon's own number
// (a hold must never be overridden) and within its major or the one below, and only those some recorded
// range accepts (the others could never be the answer). The newest few, so versions.json stays readable.
export function candidatesFrom(versions: string[], own: string, ranges: string[]): string[] {
  const top = parse(own);
  if (top === undefined) return [];
  const byMinor = new Map<string, string>();

  for (const version of versions.filter(isStable)) {
    const parsed = parse(version);
    if (parsed === undefined || compare(version, own) > 0) continue;
    if (parsed.major > top.major || parsed.major < top.major - (CANDIDATE_MAJORS - 1)) continue;
    if (!ranges.some((range) => satisfies(version, range))) continue;
    const key = `${parsed.major}.${parsed.minor}`;
    const known = byMinor.get(key);
    if (known === undefined || compare(version, known) > 0) byMinor.set(key, version);
  }
  return [...byMinor.values()].sort((a, b) => compare(b, a)).slice(0, CANDIDATE_LIMIT);
}

// Only for packages some module bounds and canon has an entry for; a failed read keeps the last list.
export async function deriveCandidates(
  manifest: VersionManifest,
  fetcher: Fetcher,
  only?: string,
): Promise<Record<string, string[]>> {
  const ranges = new Map<string, string[]>();
  for (const list of Object.values(manifest.constraints ?? {})) {
    for (const constraint of list) {
      ranges.set(constraint.package, [...(ranges.get(constraint.package) ?? []), constraint.range]);
    }
  }
  const found: Record<string, string[]> = {};

  await Promise.all(
    [...ranges]
      .filter(([name]) => name in manifest.packages && (only === undefined || name === only))
      .map(async ([name, bounds]) => {
        try {
          const document = record(await fetcher(`${SOURCE_URL.npm}/${name}`, { Accept: HTTP.npmAbbreviated }));
          found[name] = candidatesFrom(
            Object.keys(record(document.versions)),
            manifest.packages[name]?.resolved ?? '',
            bounds,
          );
        } catch {
          const kept = manifest.packages[name]?.candidates;
          if (kept !== undefined) found[name] = kept;
        }
      }),
  );
  return found;
}

// A package nothing bounds any more loses its list, so versions.json never carries stale ones.
export function applyCandidates(manifest: VersionManifest, found: Record<string, string[]>): VersionManifest {
  const next = structuredClone(manifest);
  for (const [name, entry] of Object.entries(next.packages)) {
    const list = found[name];
    if (list === undefined || list.length === 0) delete entry.candidates;
    else entry.candidates = list;
  }
  return next;
}

export function knows(manifest: VersionManifest, name: string): boolean {
  return locate(manifest).some((at) => at.name === name);
}

export function withHold(manifest: VersionManifest, name: string, hold: Hold): VersionManifest {
  const next = structuredClone(manifest);
  next.holds[name] = hold;
  return next;
}

export function withoutHold(manifest: VersionManifest, name: string): VersionManifest {
  const next = structuredClone(manifest);
  delete next.holds[name];
  return next;
}

const short = (pin: string): string => (COMMIT_PIN.test(pin) ? pin.slice(0, SHORT_PIN) : pin);

function describeFinding(finding: Finding, fromWidth: number): string {
  const { refresh: words } = messages;
  const { resolved, pin } = finding.at.entry;

  switch (finding.kind) {
    case 'change': {
      const pinText =
        finding.pin === undefined || pin === undefined ? '' : `  ${words.pin(short(pin), short(finding.pin))}`;
      return `${words.change(resolved.padEnd(fromWidth), finding.to)}${ui.dim(pinText)}`;
    }
    case 'held': {
      const status = finding.released
        ? ui.warn(
            finding.hold.broken === true
              ? words.heldRetry(finding.hold.until, finding.candidate)
              : words.heldReleased(finding.hold.until, finding.latest, finding.at.name),
          )
        : finding.hold.broken === true
          ? words.heldBroken(finding.hold.until)
          : words.heldStill(finding.hold.until);
      const wouldBe = finding.candidate === resolved ? '' : ` ${ui.dim(words.heldWouldBe(finding.candidate))}`;
      return `${resolved.padEnd(fromWidth)}  ${status}${wouldBe}${ui.dim(`  ${SYMBOL.bullet} ${finding.hold.reason}`)}`;
    }
    case 'upcoming':
      return words.upcoming(finding.cycle, finding.from);
    case 'byHand':
      return words.byHand(resolved.padEnd(fromWidth), finding.to);
    case 'failed':
      return ui.bad(finding.reason);
    case 'current':
      return resolved;
  }
}

const GROUPS = ['change', 'held', 'upcoming', 'byHand', 'failed'] as const;

function printFindings(findings: Finding[], day: string): void {
  const { refresh: words } = messages;
  const shown = findings.filter((finding) => finding.kind !== 'current');
  const width = Math.max(0, ...shown.map((finding) => finding.at.name.length));
  const fromWidth = Math.max(0, ...shown.map((finding) => finding.at.entry.resolved.length));

  ui.say();
  ui.say(`${INDENT}${ui.bold(words.title)}${INDENT}${ui.dim(words.header(FILE.versions, day))}`);

  for (const group of GROUPS) {
    const members = findings.filter((finding) => finding.kind === group);
    if (members.length === 0) continue;
    ui.say();
    ui.say(`${INDENT}${ui.accent(words.groups[group])}`);
    for (const finding of members) {
      ui.say(`${INDENT}${INDENT}${finding.at.name.padEnd(width)}${INDENT}${describeFinding(finding, fromWidth)}`);
    }
  }
}

function describeDerivation(derivation: Derivation, manifest: VersionManifest): string {
  const { refresh: words } = messages;
  if (derivation.kind === 'failed') return ui.bad(derivation.reason);
  if (derivation.kind === 'dropped') return ui.dim(words.constraintDropped(derivation.previous));

  const own = manifest.packages[derivation.package]?.resolved;
  const state =
    derivation.previous === undefined
      ? words.constraintNew
      : derivation.previous === derivation.range
        ? ''
        : words.constraintWas(derivation.previous);
  const outside =
    own === undefined || satisfies(own, derivation.range) ? '' : words.constraintOutside(derivation.package, own);
  const notes = [state, outside]
    .filter(Boolean)
    .map((note) => `  ${SYMBOL.bullet} ${note}`)
    .join('');
  return `${derivation.range}  ${ui.dim(words.constraintFrom(derivation.from, derivation.version))}${ui.dim(notes)}`;
}

// Unchanged constraints are not listed: the group answers "what moved", as the others do.
function printDerivations(derivations: Derivation[], manifest: VersionManifest): void {
  const shown = derivations.filter((derivation) => derivation.kind === 'failed' || isConstraintChange(derivation));
  if (shown.length === 0) return;
  const label = (derivation: Derivation): string =>
    derivation.kind === 'failed'
      ? messages.refresh.constraintFailedLabel(derivation.module, derivation.from)
      : messages.refresh.constraintLabel(derivation.module, derivation.package);
  const width = Math.max(...shown.map((derivation) => label(derivation).length));

  ui.say();
  ui.say(`${INDENT}${ui.accent(messages.refresh.groups.constraints)}`);
  for (const derivation of shown) {
    ui.say(`${INDENT}${INDENT}${label(derivation).padEnd(width)}${INDENT}${describeDerivation(derivation, manifest)}`);
  }
}

const sameList = (a: string[] | undefined, b: string[] | undefined): boolean =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

function printCandidates(before: VersionManifest, after: VersionManifest): string[] {
  const moved = Object.entries(after.packages).filter(
    ([name, entry]) => !sameList(entry.candidates, before.packages[name]?.candidates),
  );
  if (moved.length === 0) return [];
  const width = Math.max(...moved.map(([name]) => name.length));

  ui.say();
  ui.say(`${INDENT}${ui.accent(messages.refresh.groups.candidates)}`);
  for (const [name, entry] of moved) {
    const list = entry.candidates === undefined ? messages.refresh.candidatesRemoved : entry.candidates.join(', ');
    ui.say(`${INDENT}${INDENT}${name.padEnd(width)}${INDENT}${ui.dim(list)}`);
  }
  return moved.map(([name]) => name);
}

async function confirmApply(count: number): Promise<boolean> {
  const { refresh: words } = messages;
  const answer = await select(words.apply(count), [
    { value: CHOICE.yes, label: words.applyYes, recommended: true },
    { value: CHOICE.no, label: words.applyNo },
  ]);
  return answer.value === CHOICE.yes;
}

// The manifest a set of changes would produce: constraints derived from the versions it writes, so a new Angular
// brings its own range, and the candidates those constraints allow.
export async function proposeManifest(
  manifest: VersionManifest,
  findings: Finding[],
  modules: CanonModule[],
  fetcher: Fetcher,
  day: string,
): Promise<{ final: VersionManifest; derivations: Derivation[] }> {
  const resolved = applyFindings(manifest, findings, day);
  const derivations = await deriveConstraints(modules, resolved, fetcher);
  const constrained = applyConstraints(resolved, derivations, day);
  return { final: applyCandidates(constrained, await deriveCandidates(constrained, fetcher)), derivations };
}

// The manifest one package's change would produce. Constraints are rebuilt from what `deriveConstraints` read, so reading only the
// modules that install the package would erase everyone else's: theirs are put back as they were, and only the candidates of
// this package are looked at again.
export async function proposeOne(
  manifest: VersionManifest,
  findings: Finding[],
  modules: CanonModule[],
  fetcher: Fetcher,
  day: string,
  name: string,
): Promise<{ final: VersionManifest; derivations: Derivation[] }> {
  const mine = modules.filter((module) => installedBy(module, manifest).some((installed) => installed.name === name));
  const resolved = applyFindings(manifest, findings, day);
  const derivations = await deriveConstraints(mine, resolved, fetcher);
  const constrained = applyConstraints(resolved, derivations, day);

  const rebuilt = constrained.constraints ?? {};
  const others = Object.entries(manifest.constraints ?? {}).filter(
    ([module]) => !mine.some((entry) => entry.id === module),
  );
  const merged = Object.fromEntries([...others, ...Object.entries(rebuilt)].sort(([a], [b]) => a.localeCompare(b)));
  if (Object.keys(merged).length === 0) delete constrained.constraints;
  else constrained.constraints = merged;

  const found = await deriveCandidates(constrained, fetcher, name);
  const everyList = Object.fromEntries(
    Object.entries(constrained.packages).map(([other, entry]) => [
      other,
      other === name ? found[name] : entry.candidates,
    ]),
  );
  // `deriveConstraints` reports a constraint whose module it was not given as dropped: those modules were left out on purpose.
  const reported = derivations.filter(
    (derivation) => derivation.kind === 'failed' || mine.some((entry) => entry.id === derivation.module),
  );
  return { final: applyCandidates(constrained, everyList as Record<string, string[]>), derivations: reported };
}

export type RefreshOptions = {
  write: boolean;
  // One package (or tool): only it is looked at, and only what it brings with it is rewritten.
  only?: string;
  fetcher?: Fetcher;
  modules?: CanonModule[];
  today?: string;
  now?: number;
  // Asked only in a terminal and without --write; tests inject it.
  confirm?: (count: number) => Promise<boolean>;
};

export async function refresh(canonRoot: string, options: RefreshOptions): Promise<void> {
  const { refresh: words } = messages;
  const day = options.today ?? today();
  const fetcher = options.fetcher ?? fetchJson;
  const manifest = loadVersions(canonRoot);
  const modules = options.modules ?? [...loadModules(canonRoot).values()];
  if (options.only !== undefined && !knows(manifest, options.only)) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, words.onlyUnknown(options.only));
  }
  const findings = await findRefresh(manifest, {
    fetcher,
    today: day,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.only === undefined ? {} : { only: options.only }),
  });
  const { final, derivations } =
    options.only === undefined
      ? await proposeManifest(manifest, findings, modules, fetcher, day)
      : await proposeOne(manifest, findings, modules, fetcher, day, options.only);

  printFindings(findings, day);
  printDerivations(derivations, manifest);
  const candidatesMoved = printCandidates(manifest, final).length;
  ui.say();
  ui.say(`${INDENT}${ui.dim(words.unchanged(findings.filter((finding) => finding.kind === 'current').length))}`);

  const changes =
    findings.filter((finding) => finding.kind === 'change').length +
    derivations.filter(isConstraintChange).length +
    candidatesMoved;
  if (changes === 0) {
    ui.say(`${INDENT}${words.nothingToApply}`);
    // Looking and finding nothing is still a check: `create` tells a catalog nobody looked at from one that is current.
    if (options.write && options.only === undefined) {
      writeCatalogFiles(canonRoot, [{ path: FILE.versions, content: formatJson(withChecked(final, day)) }]);
      ui.say(`${INDENT}${ui.dim(words.checkedToday)}`);
    }
    ui.say();
    return;
  }

  ui.say();
  const ask = options.confirm ?? (interactive() ? confirmApply : undefined);
  const apply = options.write || (ask !== undefined && (await ask(changes)));
  if (!apply) {
    ui.say(`${INDENT}${ui.dim(words.writeHint)}`);
    ui.say();
    return;
  }

  // Looking at one package is not looking at the catalog: `create` must not be told it is current.
  writeCatalogFiles(canonRoot, [
    { path: FILE.versions, content: formatJson(options.only === undefined ? withChecked(final, day) : final) },
  ]);
  ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${words.written(changes)}`);
  if (options.only !== undefined) ui.say(`${INDENT}${ui.dim(words.onlyNotChecked)}`);
  ui.say();
}

export type HoldOptions = { until?: string; reason?: string; release: boolean; today?: string };

export function hold(canonRoot: string, name: string, options: HoldOptions): void {
  const { hold: words } = messages;
  const manifest = loadVersions(canonRoot);
  if (!knows(manifest, name)) throw new CanonError(ERROR_CODE.HOLD_UNKNOWN, words.unknown(name));

  const save = (next: VersionManifest): void => {
    writeCatalogFiles(canonRoot, [{ path: FILE.versions, content: formatJson(next) }]);
  };

  if (options.release) {
    if (manifest.holds[name] === undefined) {
      ui.say(`${INDENT}${words.noHold(name)}`);
      return;
    }
    save(withoutHold(manifest, name));
    ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${words.released(name)}`);
    return;
  }

  const until = options.until ?? '';
  const reason = options.reason ?? '';
  if (until === '') throw new CanonError(ERROR_CODE.ARG_MISSING, words.missingUntil);
  if (reason === '') throw new CanonError(ERROR_CODE.ARG_MISSING, words.missingReason);
  if (parse(until) === undefined) throw new CanonError(ERROR_CODE.ARG_INVALID, words.invalidUntil(until));

  const replacing = manifest.holds[name] !== undefined;
  save(withHold(manifest, name, { until, reason, createdAt: options.today ?? today() }));
  ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${replacing ? words.replaced(name, until) : words.held(name, until)}`);
}
