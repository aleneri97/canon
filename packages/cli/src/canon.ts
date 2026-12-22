#!/usr/bin/env node
import { asksForHelp, findUnknownFlag, isKnownCommand } from './args.ts';
import { runCatalog } from './catalog-command.ts';
import type { CatalogWhere } from './catalog-root.ts';
import { catalogRootOrFail, findCatalogRoot, takeCatalogFlag } from './catalog-root.ts';
import type { Selection } from './commands.ts';
import {
  assertProjectName,
  CANON_VERSION,
  createFromSelection,
  selectionFromModules,
  selectionFromRecipe,
  status,
  update,
  why,
} from './commands.ts';
import {
  CANON_ROOT,
  CATALOG_ENV,
  COMMAND,
  COMMAND_FLAGS,
  DEFAULT_RECIPE,
  DEFAULT_USAGE_DAYS,
  ENGINE_INSTALLED,
  ERROR_CODE,
  FLAG,
  FLAG_PREFIX,
  INDENT,
  MATRIX_DEFAULT_JOBS,
} from './constants.ts';
import { CanonError, ui } from './core.ts';
import { initCatalog } from './init.ts';
import { runLive } from './live-run.ts';
import { doctor, prepareMachine } from './machine-flow.ts';
import { parseJobs, runMatrix } from './matrix-run.ts';
import { runMenu } from './menu.ts';
import { messages } from './messages.ts';
import { outdated } from './outdated.ts';
import { interactive } from './prompt.ts';
import { hold, refresh } from './refresh.ts';
import { refreshVerify } from './refresh-verify.ts';
import { parseDays, printUsage, usageReport } from './usage.ts';

const USAGE_GAP = 3;

function help(where: CatalogWhere): void {
  const { tagline, groups, catalogPath, noCatalog } = messages.help;
  const usageWidth = Math.max(...groups.flatMap((group) => group.entries.map(([usage]) => usage.length))) + USAGE_GAP;

  ui.say();
  ui.say(`${INDENT}${ui.bold('canon')} ${ui.dim(CANON_VERSION)}  ${ui.dim(tagline)}`);
  for (const group of groups) {
    ui.say();
    ui.say(`${INDENT}${ui.accent(group.title)}`);
    for (const [usage, description] of group.entries) {
      ui.say(`${INDENT}${INDENT}${usage.padEnd(usageWidth)}${description}`);
    }
  }
  ui.say();
  const root = findCatalogRoot(where);
  ui.say(`${INDENT}${ui.dim(root === undefined ? noCatalog : catalogPath(root))}`);
  ui.say();
}

function commandHelp(command: keyof typeof COMMAND_FLAGS): void {
  const { heading, global, commands, flags } = messages.commandHelp;
  const { summary, usage, notes, example } = commands[command];
  const rows = COMMAND_FLAGS[command].map((flag): [string, string] => {
    const { arg, text } = flags[flag] ?? { text: '' };
    return [arg === undefined ? flag : `${flag} ${arg}`, text];
  });
  const width = Math.max(0, ...rows.map(([label]) => label.length)) + USAGE_GAP;

  ui.say();
  ui.say(`${INDENT}${ui.bold(`canon ${command}`)}  ${ui.dim(summary)}`);
  ui.say();
  ui.say(`${INDENT}${ui.accent(heading.usage)}`);
  for (const line of usage) ui.say(`${INDENT}${INDENT}${line}`);
  for (const note of notes) {
    ui.say();
    ui.say(`${INDENT}${note}`);
  }
  if (rows.length > 0) {
    ui.say();
    ui.say(`${INDENT}${ui.accent(heading.options)}`);
    for (const [label, text] of rows) ui.say(`${INDENT}${INDENT}${label.padEnd(width)}${text}`);
  }
  ui.say();
  ui.say(`${INDENT}${ui.accent(heading.example)}`);
  ui.say(`${INDENT}${INDENT}${example}`);
  ui.say();
  ui.say(`${INDENT}${ui.dim(global)}`);
  ui.say();
}

// Machine tools are checked (and, in a terminal, offered) before anything is written.
async function createWith(root: string, name: string, chosen: Selection, dryRun: boolean): Promise<void> {
  const { selection, report } = await prepareMachine(root, chosen, { dryRun });
  createFromSelection(root, name, selection, { dryRun, machine: report });
}

async function createViaMenu(root: string, name: string, dryRun: boolean): Promise<void> {
  const selection = await runMenu(root, name);
  if (selection === undefined) return;
  await createWith(root, name, selection, dryRun);
}

async function main(argv: string[]): Promise<number> {
  const { args, catalog: flag } = takeCatalogFlag(argv.slice(2));
  const where: CatalogWhere = {
    flag,
    env: process.env[CATALOG_ENV],
    engineRoot: CANON_ROOT,
    cwd: process.cwd(),
    installed: ENGINE_INSTALLED,
  };
  const catalogRoot = (): string => catalogRootOrFail(where);
  const command = args[0];
  const dryRun = args.includes(FLAG.dryRun);

  const optionValue = (flag: string, fallback: string): string => {
    const index = args.indexOf(flag);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
  };

  if (command !== undefined && asksForHelp(command, args.slice(1)) && isKnownCommand(command)) {
    commandHelp(command);
    return 0;
  }
  const unknownFlag = findUnknownFlag(command, args.slice(1));
  if (unknownFlag !== undefined && command !== undefined) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.unknownFlag(unknownFlag, command));
  }

  switch (command) {
    case undefined:
    case FLAG.help:
    case FLAG.helpShort:
      help(where);
      return 0;

    case COMMAND.help: {
      const topic = args[1];
      if (topic === undefined) {
        help(where);
        return 0;
      }
      if (isKnownCommand(topic)) {
        commandHelp(topic);
        return 0;
      }
      ui.say();
      ui.say(`${INDENT}${ui.bad(messages.errors.unknownCommand(topic))}`);
      help(where);
      return 1;
    }

    case COMMAND.init:
      initCatalog(process.cwd(), args[1]);
      return 0;

    case COMMAND.create: {
      const name = args[1];
      if (name === undefined || name.startsWith(FLAG_PREFIX)) {
        throw new CanonError(ERROR_CODE.ARG_MISSING, messages.errors.missingProjectName);
      }
      assertProjectName(name);
      if (args.includes(FLAG.modules)) {
        if (args.includes(FLAG.recipe)) {
          throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.modulesWithRecipe);
        }
        const rigor = args.includes(FLAG.rigor) ? optionValue(FLAG.rigor, '') : undefined;
        const ids = optionValue(FLAG.modules, '').split(',');
        const topology = args.includes(FLAG.topology) ? optionValue(FLAG.topology, '') : undefined;
        const root = catalogRoot();
        await createWith(root, name, selectionFromModules(root, name, ids, rigor, topology), dryRun);
      } else if (!args.includes(FLAG.recipe) && interactive()) {
        await createViaMenu(catalogRoot(), name, dryRun);
      } else {
        const root = catalogRoot();
        await createWith(root, name, selectionFromRecipe(root, name, optionValue(FLAG.recipe, DEFAULT_RECIPE)), dryRun);
      }
      return 0;
    }

    case COMMAND.update:
      update(catalogRoot(), { dryRun });
      return 0;

    case COMMAND.why: {
      const path = args[1];
      if (path === undefined) {
        throw new CanonError(ERROR_CODE.ARG_MISSING, messages.errors.missingFile);
      }
      why(catalogRoot(), path, { history: args.includes(FLAG.history) });
      return 0;
    }

    case COMMAND.status:
      status();
      return 0;

    case COMMAND.outdated:
      outdated(catalogRoot());
      return 0;

    case COMMAND.doctor: {
      if (!args.includes(FLAG.usage)) return doctor(catalogRoot());
      const days = parseDays(optionValue(FLAG.days, String(DEFAULT_USAGE_DAYS)));
      printUsage(await usageReport(process.cwd(), { days }), days);
      return 0;
    }

    case COMMAND.catalog:
      await runCatalog(catalogRoot());
      return 0;

    case COMMAND.refresh: {
      const only = args.includes(FLAG.only) ? optionValue(FLAG.only, '') : undefined;
      if (only !== undefined && args.includes(FLAG.verify)) {
        throw new CanonError(ERROR_CODE.ARG_INVALID, messages.refresh.onlyWithVerify);
      }
      if (args.includes(FLAG.verify)) {
        return refreshVerify(catalogRoot(), {
          majors: args.includes(FLAG.majors),
          dryRun: args.includes(FLAG.dryRun),
          jobs: parseJobs(optionValue(FLAG.jobs, String(MATRIX_DEFAULT_JOBS))),
        });
      }
      await refresh(catalogRoot(), { write: args.includes(FLAG.write), ...(only === undefined ? {} : { only }) });
      return 0;
    }

    case COMMAND.matrix: {
      const only = args.includes(FLAG.only) ? optionValue(FLAG.only, '') : undefined;
      const ids = args.includes(FLAG.ids) ? optionValue(FLAG.ids, '').split(',').filter(Boolean) : undefined;
      if (ids !== undefined && only !== undefined) {
        throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.idsWithOnly);
      }
      if (ids?.length === 0) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.idsEmpty);
      const changed = args.includes(FLAG.changed);
      if (changed && ids !== undefined) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.changedWithIds);
      if (changed && args.includes(FLAG.live)) {
        throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.changedWithLive);
      }
      if (args.includes(FLAG.live)) {
        if (ids !== undefined) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.liveWithIds);
        if (args.includes(FLAG.jobs)) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.liveWithJobs);
        const outcomes = await runLive(catalogRoot(), {
          ...(only === undefined ? {} : { only }),
          keep: args.includes(FLAG.keep),
          stamp: new Date().toISOString().replace(/[:.]/g, '-'),
          env: process.env,
        });
        return outcomes.some((outcome) => outcome.status === 'failed') ? 1 : 0;
      }
      const run = await runMatrix(catalogRoot(), {
        ...(only === undefined ? {} : { only }),
        ...(ids === undefined ? {} : { ids }),
        changed,
        jobs: parseJobs(optionValue(FLAG.jobs, String(MATRIX_DEFAULT_JOBS))),
        keep: args.includes(FLAG.keep),
        stamp: new Date().toISOString().replace(/[:.]/g, '-'),
      });
      return Object.values(run.results).every((result) => result.passed) ? 0 : 1;
    }

    case COMMAND.hold: {
      const name = args[1];
      if (name === undefined || name.startsWith(FLAG_PREFIX)) {
        throw new CanonError(ERROR_CODE.ARG_MISSING, messages.hold.missingName);
      }
      hold(catalogRoot(), name, {
        until: optionValue(FLAG.until, ''),
        reason: optionValue(FLAG.reason, ''),
        release: args.includes(FLAG.release),
      });
      return 0;
    }

    default:
      ui.say();
      ui.say(`${INDENT}${ui.bad(messages.errors.unknownCommand(command))}`);
      help(where);
      return 1;
  }
}

try {
  process.exitCode = await main(process.argv);
} catch (error) {
  ui.say();
  if (error instanceof CanonError) {
    ui.say(`${INDENT}${ui.bad(error.code)}  ${error.message}`);
  } else {
    ui.say(`${INDENT}${ui.bad(ERROR_CODE.UNEXPECTED)}  ${String(error)}`);
  }
  ui.say();
  process.exitCode = 1;
}
