import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  ASSEMBLE,
  BACKUP_SUFFIX,
  BASE_DIR,
  CANON_DIR,
  CHECK_TIMEOUT_MS,
  CHILD_ENV,
  ENCODING,
  ERROR_CODE,
  FILE,
  KILL_GRACE_MS,
  REAP_POLL_MS,
  REVISION_DIR_PREFIX,
  REVISION_MAX_BYTES,
  UNATTENDED_ENV,
} from './constants.ts';
import { CanonError, hashContent, safeJoin } from './core.ts';
import { messages } from './messages.ts';
import type { Assemble, FileMode } from './modules.ts';

const STATE_INDENT = 2;

export type PlannedFile = {
  path: string;
  mode: FileMode;
  module: string;
  content: string;
  // Set when the content was assembled from blocks, so `apply` knows how the file may be merged.
  assemble?: Assemble;
};

export type ProjectState = {
  canonVersion: string;
  createdAt: string;
  updatedAt: string;
  recipe: string;
  topology: string;
  answers: Record<string, string | number>;
  modules: string[];
  files: Record<string, { module: string; mode: FileMode; hash: string }>;
  ejected: string[];
  // What `canon create` found on the machine for each machine tool; absent in projects created before it existed.
  machine?: Record<string, { found: boolean; version?: string; expected?: string }>;
};

export type Action =
  | 'created'
  | 'regenerated'
  | 'normalized'
  | 'unchanged'
  | 'merged'
  | 'conflict'
  | 'backed-up-and-overwritten'
  | 'left-untouched'
  | 'package-managed'
  | 'ejected';

export type Outcome = {
  path: string;
  module: string;
  mode: FileMode;
  action: Action;
  detail?: string;
};

export function readState(destination: string): ProjectState | undefined {
  const file = join(destination, FILE.state);
  if (!existsSync(file)) return undefined;

  try {
    return JSON.parse(readFileSync(file, ENCODING)) as ProjectState;
  } catch (cause) {
    throw new CanonError(ERROR_CODE.STATE_CORRUPT, messages.errors.stateCorrupt(String(cause)));
  }
}

function writeState(destination: string, state: ProjectState): void {
  writeFileSync(join(destination, FILE.state), `${JSON.stringify(state, null, STATE_INDENT)}\n`, ENCODING);
}

// Applies only what canon added or removed between `base` and `theirs`; valid where line order is irrelevant.
export function mergeLines(base: string, ours: string, theirs: string): { text: string; changed: boolean } {
  const split = (text: string): string[] => text.split('\n');

  const baseLines = new Set(split(base));
  const theirLines = split(theirs);
  const ourLines = split(ours);

  const added = theirLines.filter((line) => line.trim() !== '' && !baseLines.has(line));
  const removed = [...baseLines].filter((line) => line.trim() !== '' && !theirLines.includes(line));

  const present = new Set(ourLines);
  const kept = ourLines.filter((line) => !removed.includes(line));
  const toAppend = added.filter((line) => !present.has(line));

  if (toAppend.length === 0 && kept.length === ourLines.length) {
    return { text: ours, changed: false };
  }

  const tail = kept.at(-1) === '' ? kept.slice(0, -1) : kept;
  return { text: [...tail, ...toAppend, ''].join('\n'), changed: true };
}

function baseCachePath(destination: string, relative: string): string {
  return safeJoin(destination, join(BASE_DIR, relative));
}

function writeFileEnsuringDir(target: string, content: string): void {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, ENCODING);
}

export type ApplyOptions = {
  destination: string;
  plan: PlannedFile[];
  previous: ProjectState | undefined;
  dryRun: boolean;
  // A file already there was written by the scaffolder, not by a person: canon replaces it without a backup.
  adopt?: boolean;
};

// Runs a program with its arguments, never through a shell, so nothing in them is interpreted.
export type Runner = (cwd: string, argv: string[], options?: { unattended?: boolean }) => void;

// Runs a read-only probe and captures what it prints. A missing binary or a non-zero exit is `ok: false`, never a throw.
export type Checker = (argv: string[]) => { ok: boolean; output: string };

// A child sees only what a tool needs to run: a token exported in the shell is not handed to every install script of
// every dependency. `extra` is what the caller gives on purpose, and wins.
export function childEnv(source: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const asked = (source[CHILD_ENV.passThrough] ?? '').split(',').map((name) => name.trim());
  const named = new Set(
    [...CHILD_ENV.names, CHILD_ENV.passThrough, ...asked].filter(Boolean).map((name) => name.toUpperCase()),
  );
  const allowed = (name: string): boolean => {
    const key = name.toUpperCase();
    return named.has(key) || CHILD_ENV.prefixes.some((prefix) => key.startsWith(prefix)) || CHILD_ENV.optOut.test(key);
  };
  return { ...Object.fromEntries(Object.entries(source).filter(([name]) => allowed(name))), ...extra };
}

export const runCheck: Checker = (argv) => {
  const [program, ...args] = argv;
  // From a neutral folder: a tool manager (pnpm) would otherwise answer with the version the current project pins.
  const result = spawnSync(program ?? '', args, {
    cwd: tmpdir(),
    encoding: ENCODING,
    timeout: CHECK_TIMEOUT_MS,
    env: childEnv(process.env),
  });
  return {
    ok: result.error === undefined && result.status === 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
};

export const runCommand: Runner = (cwd, argv, options) => {
  const [program, ...args] = argv;
  // Only a scaffolder runs unattended: CI=true tells inquirer-based ones (nest new 12 asks ESM vs CommonJS with no flag
  // for it) there is no one to answer, so they take their default. Everything else must not see it: pnpm treats CI as
  // --frozen-lockfile, which fails any install that follows a command that edited package.json (storybook init).
  const env = childEnv(process.env, options?.unattended === true ? UNATTENDED_ENV : {});
  const result = spawnSync(program ?? '', args, { cwd, stdio: 'inherit', env });
  const failure = result.error?.message ?? (result.status === 0 ? undefined : `exit ${result.status ?? result.signal}`);

  if (failure !== undefined) {
    throw new CanonError(ERROR_CODE.COMMAND_FAILED, messages.engine.commandFailed(argv.join(' '), failure));
  }
};

// Runs a program with its output going to a log file and no terminal, so a program that would ask
// (canon's own board) never waits. Resolves with the exit code, or null when it timed out or did not start.
// `env` is what this one command needs beyond the usual (a live proof's keys): no other command of the run sees it.
export type LoggedRunner = (
  cwd: string,
  argv: string[],
  logPath: string,
  timeoutMs: number,
  env?: Record<string, string>,
) => Promise<number | null>;

// A program runs in a group of its own, so a timeout or the end of a case can stop everything it started (a dev server,
// workerd, a database client) and not only the `pnpm` in front: what is left behind keeps its port and fails the next case.
const groups = new Set<number>();
let hooked = false;
const grouped = process.platform !== 'win32';

const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(grouped ? -pid : pid, signal);
    return true;
  } catch {
    return false;
  }
};

const sleep = (ms: number): Promise<void> => new Promise((resume) => setTimeout(resume, ms));

// True while anything of the group still runs: signal 0 only asks.
const alive = (pid: number): boolean => signalGroup(pid, 0);

// Asks the group to stop, waits a moment, then kills what is left. Nothing is left running when it resolves.
async function reap(pid: number): Promise<void> {
  if (!alive(pid)) return;
  signalGroup(pid, 'SIGTERM');
  for (let waited = 0; waited < KILL_GRACE_MS && alive(pid); waited += REAP_POLL_MS) await sleep(REAP_POLL_MS);
  if (!alive(pid)) return;
  signalGroup(pid, 'SIGKILL');
  for (let waited = 0; waited < KILL_GRACE_MS && alive(pid); waited += REAP_POLL_MS) await sleep(REAP_POLL_MS);
}

// canon's own exit (Ctrl-C included) must not leave the groups it started: they no longer share its terminal.
function hookExit(): void {
  if (hooked) return;
  hooked = true;
  const killAll = (): void => {
    for (const pid of groups) signalGroup(pid, 'SIGKILL');
  };
  process.on('exit', killAll);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      killAll();
      process.kill(process.pid, signal);
    });
  }
}

export const runLogged: LoggedRunner = (cwd, argv, logPath, timeoutMs, env) => {
  const [program, ...args] = argv;
  mkdirSync(dirname(logPath), { recursive: true });
  const log = openSync(logPath, 'w');
  hookExit();

  return new Promise((done) => {
    const child = spawn(program ?? '', args, {
      cwd,
      stdio: ['ignore', log, log],
      detached: grouped,
      env: childEnv(process.env, env),
    });
    const pid = child.pid;
    if (pid !== undefined) groups.add(pid);
    let finished = false;
    // A program that does not start emits `error` and then `close`: closing the log twice kills the whole process.
    const finish = (code: number | null): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      closeSync(log);
      const leaving = pid === undefined ? Promise.resolve() : reap(pid);
      void leaving.then(() => {
        if (pid !== undefined) groups.delete(pid);
        done(code);
      });
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    child.on('error', () => finish(null));
    child.on('close', finish);
  });
};

export function ensureDestination(destination: string): void {
  mkdirSync(destination, { recursive: true });
}

// A copy of what canon needs to run as a catalog elsewhere, minus what only makes it heavy.
export function copyCatalog(from: string, to: string, entries: readonly string[], skip: readonly string[]): void {
  mkdirSync(to, { recursive: true });
  for (const entry of entries) {
    const source = safeJoin(from, entry);
    if (!existsSync(source)) continue;
    cpSync(source, safeJoin(to, entry), {
      recursive: true,
      // Only inside what is copied: the source itself may live under `node_modules`.
      filter: (path) => !skip.some((name) => relative(from, path).split(sep).includes(name)),
    });
  }
}

// The given paths as they were at a commit, in a temporary folder the caller hands to `run`; it is gone afterwards.
// Without git, or when the commit or a path does not exist there, `run` is not called and the answer is undefined.
export function atRevision<T>(
  root: string,
  commit: string,
  paths: readonly string[],
  run: (tree: string) => T,
): T | undefined {
  const archive = spawnSync('git', ['archive', '--format=tar', commit, '--', ...paths], {
    cwd: root,
    maxBuffer: REVISION_MAX_BYTES,
  });
  if (archive.status !== 0) return undefined;
  const tree = mkdtempSync(join(tmpdir(), REVISION_DIR_PREFIX));
  try {
    const unpacked = spawnSync('tar', ['-x', '-C', tree], { input: archive.stdout });
    return unpacked.status === 0 ? run(tree) : undefined;
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
}

export function removeFiles(destination: string, paths: string[]): void {
  const root = resolve(destination);
  const targets = paths.map((path) => safeJoin(destination, path));
  // A module that declares "." (or something that resolves to it) would empty the project it is generating.
  const everything = targets.indexOf(root);
  if (everything !== -1)
    throw new CanonError(ERROR_CODE.PATH_ESCAPE, messages.errors.pathEscape(paths[everything] ?? ''));
  for (const target of targets) rmSync(target, { recursive: true, force: true });
}

// Back to the state before a scaffold ran, which canon made: an empty project folder (a single app), or no folder for
// the app (a monorepo). Everything in it was written by the scaffolder that failed.
export function resetScaffold(destination: string, folder: string): void {
  removeFiles(destination, folder === '' ? readdirSync(destination) : [folder]);
}

export function projectReader(destination: string): (path: string) => string | undefined {
  return (path) => {
    const target = safeJoin(destination, path);
    return existsSync(target) ? readFileSync(target, ENCODING) : undefined;
  };
}

// A file whose hash still matches what canon wrote is untouched, so it can be regenerated safely.
export function apply(options: ApplyOptions): Outcome[] {
  const { destination, plan, previous, dryRun, adopt = false } = options;
  const outcomes: Outcome[] = [];
  const ejected = new Set(previous?.ejected ?? []);

  for (const file of plan) {
    const target = safeJoin(destination, file.path);
    const record = previous?.files[file.path];
    const exists = existsSync(target);
    const current = exists ? readFileSync(target, ENCODING) : undefined;

    const emit = (action: Action, detail?: string): void => {
      outcomes.push({ path: file.path, module: file.module, mode: file.mode, action, detail });
    };

    // Only `update` ever reads this cache (the three-way merge below); `adopt` is create's own signal, so create
    // never has anything to update against yet and does not pay for a cache it will not use.
    const rememberBase = (content: string): void => {
      if (!adopt) writeFileEnsuringDir(baseCachePath(destination, file.path), content);
    };

    if (ejected.has(file.module) || ejected.has(file.path)) {
      emit('ejected', messages.engine.ejected);
      continue;
    }

    if (file.mode === 'linked') {
      emit('package-managed', messages.engine.packageManaged);
      continue;
    }

    if (adopt && exists && current !== file.content) {
      if (!dryRun) writeFileEnsuringDir(target, file.content);
      emit('normalized', messages.engine.normalized);
      continue;
    }

    if (file.mode === 'seeded') {
      if (exists) {
        emit('left-untouched', messages.engine.ownedByYou);
        continue;
      }
      if (!dryRun) writeFileEnsuringDir(target, file.content);
      emit('created');
      continue;
    }

    if (!exists) {
      if (!dryRun) {
        writeFileEnsuringDir(target, file.content);
        rememberBase(file.content);
      }
      emit('created');
      continue;
    }

    const currentText = current ?? '';
    const untouched = record !== undefined && record.hash === hashContent(currentText);

    if (currentText === file.content) {
      if (!dryRun) rememberBase(file.content);
      emit('unchanged');
      continue;
    }

    // A JSON file cannot be merged line by line: its plan already contains what was on disk, so it is rewritten whole.
    if (file.mode === 'managed' || file.assemble === ASSEMBLE.json) {
      if (untouched) {
        if (!dryRun) {
          writeFileEnsuringDir(target, file.content);
          rememberBase(file.content);
        }
        emit('regenerated');
        continue;
      }

      // Canon wins over hand edits, but never silently.
      if (!dryRun) {
        writeFileEnsuringDir(`${target}${BACKUP_SUFFIX}`, currentText);
        writeFileEnsuringDir(target, file.content);
        rememberBase(file.content);
      }
      emit('backed-up-and-overwritten', messages.engine.backedUp(`${file.path}${BACKUP_SUFFIX}`));
      continue;
    }

    const basePath = baseCachePath(destination, file.path);
    const base = existsSync(basePath) ? readFileSync(basePath, ENCODING) : currentText;
    const result = mergeLines(base, currentText, file.content);

    if (!result.changed) {
      emit('unchanged');
      continue;
    }

    if (!dryRun) {
      writeFileEnsuringDir(target, result.text);
      rememberBase(file.content);
    }
    emit('merged', untouched ? undefined : messages.engine.linesKept);
  }

  return outcomes;
}

export function buildState(input: {
  previous: ProjectState | undefined;
  canonVersion: string;
  recipe: string;
  topology: string;
  answers: Record<string, string | number>;
  modules: string[];
  plan: PlannedFile[];
  destination: string;
  machine?: ProjectState['machine'];
}): ProjectState {
  const now = new Date().toISOString();
  const files: ProjectState['files'] = {};

  for (const file of input.plan) {
    if (file.mode === 'linked') continue;

    const target = safeJoin(input.destination, file.path);
    const onDisk = existsSync(target) ? readFileSync(target, ENCODING) : file.content;

    files[file.path] = { module: file.module, mode: file.mode, hash: hashContent(onDisk) };
  }

  return {
    canonVersion: input.canonVersion,
    createdAt: input.previous?.createdAt ?? now,
    updatedAt: now,
    recipe: input.recipe,
    topology: input.topology,
    answers: input.answers,
    modules: input.modules,
    files,
    ejected: input.previous?.ejected ?? [],
    ...((input.machine ?? input.previous?.machine) === undefined
      ? {}
      : { machine: input.machine ?? input.previous?.machine }),
  };
}

export function persist(destination: string, state: ProjectState): void {
  writeState(destination, state);
}

// `before` is `undefined` when the path did not exist.
export type CatalogSnapshot = { path: string; before: string | undefined }[];

// Only `canon catalog` writes to canon's own repo; all paths resolve before the first write so a bad one leaves nothing half-written.
export function writeCatalogFiles(root: string, files: { path: string; content: string }[]): CatalogSnapshot {
  const targets = files.map((file) => ({ ...file, target: safeJoin(root, file.path) }));
  const snapshot: CatalogSnapshot = targets.map(({ path, target }) => ({
    path,
    before: existsSync(target) ? readFileSync(target, ENCODING) : undefined,
  }));

  for (const { target, content } of targets) writeFileEnsuringDir(target, content);

  return snapshot;
}

export function restoreCatalogFiles(root: string, snapshot: CatalogSnapshot): void {
  for (const { path, before } of [...snapshot].reverse()) {
    const target = safeJoin(root, path);

    if (before !== undefined) {
      writeFileEnsuringDir(target, before);
      continue;
    }

    rmSync(target, { force: true });

    // `rmdirSync` only removes empty folders, so anything a user left there survives.
    const base = resolve(root);
    let folder = dirname(target);
    while (folder !== base && folder.startsWith(base)) {
      try {
        rmdirSync(folder);
      } catch {
        break;
      }
      folder = dirname(folder);
    }
  }
}

export function clearBaseCache(destination: string): void {
  rmSync(join(destination, CANON_DIR), { recursive: true, force: true });
}
