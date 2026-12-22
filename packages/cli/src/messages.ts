import {
  BACKUP_SUFFIX,
  CAPABILITY,
  CATALOG_ENV,
  COMMAND,
  CORE_MODULE,
  type CommandName,
  DEFAULT_RECIPE,
  DEFAULT_USAGE_DAYS,
  FILE,
  FLAG,
  MATRIX_DEFAULT_JOBS,
  PACKAGE_JSON,
  PENDING_MARKER,
  PREVIEW_DIR,
  RIGOR,
  SYMBOL,
  TOPOLOGY,
} from './constants.ts';

const mustBe =
  (shape: string) =>
  (subject: string): string =>
    `${subject} must be ${shape}`;

export const messages = {
  init: {
    missingFolder: `Name the folder for the catalog: canon ${COMMAND.init} <folder>`,
    notEmpty: (folder: string): string => `"${folder}" exists and is not an empty folder; nothing was copied`,
    noCatalog: `No catalog. Run canon ${COMMAND.init} <folder> to start one from the example, then pass ${FLAG.catalog} <folder> or set ${CATALOG_ENV}`,
    done: (folder: string): string => `Example catalog copied to ${folder}`,
    next: (folder: string): string[] => [
      `canon ${COMMAND.create} my-app ${FLAG.catalog} ${folder} ${FLAG.recipe} webapp`,
      `or set ${CATALOG_ENV} to that folder and drop ${FLAG.catalog}`,
    ],
  },

  help: {
    tagline: '— lifecycle manager for your conventions',
    catalogPath: (path: string): string => `catalog: ${path}`,
    noCatalog: `catalog: none found — pass ${FLAG.catalog} <folder> or set ${CATALOG_ENV}`,
    groups: [
      {
        title: 'In a project',
        entries: [
          [`canon ${COMMAND.init} <folder>`, 'copies the example catalog there, to make it yours'],
          [`canon ${COMMAND.create} <name>`, 'creates a project — in a terminal without --recipe, opens the board'],
          [
            `canon ${COMMAND.create} <name> ${FLAG.modules} a,b,c`,
            `creates with those modules plus ${CORE_MODULE} and the automatic ones; ${FLAG.rigor} sets the rigor`,
          ],
          [`canon ${COMMAND.update}`, 're-applies canon to this project'],
          [`canon ${COMMAND.why} <file>`, 'where that file came from and whether you can touch it'],
          [
            `canon ${COMMAND.doctor}`,
            'checks again the machine tools this project expects (installed, outdated or missing)',
          ],
          [
            `canon ${COMMAND.doctor} ${FLAG.usage}`,
            'per agent tool: the fixed cost of its definitions and its real calls in your sessions',
          ],
          [
            `canon ${COMMAND.outdated}`,
            "compares this project's package versions with the ones canon would install today",
          ],
          [`canon ${COMMAND.status}`, 'what canon controls here'],
        ],
      },
      {
        title: 'In the canon repo',
        entries: [
          [`canon ${COMMAND.catalog}`, 'guided add, remove or modify of the catalog; writes to modules/'],
          [
            `canon ${COMMAND.matrix}`,
            'creates a project per module and known pair, runs verify in each, and records the evidence',
          ],
          [`canon ${COMMAND.refresh}`, `resolves every ${FILE.versions} channel against its source and shows the diff`],
          [
            `canon ${COMMAND.hold} <package>`,
            `keeps its version until another ships: ${FLAG.until} <version> ${FLAG.reason} "<why>", or ${FLAG.release}`,
          ],
        ],
      },
      {
        title: 'Options',
        entries: [
          [
            `${FLAG.catalog} <folder>`,
            `reads the catalog from that folder instead of the one next to the engine (or ${CATALOG_ENV})`,
          ],
          [FLAG.dryRun, 'shows what would change without writing'],
          [`${FLAG.recipe} <id>`, `recipe to use in create (default: ${DEFAULT_RECIPE})`],
          [`${FLAG.modules} <a,b,c>`, 'with create, the modules to install instead of a recipe'],
          [
            `${FLAG.only} <module>`,
            `with ${COMMAND.matrix}, only the cases that include that module; with ${COMMAND.refresh}, only that package`,
          ],
          [`${FLAG.ids} <a,b>`, `with ${COMMAND.matrix}, exactly those cases, by the ids it prints`],
          [`${FLAG.jobs} <n>`, `with ${COMMAND.matrix}, cases run at the same time (default ${MATRIX_DEFAULT_JOBS})`],
          [FLAG.keep, `with ${COMMAND.matrix}, keeps the projects of the cases that passed`],
          [
            FLAG.changed,
            `with ${COMMAND.matrix}, only the cases that failed, never ran or were built from something that changed`,
          ],
          [
            FLAG.live,
            `with ${COMMAND.matrix}, runs the proofs against real accounts that modules declare, for the ones whose variables are set (${FLAG.only} <module> picks one module)`,
          ],
          [`${FLAG.rigor} <level>`, `with ${FLAG.modules}, ${RIGOR.experiment} (default) or ${RIGOR.production}`],
          [FLAG.history, `with ${COMMAND.why}, lists every status transition instead of only the last`],
          [FLAG.write, `with ${COMMAND.refresh}, applies the changes without asking`],
          [
            FLAG.verify,
            `with ${COMMAND.refresh}, checks the changes on a copy of the catalog (create, verify and each proof), applies the ones that pass and holds the ones that do not`,
          ],
          [FLAG.majors, `with ${COMMAND.refresh} ${FLAG.verify}, also tries the packages whose major version changed`],
          [
            `${FLAG.days} <n>`,
            `with ${COMMAND.doctor} ${FLAG.usage}, how far back to count calls (default ${DEFAULT_USAGE_DAYS})`,
          ],
        ],
      },
    ],
  },

  commandHelp: {
    heading: { usage: 'Usage', options: 'Options', example: 'Example' },
    global: `Every command also takes ${FLAG.catalog} <folder> (or ${CATALOG_ENV}) to read another catalog, and ${FLAG.help} to show this.`,
    commands: {
      [COMMAND.init]: {
        summary: 'copies the example catalog into a folder of yours',
        usage: [`canon ${COMMAND.init} <folder>`],
        notes: [
          'The folder is created if it does not exist and has to be empty if it does.',
          `It always copies the example: ${FLAG.catalog} and ${CATALOG_ENV} do not change what it copies.`,
        ],
        example: `canon ${COMMAND.init} my-catalog`,
      },
      [COMMAND.create]: {
        summary: 'creates a project from a recipe or a list of modules, on top of what the official scaffolder writes',
        usage: [
          `canon ${COMMAND.create} <name> [${FLAG.recipe} <id>] [${FLAG.dryRun}]`,
          `canon ${COMMAND.create} <name> ${FLAG.modules} a,b,c [${FLAG.rigor} <level>] [${FLAG.topology} <topology>] [${FLAG.dryRun}]`,
        ],
        notes: [
          `In a terminal, without ${FLAG.recipe} or ${FLAG.modules}, it opens the board to choose from.`,
          `${CORE_MODULE} and the modules marked automatic are always added.`,
        ],
        example: `canon ${COMMAND.create} my-app ${FLAG.recipe} ${DEFAULT_RECIPE}`,
      },
      [COMMAND.update]: {
        summary: 're-applies the catalog to the project in this folder',
        usage: [`canon ${COMMAND.update} [${FLAG.dryRun}]`],
        notes: [
          `A managed file is rewritten, and your version is kept next to it as ${BACKUP_SUFFIX}. A seeded file is never touched.`,
        ],
        example: `canon ${COMMAND.update} ${FLAG.dryRun}`,
      },
      [COMMAND.why]: {
        summary: 'says where a file of this project came from and whether you can edit it',
        usage: [`canon ${COMMAND.why} <file> [${FLAG.history}]`],
        notes: [],
        example: `canon ${COMMAND.why} biome.json`,
      },
      [COMMAND.status]: {
        summary: 'lists what canon controls in this project',
        usage: [`canon ${COMMAND.status}`],
        notes: [],
        example: `canon ${COMMAND.status}`,
      },
      [COMMAND.doctor]: {
        summary: 'checks again the machine tools this project expects, or measures what agent tools cost',
        usage: [`canon ${COMMAND.doctor}`, `canon ${COMMAND.doctor} ${FLAG.usage} [${FLAG.days} <n>]`],
        notes: [],
        example: `canon ${COMMAND.doctor}`,
      },
      [COMMAND.outdated]: {
        summary: "compares this project's package versions with the ones the catalog would install today",
        usage: [`canon ${COMMAND.outdated}`],
        notes: ['It reads each package.json and the catalog, and needs no network.'],
        example: `canon ${COMMAND.outdated}`,
      },
      [COMMAND.catalog]: {
        summary: 'guided add, remove or modify of the catalog: modules, files, categories, recipes and matrix cases',
        usage: [`canon ${COMMAND.catalog}`],
        notes: ['It needs a terminal and writes into the catalog folder, so read the diff in git afterwards.'],
        example: `canon ${COMMAND.catalog} ${FLAG.catalog} ./my-catalog`,
      },
      [COMMAND.refresh]: {
        summary: `resolves every channel of ${FILE.versions} against its source and shows the diff`,
        usage: [
          `canon ${COMMAND.refresh} [${FLAG.write}] [${FLAG.only} <package>]`,
          `canon ${COMMAND.refresh} ${FLAG.verify} [${FLAG.majors}] [${FLAG.jobs} <n>] [${FLAG.dryRun}]`,
        ],
        notes: [
          `Without ${FLAG.write} nothing is written. With ${FLAG.verify} each change is tried on a copy of the catalog first.`,
        ],
        example: `canon ${COMMAND.refresh} ${FLAG.verify}`,
      },
      [COMMAND.hold]: {
        summary: 'keeps a package at its version until another one ships',
        usage: [
          `canon ${COMMAND.hold} <package> ${FLAG.until} <version> ${FLAG.reason} "<why>"`,
          `canon ${COMMAND.hold} <package> ${FLAG.release}`,
        ],
        notes: [],
        example: `canon ${COMMAND.hold} pnpm ${FLAG.until} 13.1 ${FLAG.reason} "13.0 changes the store layout"`,
      },
      [COMMAND.matrix]: {
        summary: 'creates a project per module and known pair, runs verify in each, and records the evidence',
        usage: [
          `canon ${COMMAND.matrix} [${FLAG.only} <module> | ${FLAG.ids} a,b] [${FLAG.changed}] [${FLAG.jobs} <n>] [${FLAG.keep}]`,
          `canon ${COMMAND.matrix} ${FLAG.live} [${FLAG.only} <module>]`,
        ],
        notes: [`The result of each case is stored in ${FILE.matrixResults}, next to the catalog.`],
        example: `canon ${COMMAND.matrix} ${FLAG.only} core-quality`,
      },
      [COMMAND.help]: {
        summary: 'shows the commands, or the usage of one',
        usage: [`canon ${COMMAND.help} [<command>]`],
        notes: [],
        example: `canon ${COMMAND.help} ${COMMAND.create}`,
      },
    } satisfies Record<CommandName, { summary: string; usage: string[]; notes: string[]; example: string }>,
    flags: {
      [FLAG.dryRun]: { text: 'shows what would change without writing' },
      [FLAG.recipe]: { arg: '<id>', text: `the recipe to create from (default: ${DEFAULT_RECIPE})` },
      [FLAG.modules]: { arg: '<a,b,c>', text: 'the modules to install, instead of a recipe' },
      [FLAG.rigor]: { arg: '<level>', text: `${RIGOR.experiment} (default) or ${RIGOR.production}` },
      [FLAG.topology]: { arg: '<topology>', text: `${TOPOLOGY.singleApp} (default) or ${TOPOLOGY.monorepo}` },
      [FLAG.history]: { text: 'lists every status transition instead of only the last' },
      [FLAG.usage]: { text: 'measures the fixed cost and the real calls of each agent tool' },
      [FLAG.days]: { arg: '<n>', text: `how far back to count calls (default ${DEFAULT_USAGE_DAYS})` },
      [FLAG.write]: { text: 'applies the changes without asking' },
      [FLAG.verify]: {
        text: 'tries each change on a copy of the catalog, applies the ones that pass and holds the ones that do not',
      },
      [FLAG.majors]: { text: 'also tries the packages whose major version changed' },
      [FLAG.only]: { arg: '<name>', text: 'only that module (matrix) or that package (refresh)' },
      [FLAG.ids]: { arg: '<a,b>', text: 'exactly those cases, by the ids matrix prints' },
      [FLAG.jobs]: { arg: '<n>', text: `cases that run at the same time (default ${MATRIX_DEFAULT_JOBS})` },
      [FLAG.keep]: { text: 'keeps the projects of the cases that passed' },
      [FLAG.changed]: { text: 'only the cases that failed, never ran or were built from something that changed' },
      [FLAG.live]: { text: 'runs the proofs against real accounts, for the modules whose variables are set' },
      [FLAG.until]: { arg: '<version>', text: 'the version the hold waits for' },
      [FLAG.reason]: { arg: '<why>', text: 'why the version is held' },
      [FLAG.release]: { text: 'lifts the hold' },
    } as Record<string, { arg?: string; text: string }>,
  },

  matrix: {
    invalid: (path: string, reason: string): string => `${path} is invalid: ${reason}`,
    notObject: 'it must be a JSON object',
    notLists: '"extra" and "pairs" must be lists',
    badExtra: (index: number): string =>
      `extra[${index}] needs an "id" and a "why", and optionally "base", "modules" (a list) and a valid "rigor"`,
    badBases: '"bases" must be a list of recipe ids',
    unknownBase: (id: string): string => `matrix.json names the base "${id}", which is not a recipe`,
    badPair: (index: number): string => `pairs[${index}] needs "modules" with exactly two ids, and a "why"`,
    unknownOnly: (id: string): string => `--only "${id}" is not a module of the catalog`,
    noCases: (id: string): string => `No matrix case includes "${id}"`,
    header: (count: number, dir: string): string => `${count} case${count === 1 ? '' : 's'} in ${dir}`,
    caseDone: (id: string, passed: boolean, step: string | undefined, seconds: number): string =>
      `${passed ? 'passed' : `FAILED at ${step ?? 'unknown'}`}  ${id}  ${seconds}s`,
    columns: ['case', 'kind', 'result', 'log'],
    summary: (passed: number, total: number): string => `${passed} of ${total} cases passed`,
    repeat: (ids: string[]): string =>
      `to repeat only the failed ones: canon ${COMMAND.matrix} ${FLAG.ids} ${ids.join(',')}`,
    idsWithOnly: `${FLAG.ids} and ${FLAG.only} choose the cases in different ways: use one`,
    changedWithIds: `${FLAG.changed} picks the cases that need running again: ${FLAG.ids} already names them`,
    changedWithLive: `${FLAG.live} runs proofs, not cases: ${FLAG.changed} does not apply`,
    nothingChanged: 'Nothing to run: every case passed with what it is built from today.',
    idsEmpty: `${FLAG.ids} needs a comma-separated list of case ids`,
    live: {
      none: 'No module declares a proof against a real account.',
      header: (count: number, dir: string): string =>
        `${count} proof${count === 1 ? '' : 's'} against a real account, in ${dir}`,
      skipped: (id: string, missing: string[]): string => `skipped  ${id}  set ${missing.join(', ')} to run it`,
      done: (id: string, passed: boolean, step: string | undefined, seconds: number): string =>
        `${passed ? 'passed' : `FAILED at ${step ?? 'unknown'}`}  ${id}  ${seconds}s`,
      summary: (passed: number, failed: number, skipped: number): string =>
        `${passed} passed, ${failed} failed, ${skipped} skipped`,
      written: (path: string): string => `evidence saved in ${path} (dates and results only, never a value)`,
      unknownModule: (id: string): string => `${FLAG.only} "${id}" is not a module of the catalog`,
      notInCase: (module: string, proof: string, caseId: string): string =>
        `the proof "${proof}" of ${module} runs in the case "${caseId}", which does not include ${module}`,
      invalid: (path: string, reason: string): string => `${path} is invalid: ${reason}`,
    },
    unknownCases: (ids: string[]): string =>
      `no case is called ${ids.map((id) => `"${id}"`).join(', ')}: they are the ids the matrix prints`,
    report: {
      firstError: 'first error',
      modules: 'modules that install it',
      neverRan: 'it has no earlier result to compare with',
      sameVersions: (at: string, passed: boolean): string =>
        `no version changed since its earlier run (${at}, ${passed ? 'passed' : 'failed'}): not a version`,
      changed: (at: string, passed: boolean): string =>
        `since its earlier run (${at}, ${passed ? 'passed' : 'failed'})`,
      change: (name: string, from: string | undefined, to: string | undefined): string =>
        from === undefined
          ? `${name} added at ${to}`
          : to === undefined
            ? `${name} removed`
            : `${name} ${from} → ${to}`,
      more: (count: number): string => `and ${count} more`,
    },
    written: (path: string): string => `results saved in ${path}`,
    liveWithIds: `${FLAG.live} runs the proofs the modules declare: choose them with ${FLAG.only} <module>, not ${FLAG.ids}`,
    liveWithJobs: `${FLAG.live} runs one proof at a time: ${FLAG.jobs} does not apply`,
    invalidJobs: (value: string): string => `${FLAG.jobs} must be a positive whole number, not "${value}"`,
  },

  errors: {
    unknownCommand: (command: string): string => `Unknown command "${command}".`,
    unknownFlag: (flag: string, command: string): string =>
      `canon ${command} does not read ${flag}: canon ${command} ${FLAG.help} lists what it does`,
    missingProjectName: `Missing name: canon ${COMMAND.create} <name>`,
    projectNameInvalid: (name: string, max: number): string =>
      `"${name}" cannot name a project: use lower case letters, digits and . _ - (it must start with a letter or digit, at most ${max} characters). It is a folder, a package name and an argument of the scaffolders, not a path`,
    topologyInvalid: (value: string, allowed: string[]): string =>
      `${FLAG.topology} must be one of ${allowed.join(', ')}, got "${value}"`,
    updateMonorepo:
      'canon update does not support a monorepo yet: create is the focus, so it refuses instead of half-updating',
    modulesWithRecipe: `${FLAG.modules} and ${FLAG.recipe} choose the selection in different ways: use one`,
    modulesEmpty: `${FLAG.modules} needs a comma-separated list of module ids`,
    rigorInvalid: (value: string, allowed: string[]): string =>
      `${FLAG.rigor} "${value}" is not valid; use ${allowed.join(' or ')}`,
    missingFile: `Missing file: canon ${COMMAND.why} <file>`,
    pathEmpty: 'A file path cannot be empty',
    pathEscape: (path: string): string => `Path "${path}" escapes the project`,
    templateMissingValue: (name: string): string => `The template asks for "${name}" and nothing defines it`,
    stateCorrupt: (cause: string): string => `${FILE.state} is not valid JSON: ${cause}`,
    versionsMissing: (path: string): string => `Cannot find ${FILE.versions} at ${path}`,
    versionsInvalid: (where: string, problem: string): string => `${FILE.versions}: ${where} ${problem}`,
    recipeInvalid: (file: string, problem: string): string => `recipes/${file}: ${problem}`,
    inputClosed: 'Input closed before the menu finished',
    cancelled: 'cancelled',
    noChoices: (question: string): string => `"${question}" has no options`,
    notACanonProject: `No ${FILE.state} here.`,
    notACanonProjectUpdate: `No ${FILE.state} here. canon update only works in projects canon created.`,
  },

  versions: {
    stale: (days: number): string =>
      `versions.json was last checked ${days} days ago: run canon ${COMMAND.refresh} ${FLAG.verify} to move to the newest versions that work together`,
    unknownNode: '?',
    held: (until: string): string => `held until ${until}`,
    compatUnsatisfied: (problem: {
      package: string;
      wants: { module: string; from: string; range: string }[];
      considered: string[];
    }): string =>
      `No version of ${problem.package} satisfies every chosen module: ${problem.wants
        .map((want) => `${want.module} (${want.from}) wants ${want.range}`)
        .join('; ')}. Versions considered: ${problem.considered.join(', ')}. ` +
      `Pick another combination, or run canon refresh if newer releases loosen a range.`,
  },

  refresh: {
    onlyUnknown: (name: string): string =>
      `${FLAG.only} "${name}" is not in ${FILE.versions}: add its entry first (a package starts at 0.0.0)`,
    onlyWithVerify: `${FLAG.only} and ${FLAG.verify} do not combine: ${FLAG.verify} checks every change on a copy of the catalog`,
    onlyNotChecked: 'Only one package was looked at, so the catalog is not marked as checked today.',
    title: 'canon refresh',
    header: (file: string, day: string): string => `${file} · checked ${day}`,
    groups: {
      change: 'Changes',
      held: 'Held',
      upcoming: 'Upcoming',
      byHand: 'Update by hand',
      failed: 'Could not check',
      constraints: 'Constraints (from peer dependencies)',
      candidates: 'Candidates (what a bounded package can be)',
    },
    change: (from: string, to: string): string => `${from}  →  ${to}`,
    pin: (from: string, to: string): string => `pin ${from} → ${to}`,
    heldStill: (until: string): string => `held until ${until}: ${until} is not released yet`,
    heldReleased: (until: string, latest: string, name: string): string =>
      `held until ${until}: ${latest} is out — lift it with canon ${COMMAND.hold} ${name} ${FLAG.release}`,
    heldBroken: (version: string): string => `${version} broke a case: held until a newer version ships`,
    heldRetry: (version: string, candidate: string): string =>
      `${version} broke a case; ${candidate} is out — canon ${COMMAND.refresh} ${FLAG.verify} tries it`,
    heldWouldBe: (candidate: string): string => `(would be ${candidate})`,
    upcoming: (cycle: string, from: string): string => `${cycle} becomes Active LTS on ${from}`,
    byHand: (from: string, to: string): string =>
      `${from}  →  ${to}: its pin is not a commit (an image digest?), so change resolved and pin together by hand`,
    unchanged: (count: number): string => `${count} unchanged`,
    constraintLabel: (module: string, name: string): string => `${module} → ${name}`,
    constraintFailedLabel: (module: string, from: string): string => `${module} ← ${from}`,
    candidatesRemoved: 'no module bounds it any more, removed',
    constraintFrom: (from: string, version: string): string => `from ${from} ${version}`,
    constraintNew: 'new',
    constraintWas: (range: string): string => `was ${range}`,
    constraintOutside: (name: string, version: string): string => `canon's own ${name} ${version} is outside it`,
    constraintDropped: (range: string): string => `${range}: no module declares it anymore, removed`,
    constraintReason: (from: string, major: number | string, name: string, range: string): string =>
      `${from} ${major}.x requires ${name} ${range}`,
    noPeer: (from: string, version: string, name: string): string =>
      `${from} ${version} declares no peer dependency on ${name}`,
    nothingToApply: 'Nothing to apply.',
    checkedToday: 'Recorded today as the day the versions were checked.',
    apply: (count: number): string => `Apply ${count} ${count === 1 ? 'change' : 'changes'} to ${FILE.versions}?`,
    applyYes: 'Apply',
    applyNo: 'Not now',
    writeHint: `Nothing was written. Run canon ${COMMAND.refresh} ${FLAG.write} to apply them.`,
    written: (count: number): string => `${FILE.versions} updated: ${count} ${count === 1 ? 'change' : 'changes'}`,
    unknownSource: (source: string): string => `unknown source "${source}"`,
    unsupportedChannel: (channel: string, source: string): string =>
      `channel "${channel}" is not resolved for ${source} sources`,
    noVersion: (url: string): string => `no version matches the channel at ${url}`,
    unexpected: (url: string): string => `unexpected response from ${url}`,
    httpStatus: (url: string, status: number): string => `${url} answered ${status}`,
  },

  refreshVerify: {
    title: 'canon refresh --verify',
    nothingToVerify: 'No change to verify.',
    couldNotCheck: (count: number, reason: string): string =>
      `${count} ${count === 1 ? 'package' : 'packages'} could not be checked (${reason})`,
    nothingChecked: 'Nothing could be checked, so there is nothing to verify: look at the network and run it again.',
    plan: (changes: number, cases: number): string =>
      `${changes} ${changes === 1 ? 'change' : 'changes'} to check against ${cases} ${cases === 1 ? 'case' : 'cases'}, on a copy of the catalog`,
    majorsGroup: 'Majors (they need --majors)',
    majorLine: (from: string, to: string): string => `${from}  →  ${to}`,
    round: (round: number, cases: number): string => `Round ${round}: ${cases} ${cases === 1 ? 'case' : 'cases'}`,
    allPassed: 'Every case passed.',
    caseFailed: (id: string, step: string, reason: string): string => `${id} failed at ${step}: ${reason}`,
    searching: (id: string, suspects: number): string => `Looking for the package behind ${id} among ${suspects}`,
    retrying: (cases: number): string =>
      `${cases} ${cases === 1 ? 'case' : 'cases'} failed: running ${cases === 1 ? 'it' : 'them'} once more`,
    preexisting: (id: string, step: string, reason: string): string =>
      `${id} fails at ${step} without any change too, so no package is blamed: ${reason}`,
    widening: (id: string, all: number): string => `None of them explains ${id}: looking among all ${all}`,
    probing: (names: string): string => `trying ${names}`,
    lowering: (name: string, to: string, count: number): string =>
      `${name} ${to} breaks it: looking among ${count} older ${count === 1 ? 'version' : 'versions'} for the newest that passes`,
    lowered: (name: string, to: string): string => `${name} ${to} passes`,
    retryingHold: (name: string, broken: string, to: string): string =>
      `${name}: ${broken} broke a case earlier and ${to} is out, so it is tried again`,
    culprit: (name: string, to: string): string => `${name} ${to} breaks it`,
    unexplained:
      'The cases fail, but no package explains it alone (an interaction between changes): nothing was written.',
    held: (name: string, to: string, reason: string): string => `${name}  held until ${to}: ${reason}`,
    applied: (name: string, from: string, to: string): string => `${name}  ${from}  →  ${to}`,
    groupApplied: 'Applied',
    groupHeld: 'Held',
    nothingApplied: 'Nothing passed, so only the holds were written.',
    written: (applied: number, held: number): string => `${FILE.versions} updated: ${applied} applied, ${held} held`,
    evidenceHint: `The evidence for approving a module is not updated by this: run canon ${COMMAND.matrix} ${FLAG.only} <module> when you need it.`,
    logsAt: (path: string): string => `logs of the failing cases: ${path}`,
    dryRun: (changes: number, cases: number): string =>
      `${changes} ${changes === 1 ? 'change' : 'changes'} would be checked against ${cases} ${cases === 1 ? 'case' : 'cases'}; nothing was run.`,
  },

  machine: {
    title: 'Machine tools',
    found: (label: string, version: string): string => `${label} ${version}`,
    foundNoVersion: (label: string): string => `${label} found`,
    outdated: (label: string, version: string, expected: string): string =>
      `${label} ${version} is older than the ${expected} this project pins`,
    missing: (label: string): string => `${label} is missing`,
    installWith: (command: string): string => `install: ${command}`,
    upgradeWith: (command: string): string => `upgrade: ${command}`,
    noInstall: 'no install command for this platform',
    installNow: 'Install now',
    upgradeNow: 'Upgrade now',
    continueWithout: 'Continue without it',
    deselect: 'Deselect it',
    scopeUser: 'installed once per user',
  },

  canonDoc: {
    moduleHeader: ['Module', 'Why it is here'],
    toolHeader: ['Tool', 'Why', 'When the project was created', 'Install'],
    noMachine: 'This project expects no tools on the machine.',
    found: 'found',
    foundVersion: (version: string): string => `found ${version}`,
    missing: 'missing',
    outdated: (version: string, expected: string): string => `${version}, older than the ${expected} the project pins`,
    notChecked: 'not checked',
    noInstall: 'no install command declared',
  },

  usage: {
    title: 'canon doctor --usage',
    window: (days: number): string => `agent tools this project declares · last ${days} days`,
    none: `This project declares no MCP servers (${FILE.mcp}).`,
    cost: (tools: number, size: string): string =>
      `${tools} ${tools === 1 ? 'tool' : 'tools'} · ${size} of definitions`,
    calls: (calls: number, sessions: number): string =>
      `${calls} ${calls === 1 ? 'call' : 'calls'} in ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`,
    never: 'never called',
    note: 'The definitions load in every session whether or not the tool is called (about 4 bytes per token). A tool that is never called still pays that cost.',
    probeTimeout: 'the server did not answer tools/list in time',
    probeExited: 'the server exited before answering tools/list',
    invalidDays: (value: string): string => `${FLAG.days} must be a positive whole number, not "${value}"`,
  },

  doctor: {
    title: 'canon doctor',
    none: 'This project records no machine tools.',
    healthy: 'Every machine tool is where the project expects it.',
    problems: 'Some machine tools are missing or outdated.',
    drifted: (label: string, wasFound: boolean): string =>
      wasFound
        ? `${label} was found when the project was created and is not now`
        : `${label} was missing when the project was created and is found now`,
  },

  hold: {
    unknown: (name: string): string => `"${name}" is not in ${FILE.versions}`,
    missingName: `Missing package: canon ${COMMAND.hold} <package> ${FLAG.until} <version> ${FLAG.reason} "<why>"`,
    missingUntil: `Missing ${FLAG.until} <version>: the version that lifts the hold`,
    missingReason: `Missing ${FLAG.reason} "<why>": a hold without a reason is forgotten`,
    invalidUntil: (until: string): string => `"${until}" is not a version`,
    held: (name: string, until: string): string => `${name} held until ${until}`,
    replaced: (name: string, until: string): string => `${name} held until ${until} (replaces the previous hold)`,
    released: (name: string): string => `${name} is no longer held`,
    noHold: (name: string): string => `${name} has no hold`,
  },

  engine: {
    ejected: 'you took it out of canon control',
    packageManaged: 'arrives with pnpm, not with canon update',
    ownedByYou: 'yours since it was created',
    normalized: 'replaced what the scaffolder wrote',
    commandFailed: (command: string, reason: string): string => `"${command}" failed: ${reason}`,
    backedUp: (path: string): string => `your version is in ${path}`,
    linesKept: 'your lines were kept',
  },

  commands: {
    templateMissing: (module: string, name: string, path: string): string =>
      `Module "${module}" declares "${name}" and it does not exist at ${path}`,
    blockInvalidJson: (name: string, module: string, cause: string): string =>
      `Block "${name}" of "${module}" is not valid JSON: ${cause}`,
    fileInvalidJson: (path: string, cause: string): string =>
      `"${path}" was written by the scaffolder and is not valid JSON: ${cause}`,
    recipeUnknown: (id: string, available: string[]): string =>
      `Recipe "${id}" does not exist. Available: ${available.join(', ')}`,
    recipeRetired: (id: string, reason: string): string =>
      `Recipe "${id}" is retired${reason === '' ? '' : `: ${reason}`}. canon create does not use it.`,
    destinationNotEmpty: (name: string): string =>
      `"${name}" already exists and is not empty. canon only creates in empty folders.`,
    filesChanged: (touched: number, total: number, dryRun: boolean): string =>
      `${touched} of ${total} files ${dryRun ? 'would change' : 'changed'}`,
    dryRunNotice: '(dry run: nothing was written)',
    createHeader: (recipe: string, topology: string): string => `recipe ${recipe} · ${topology}`,
    stateWritten: `${FILE.state} written`,
    commandMayFail: (command: string, reason: string): string => `"${command}" failed, continuing: ${reason}`,
    scaffoldRetry: (command: string, reason: string | undefined): string =>
      `"${command}" ${reason === undefined ? `ended without writing ${PACKAGE_JSON}` : `failed (${reason})`}: running it once more, from an empty folder`,
    scaffoldEmpty: (command: string, path: string, attempts: number): string =>
      `"${command}" ended without writing ${path}, ${attempts} times. A scaffolder that stops at a question canon cannot answer ends like this: run the command by hand to see it.`,
    updateTitle: 'canon update',
    updateHeader: (from: string, to: string): string => `generated with ${from} · now ${to}`,
  },

  why: {
    notPlacedByCanon: (path: string): string => `${path} was not placed by canon. It is entirely yours.`,
    labels: { module: 'Module', mode: 'Mode', reason: 'Reason', status: 'Status' },
    moduleGone: '(the module is no longer in the catalog)',
    toChange: 'To change it',
    editIn: (id: string): string => `edit  modules/${id}/`,
    inCanonRepo: 'in the canon repo',
    toStopReceiving: 'To stop receiving it',
    eject: (id: string): string => `canon eject ${id}`,
    notImplemented: '(not implemented)',
    modes: {
      managed: 'canon regenerates it — your edits are backed up and lost',
      merged: 'canon merges its changes with yours',
      seeded: 'yours since it was created; canon never touches it again',
      linked: 'its content lives in a package; it updates with pnpm',
    } as Record<string, string>,
    // The last transition plus a count, so a module that went back and forth does not bury
    // the reason that matters: "rejected (2 times, last on 2026-09-22): no maintainer left".
    statusLine: (status: string, count: number, at: string, reason?: string): string => {
      const times = count > 1 ? `${count} times, last on ${at}` : at;
      return `${status} (${times})${reason === undefined ? '' : `: ${reason}`}`;
    },
    historyHint: (path: string): string => `canon why ${path} --history for the full history`,
    historyTitle: 'History',
    historyEntry: (to: string, at: string, by: string, reason?: string): string =>
      `${to}  ${at}  ${by}${reason === undefined ? '' : ` — ${reason}`}`,
  },

  status: {
    notCanonFolder: `No ${FILE.state} here. This folder was not created by canon.`,
    recipe: (id: string): string => `recipe ${id}`,
    versionLine: (topology: string, version: string): string => `${topology} · canon ${version}`,
    datesLine: (created: string, updated: string): string => `created ${created} · updated ${updated}`,
    labels: { modules: 'Modules', files: 'Files' },
    filesUnderControl: (count: number): string => `${count} under canon control`,
  },

  outdated: {
    title: 'Compared with what canon would install today',
    checked: (days: number): string => `canon's versions were last checked ${days} days ago`,
    neverChecked: "canon's versions have no check date",
    staleCatalog: (days: number): string =>
      `canon's own versions are ${days} days old: run canon refresh first, or this only compares with old numbers`,
    behind: (count: number): string => `Behind (${count})`,
    ahead: (count: number): string => `Ahead of canon (${count})`,
    nothingBehind: 'Nothing is behind canon.',
    summary: (same: number, skipped: number): string =>
      `${same} up to date${skipped === 0 ? '' : ` · ${skipped} not compared (not a plain version)`}`,
    held: (reason: string): string => `held: ${reason}`,
    runtime: 'Runtime',
    nodeLine: (have: string, want: string): string => `Node ${have} → ${want}  (.nvmrc)`,
    managerLine: (name: string, have: string, want: string): string => `${name} ${have} → ${want}  (packageManager)`,
    modulesTitle: 'Modules',
    rejected: (id: string, at: string, reason: string): string => `${id} is rejected in canon (${at}): ${reason}`,
    gone: (id: string): string => `${id} is no longer in canon's catalog`,
    reading: 'It reads each package.json, the ranges you wrote, not what pnpm installed.',
  },

  slots: {
    unknown: (path: string, module: string, slot: string, known: string[]): string =>
      `${module} fills the slot "${slot}" of ${path}, which its skeleton does not have (${known.length === 0 ? 'no slots' : known.join(', ')})`,
    invalidBlock: (path: string, module: string, block: string): string =>
      `${module}: block ${block} for ${path} has text before its first "canon:fill <slot>" line`,
    duplicate: (path: string, slot: string): string => `The skeleton of ${path} declares the slot "${slot}" twice`,
    noTemplate: (path: string, modules: string[]): string =>
      `${modules.join(', ')} fill slots of ${path}, but no selected module owns its skeleton (a "template" entry for that path)`,
  },
  modules: {
    mustBeObject: mustBe('an object'),
    mustBeText: mustBe('text'),
    mustBeList: mustBe('a list'),
    mustBeTextList: mustBe('a list of text'),
    mustBeBoolean: mustBe('true or false'),
    mustBeNumeric: mustBe('numeric'),
    mustBeOneOf: (subject: string, options: string[]): string => `${subject} must be one of ${options.join(', ')}`,
    missingField: (where: string, field: string): string => `${where}: missing field "${field}"`,
    needsField: (where: string, field: string): string => `${where} needs "${field}"`,
    retiredShape: (where: string): string => `${where}: "retired" must be an object { at, reason, replacedBy? }`,
    retiredReplacedBy: (where: string): string => `${where}: "retired.replacedBy" must be the id of another module`,
    blockShape: (where: string): string =>
      `${where} must be a name or an object { name, requires?, requiresAny?, unless?, keepExisting? }`,
    mustBeCommand: mustBe('a non-empty list of text'),
    liveShape: (where: string): string =>
      `${where} needs a "name", a "case" (the matrix case it runs in), "env" and "run"`,
    liveEnv: (where: string): string =>
      `${where}: "env" must list the variables the proof needs, in upper case (SUPABASE_URL), at least one`,
    liveNames: (where: string): string => `${where}: two proofs have the same "name"`,
    scaffoldNeedsFoundation: (where: string): string => `${where}: only a "foundation" module can declare a "scaffold"`,
    scaffoldDouble: (first: string, second: string): string =>
      `"${first}" and "${second}" both declare a scaffold, and a project has only one`,
    keepExistingNeedsJson: (where: string): string =>
      `${where}: "keepExisting" only goes in a file with "assemble": "json"`,
    sourceFields: (where: string, fields: readonly string[]): string => `${where}: "source" needs ${fields.join(', ')}`,
    exactlyOneOf: (where: string): string => `${where} must declare "template", "blocks" or "sameAs", exactly one`,
    sameAsShape: (where: string): string => `${where}.sameAs must be the path of another file`,
    assembleNeedsBlocks: (where: string): string => `${where}: "assemble" only goes with "blocks"`,
    modeGot: (where: string, modes: string[], got: string): string =>
      `${where}.mode must be one of ${modes.join(', ')} — got "${got}"`,
    variantsShape: (where: string): string => `${where}: "variants" must be an object of capability to package`,
    variantsText: (where: string): string => `${where}: "variants" must map each capability to text`,
    recommendedShape: (where: string): string => `${where}: "recommended" must be true or a list of capabilities`,
    resolvedVersionShape: (where: string): string => `${where}: "resolvedVersion" must be an object { by }`,
    machineMissing: (where: string): string =>
      `${where}: a "machine" module needs a "machine" block { bin, check, scope }`,
    machineKind: (where: string): string => `${where}: only a module of kind "machine" can carry a "machine" block`,
    machineShape: (where: string): string =>
      `${where} must be an object with a text "bin", a "check" command and a "scope"`,
    alsoInstallsShape: (where: string): string =>
      `${where}: "alsoInstalls" must map each package to a version, e.g. { "@angular/build": "{{angularCliVersion}}" }`,
    transitionContextShape: (where: string): string => `${where} must be an object { version?, stack?, project? }`,
    transitionNeedsReason: (where: string): string => `${where}: rejecting needs a "reason"`,
    catalogMissing: (path: string): string => `Cannot find the modules folder at ${path}`,
    noCatalog: (engineRoot: string): string =>
      `No catalog: there is no modules folder next to the engine (${engineRoot}). Pass ${FLAG.catalog} <folder> or set ${CATALOG_ENV}; examples/catalog is a starting point`,
    catalogFlagValue: `${FLAG.catalog} needs a folder`,
    defaultsShape: (path: string): string => `${path}: "defaults" must be an object { locale? }`,
    defaultLocale: (path: string, locale: string, known: string[]): string =>
      `${path}: defaults.locale "${locale}" is not one canon offers (${known.join(', ')})`,
    moduleDuplicate: (id: string): string => `Two modules declare the id "${id}"`,
    categoryShape: (where: string, index: number): string => `${where}: categories[${index}] must be an object`,
    categoryNeeds: (where: string, index: number, field: string): string =>
      `${where}: categories[${index}] needs "${field}"`,
    categoriesMissing: (path: string): string => `Cannot find ${FILE.categories} at ${path}`,
    categoriesNotList: (path: string): string => `${path}: "categories" must be a list`,
    categoryDuplicate: (id: string): string => `Two categories declare the id "${id}"`,
    moduleUnknown: (id: string): string => `Module "${id}" does not exist`,
    unsatisfied: (id: string, capability: string): string =>
      `"${id}" needs the capability "${capability}" and no selected module provides it`,
    conflict: (id: string, capability: string): string => `"${id}" cannot coexist with "${capability}"`,
    appNeedsFoundation: (where: string): string =>
      `${where}: "app" only goes on a "foundation" module: it is the module that owns an app`,
    appDouble: (app: string, first: string, second: string): string =>
      `${first} and ${second} both own the app "${app}": a monorepo has one foundation per app`,
    appMissing: (module: string): string =>
      `${module} has a scaffold but no "app": in a monorepo every scaffold belongs to an app (web, api or docs)`,
    doubleOwner: (path: string, first: string, second: string): string =>
      `"${path}" is claimed by "${first}" and "${second}"`,
    sameAsInvalid: (path: string, module: string, target: string): string =>
      `"${path}" of "${module}" copies "${target}", which is not among the selected modules or is itself a copy`,
  },

  catalogChanges: {
    fileMissing: (path: string): string => `Cannot find ${path}`,
    notAList: (path: string, field: string): string => `${path}: "${field}" must be a list`,
    moduleExists: (id: string): string => `modules/${id}/ already exists`,
    categoryExists: (id: string): string => `Category "${id}" already exists`,
    categoryUnknown: (id: string): string => `Category "${id}" does not exist`,
    notBlockBased: (path: string, file: string): string => `${path}: ${file} is not assembled from blocks`,
    fileDeclared: (path: string, file: string): string => `${path} already declares ${file}`,
    fileNotDeclared: (path: string, file: string): string => `${path} does not declare ${file}`,
    matrixDuplicate: (list: string, entry: string): string => `matrix.json already lists ${entry} under "${list}"`,
    matrixUnknown: (list: string, entry: string): string => `matrix.json does not list ${entry} under "${list}"`,
    entryUnknown: (path: string, entry: string): string => `${path} has no entry "${entry}" with those conditions`,
    entryAmbiguous: (path: string, entry: string, count: number): string =>
      `${path} has ${count} entries "${entry}" with the same conditions: nothing was changed`,
    fileAmbiguous: (path: string, file: string, count: number): string =>
      `${path} declares ${file} ${count} times with different conditions: say which one, nothing was removed`,
    fileExists: (path: string): string => `${path} already exists and canon catalog does not overwrite it`,
    nothingWritten: (detail: string): string => `Nothing was written: the catalog would stop loading. ${detail}`,
    notes: {
      newEntry: 'new',
      modified: 'modified',
      newCategory: 'new category',
      inEntry: (id: string): string => `in the entry "${id}"`,
      addedTo: (section: string): string => `added under "${section}"`,
      blocksOf: (file: string): string => `"blocks" array of ${file}`,
      newFileEntry: 'new file under "files"',
      removedFromFiles: 'removed from "files"; the template is kept',
      removedFrom: (section: string): string => `removed from "${section}"`,
    },
  },

  prompt: {
    typeNumber: (count: number): string => `Type a number from 1 to ${count}.`,
    moreAbove: (count: number): string => `${count} more`,
    moreBelow: (count: number): string => `${count} more`,
    selectKeys: '↑↓ move · ⏎ choose',
    selectKeysWithBack: '↑↓ move · ⏎ choose · esc back · q quit',
    multiFallbackTitle: (question: string): string => `${question}  (numbers separated by space, Enter for none)`,
    multiKeys: (back: boolean, marked: number): string =>
      `↑↓ move · space mark · a all · ⏎ confirm${back ? ' · esc back' : ''}  ${marked > 0 ? `(${marked})` : ''}`,
    inputKeys: 'type · ⏎ confirm · esc back',
    required: 'This field is required.',
  },

  board: {
    none: 'none',
    keys: '↑↓ move · ←→ change · space toggle · ⏎ see options · esc back · q quit',
    linesAbove: (count: number): string => `↑ ${count} more lines`,
    linesBelow: (count: number): string => `↓ ${count} more lines`,
  },

  menu: {
    kinds: {
      default: { label: 'Default', hint: 'web + API monorepo with shared contracts and the docs hub, no questions' },
      webapp: { label: 'WebApp', hint: 'Angular with your recommended picks' },
      api: { label: 'API' },
      fullstack: { label: 'WebApp + WebAPI', hint: 'the Default, with every choice on a board' },
      recipe: { label: 'Recipes', hint: 'a saved stack, opened on the board to adjust' },
    },
    rigor: {
      experiment: { label: 'Experiment', hint: 'Biome · typecheck · Gitleaks · Knip' },
      production: {
        label: 'Production',
        hint: 'users, money or other people’s data: + OSV-Scanner · Semgrep · actionlint · zizmor · required tests',
      },
    },
    locales: { esMX: 'Spanish (Mexico)', enUS: 'English (US)' },
    confirm: { create: 'Create', adjust: 'Adjust', cancel: 'Cancel' },
    recipesEmpty: { back: 'Back', quit: 'Quit' },
    scopes: { web: 'WebApp', api: 'API', agents: 'Agents', ops: 'Operations', project: 'Project' },
    fields: { project: 'Project', rigor: 'Rigor', locale: 'Language' },
    agentsHint: 'only if you work with AI agents',
    continue: 'Continue  →',
    noLongerApplies: (category: string, option: string): string => `${category}: ${option} no longer applies`,
    replaced: (category: string, from: string, to: string): string => `${category}: ${from} → ${to}`,
    none: 'none',
    trial: 'trial',
    whatToCreate: 'What do you want to create?',
    noRecipes: 'No recipes yet. Add one with canon catalog: Add → A recipe.',
    recipesTitle: 'Recipes',
    quitQuestion: 'Quit without creating the project?',
    quitNo: 'No, keep going',
    quitYes: 'Yes, discard my choices',
    createQuestion: 'Create the project?',
    cancelled: 'Cancelled. Nothing was written.',
    summary: {
      shared: 'Shared',
      domain: 'Domain',
      agents: 'Agents',
      operations: 'Operations',
      machine: 'Machine tools',
      guards: 'Guards',
      i18n: (variant: string): string => `i18n: ${variant}`,
      compatibleWith: (framework: string, version: string): string => `compatible with ${framework} ${version}`,
      skills: (names: string[]): string => `skills: ${names.join(', ')}`,
      noAgents: 'none: project without rules, MCP or skills',
      trials: (count: number): string => `${count} in trial`,
      unchosen: (titles: string[]): string => `not chosen: ${titles.join(', ')}`,
    },
  },
  catalog: {
    areas: { web: 'WebApp', api: 'API and data', agents: 'Agents', ops: 'Operations', project: 'Project' },
    back: 'Back',
    quit: 'Quit',
    backToStart: 'Back to the start',
    pickArea: 'Which area?',
    pickCategory: 'Which category?',
    idTaken: (id: string): string => `${SYMBOL.warning} "${id}" already exists: pick another`,
    optionCount: (count: number): string => `${count} ${count === 1 ? 'option' : 'options'}`,
    arrivesActivated: 'arrives activated',
    newCategoryChoice: `${SYMBOL.plus} Create a new category`,
    recommendedTag: `${SYMBOL.star} recommended`,
    sometimesRecommended: `${SYMBOL.star} sometimes recommended`,
    alwaysArrives: 'always arrives',
    fileMissing: 'the file does not exist',
    nothing: 'nothing',
    none: 'None',
    unknownUser: 'unknown',

    notice: { cannotApply: 'Cannot apply', nothingWritten: 'Nothing was written' },

    confirm: {
      remaining: 'What is left to do',
      write: { label: 'Write the changes', hint: 'modifies the canon repo; undone if it does not load' },
      preview: { label: 'Only save a preview', hint: `in ${PREVIEW_DIR}/, does not touch the catalog` },
      discard: 'Discard',
    },

    rejectedBefore: {
      title: (label: string): string => `${label} was rejected before`,
      headline: (label: string, at: string, by: string, count: number): string =>
        `${label} was rejected on ${at} by ${by}${count > 1 ? ` (${count} times in all)` : ''}.`,
      reason: (reason: string): string => `Because: ${reason}`,
      context: (context: string): string => `Context: ${context}`,
      reconsiderWhen: (when: string): string => `Reconsider when: ${when}`,
      reopen: 'Reopen it as a trial',
      reopenHint: 'adds a history entry; nothing is deleted',
      different: 'It is something else: keep adding',
      reopenReason: 'Why look at it again?',
      reopenReasonHint: 'One sentence. E.g.: the maintainer fixed the issue that made me reject it',
      reopenTitle: (label: string): string => `Reopen ${label}`,
      next: 'Try it in a real project, then approve it with Modify: Status of a module.',
    },

    status: {
      target: {
        label: 'The status of a module',
        hint: 'trial, approved or rejected; also automatic and machine modules',
      },
      pickModule: 'Which module?',
      moduleHint: (status: string, kind: string, auto: boolean): string =>
        [status, kind, ...(auto ? ['automatic'] : [])].join(' · '),
      pickStatus: (label: string, current: string): string => `New status for ${label} (now ${current})`,
      meaning: {
        trial: 'being tried, never recommended',
        approved: 'wanted in projects',
        rejected: 'discarded, with the reason kept',
      },
      impactTitle: (label: string, to: string): string => `Impact of moving ${label} to ${to}`,
      go: 'Continue',
      pickAnother: 'Pick another',
      leave: 'Leave it as it is',
      reason: 'Why?',
      reasonRequired: 'One sentence. It is required when rejecting: it is what the warning shows later',
      reasonOptional: 'Optional. One sentence',
      stack: 'On which stack?',
      stackHint: 'E.g.: Angular 22. Empty to skip',
      project: 'In which project?',
      projectSandbox: 'A sandbox project',
      projectReal: 'A real project',
      projectNone: 'Skip',
      autoRejected: 'It enters projects on its own: rejecting it removes it from every new project.',
      machineRejected: 'It is a machine tool: projects that already expect it keep it in .canon.json.',
      approveRefused: (id: string, failed: string[], stale: string[]): string =>
        [
          "Approving needs evidence: a matrix case with it that passed verify against today's versions.",
          ...(failed.length === 0 ? [] : [`Failing: ${failed.join(', ')}.`]),
          ...(stale.length === 0 ? [] : [`Recorded before its version moved: ${stale.join(', ')}.`]),
          `Run: canon matrix --only ${id}`,
        ].join(' '),
      approveEvidence: (label: string, at: string, dirty: boolean): string =>
        `Evidence: ${label}, passed on ${at}${dirty ? ' (the tree had uncommitted changes)' : ''}. It is recorded in the transition.`,
      recommendedCleared: 'It stops being recommended: a trial or rejected module never is.',
      title: (label: string, to: string): string => `${label}: ${to}`,
      next: 'Run pnpm test; the recipes and the board read the new status.',
    },

    impact: {
      onlyProvider: (capability: string, affected: string[]): string =>
        `Was the only provider of ${capability}: ${affected.join(', ')} would stop appearing.`,
      onlyProviderUnneeded: (capability: string): string =>
        `Was the only provider of ${capability}, but nothing asks for it.`,
      affectedCategory: (title: string): string => `the category "${title}"`,
      affectedOption: (label: string, category: string): string => `${label} (${category})`,
      emptyCategory: (title: string): string => `"${title}" would be left empty and disappear from the menu.`,
      noRecommended: (title: string, options: string[]): string =>
        `"${title}" would be left without a recommended option. Options: ${options.join(', ')}.`,
      wasRecommendedIn: (capabilities: string[], title: string): string =>
        `Was the recommended one in ${capabilities.join(', ')}; there "${title}" would be left without one.`,
      noRecipe: 'No recipe uses it.',
      usedByRecipes: (names: string[]): string => `Used by recipes: ${names.join(', ')}.`,
      projectsUntouched: 'Projects already created are not touched; canon why will keep explaining it.',
      nothingDepends: 'Nothing else depends on this module.',
      retiresOptions: (count: number, labels: string[]): string =>
        `Its ${count} options would be retired too: ${labels.join(', ')}.`,
      projectsUntouchedShort: 'Projects already created are not touched.',
    },

    category: {
      pickArea: 'Which area does the category belong to?',
      name: 'What is the category called?',
      nameHint: 'How you will see it on the board. E.g.: Data tables',
      id: 'Category id',
      idHint: 'In English and kebab-case, e.g. data-table. Modules will be named <id>-<option>',
      activated: 'Does it arrive activated in new projects?',
      activatedNo: { label: 'No, it is offered off', hint: 'the usual: charts, maps, editor…' },
      activatedYes: {
        label: 'Yes, its recommended option is installed',
        hint: 'only if almost every project needs it',
      },
      when: 'When does it make sense to offer it?',
      whenHint: 'Tick what must be present. Unticked = always shown in its area.',
      emptyTitle: 'An empty category does not appear in the menu',
      addFirst: 'Add its first option now',
      onlyCategory: 'Only add the category',
      title: 'New category',
      position: 'Where does it go on the board?',
      next: [
        'Add at least one option: pnpm catalog → Add → A library. Without options it does not appear in the menu.',
      ],
    },

    library: {
      pickArea: 'Which area does the library belong to?',
      pickCategory: 'Which category?',
      name: 'What is the library called?',
      nameHint: 'With the major version if it helps tell them apart. E.g.: NG-ZORRO 22',
      id: 'Module id',
      idHint: 'It is also the folder name under modules/',
      packages: 'Which npm packages does it install?',
      packagesHint:
        'What you would put in "pnpm add", without a version. Several separated by spaces. E.g.: @angular/material @angular/cdk',
      needs: 'What does it need besides what the category already asks for?',
      categoryAsks: (list: string[]): string =>
        `The category already asks for: ${list.length === 0 ? 'nothing' : list.join(', ')}.`,
      needsExample: 'E.g.: tick framework:angular if it only works with Angular.',
      wire: 'Does the project import it yet?',
      wireYes: {
        label: 'Not yet: wire it as a dependency',
        hint: 'a package.json block with a Knip ignore, like zustand',
      },
      wireNo: { label: 'It needs its own files', hint: 'add them after: Add → A file of a module' },
      wiredWatch:
        'wired only: nothing imports it until first use, so Knip ignores the dependency (not a tracing limitation, it is true until first use)',
      channel: 'How should canon refresh move its version?',
      channelMinor: {
        label: 'latest-minor',
        hint: 'within its major; for an API the generated code calls, which a major release breaks',
      },
      channelStable: { label: 'latest-stable', hint: 'to every stable release; for what no generated code calls' },
      templateValue: (name: string): string => `What do templates call the version of ${name}?`,
      templateValueHint: 'Written {{like_this}} in a template. Shorten it if the name is long: tanstackQueryVersion',
      templateValueShape: (value: string): string =>
        `"${value}" must be camelCase letters and digits, starting lowercase`,
      templateValueTaken: (value: string, by: string): string => `${value} is already the version of ${by}`,
      provides: 'What does it provide?',
      providesHint:
        'Mark a capability only if other modules must require it or conflict with it. E.g.: email and email:ses for an email provider.',
      bestFor: 'When is it the right pick?',
      bestForAlone: 'Optional: it is the only one in its category',
      bestForCompeting: (others: number): string => `Required: it competes with ${others} more option(s)`,
      reason: 'Why is it in your catalog?',
      reasonHint: 'One sentence. It is what canon why will answer a year from now',
      title: 'New library',
      next: {
        templates:
          'If it generates files (providers, config), add the templates under files/ and declare each one under "files".',
        placeholderVersion: (version: string): string =>
          `The version in ${FILE.versions} is a placeholder (${version}): canon ${COMMAND.refresh} resolves it.`,
        wired: (block: string): string =>
          `Wired as a dependency in blocks/${block}. Move it to devDependencies there if it is a build tool.`,
        test: 'Run pnpm test: the catalog test validates ids, requires and recommendations.',
        seeIt: (area: string): string => `See it on the board: canon create <name> → ${area}.`,
        trial:
          'It starts as trial: shown, but never pre-selected. Approve it once a real create with it has passed verify.',
      },
      guide: {
        title: (label: string): string => `# How to change ${label}`,
        whatItIs: '## What it is',
        description: (id: string, category: string, reason: string): string =>
          `Module ${id}, from the category "${category}". ${reason}.`,
        howToChange: '## How to change what it generates',
        steps: (id: string): string[] => [
          `1. Templates go in modules/${id}/files/ and each one is declared under "files" in module.json.`,
          '2. Write templates with a .tpl extension; the real name comes from "path".',
          '3. Version numbers are requested from versions.json ({{versionName}}), never written by hand.',
        ],
        verify: '## Verify',
      },
    },

    skill: {
      name: 'What is the skill called?',
      nameHint:
        'Same name as its folder in the source repo and the name in its SKILL.md. E.g.: test-driven-development',
      repo: 'Which repo is it copied from?',
      repoHint: 'Repository URL, so it can be updated later',
      license: 'What license does it have?',
      when: 'When should it reach a project?',
      whenHint: 'Tick what must be present. Unticked = arrives whenever there are agents.',
      whenExample: `E.g.: ${CAPABILITY.ui} for a UI skill; ${CAPABILITY.rigorProduction} for a security one.`,
      title: 'New skill',
      descriptionPending: `${PENDING_MARKER}: when this skill should be used, in one sentence`,
      bodyPending: (repo: string): string =>
        `${PENDING_MARKER}: copy the skill content here from ${repo} and record the commit in source.ref of module.json.`,
      next: (repo: string, agentsModule: string, id: string): string[] => [
        `Copy SKILL.md from ${repo} to modules/${agentsModule}/files/skills/${id}.tpl, unchanged, and remove the ${PENDING_MARKER} markers: pnpm test fails until then.`,
        'Record the commit in source.ref (it says <commit> now) and confirm source.path.',
        "If the license requires shipping the copyright notice, keep its text next to the copies (.claude/skills/LICENSE-agent-skills.txt is addyosmani's).",
        'It is a frozen copy: canon refresh does not update it.',
        'See it: pnpm demo create x --dry-run.',
      ],
    },

    rule: {
      scope: 'Which projects does the rule apply to?',
      scopeAll: { label: 'All of them', hint: 'block with no condition' },
      scopeUi: { label: 'Only with a UI', hint: `block with requires: ${CAPABILITY.ui}` },
      scopeApi: { label: 'Only with an API', hint: `block with requires: ${CAPABILITY.api}` },
      scopeOther: { label: 'Only with other capabilities', hint: 'any capability a module provides, e.g. payments' },
      scopePick: 'Which capabilities must the project have?',
      scopePickHint: 'All of them must be present for the rule to arrive. An empty choice goes back.',
      topic: 'What topic is the rule about?',
      topicHint: 'Rules are grouped by topic, not one per file. E.g.: error handling',
      clashTitle: 'A block for that topic already exists',
      clash: (block: string, title: string): string[] => [
        `${block} already covers "${title}". Add the rule there instead of creating another block:`,
        'Modify → An agent rule.',
      ],
      skeleton: (title: string): string =>
        `## ${title}\n\n${PENDING_MARKER}: write the rule in the imperative and give the why in the same sentence.\n`,
      title: 'New agent rule',
      next: {
        write: (agentsModule: string, id: string): string =>
          `Write the rule in modules/${agentsModule}/blocks/${id}.md. It has a ${PENDING_MARKER} marker: pnpm test fails until you remove it, so it does not reach a project half-done.`,
        order: 'The position in "blocks" is the order in AGENTS.md; the new block goes last.',
        biome: 'If the rule can also be expressed as a Biome rule, do it: the one that breaks the build wins.',
        prompt: (title: string, agentsModule: string, id: string): string =>
          `Prompt for Claude Code: "Write the agent rule '${title}' in canon at modules/${agentsModule}/blocks/${id}.md. Work in checkpoints."`,
      },
    },

    fileEntry: {
      pickModule: 'Which module does the file belong to?',
      path: 'Which file in the generated project?',
      pathHint: 'Relative to the app, or to the root with "at root". E.g.: src/app/providers.ts, .env.example',
      badPath: (path: string): string => `"${path}" must be relative and stay inside the project`,
      part: 'How does the module write it?',
      parts: {
        template: { label: 'The whole file', hint: 'a template under files/' },
        markdown: { label: 'A section of a shared markdown file', hint: 'a block, joined with canon:block markers' },
        json: { label: 'Keys merged into a JSON file', hint: 'a block; package.json, tsconfig.json' },
        lines: { label: 'Lines added to a text file', hint: 'a block; .gitignore, .env.example' },
        slots: { label: "Fills into another module's skeleton", hint: 'a block with canon:fill sections' },
      },
      others: (modules: string[]): string =>
        `Also written by: ${modules.join(', ')}. Its blocks must use the same assemble and mode.`,
      noSkeleton: 'No skeleton there',
      noSkeletonBody: (path: string): string[] => [
        `No module owns ${path} with canon:slot lines, so there is nothing to fill.`,
        'Add the slot to the skeleton first: Modify → A template.',
      ],
      slots: 'Which slots does it fill?',
      slotsHint: 'A block can fill several; an empty choice goes back.',
      mode: 'Which mode?',
      modes: {
        seeded: { label: 'seeded', hint: 'the project owner will rewrite it: source, README' },
        merged: { label: 'merged', hint: 'a list where order does not matter: package.json, .gitignore' },
        managed: { label: 'managed', hint: 'configuration canon must be able to change for everyone' },
      },
      requires: 'When does it arrive? All of these must be present',
      requiresAny: 'And at least one of these (empty: no such list)',
      unless: 'And never when any of these is present',
      conditionsHint: 'Enter with nothing marked: no condition.',
      root: 'In a monorepo, where does it go?',
      rootNo: { label: 'Into the app of its module', hint: 'the usual' },
      rootYes: { label: 'To the project root', hint: 'at: root; its path may start with apps/<app>' },
      name: 'File name under modules/',
      nameHint: 'Templates go in files/, blocks in blocks/.',
      nameTaken: (name: string): string => `${name} already exists in this module`,
      declared: 'Already declared',
      declaredBody: (path: string): string[] => [
        `This module already declares ${path} with the same conditions and another origin.`,
        'Give the new entry other conditions (a twin), or edit the existing one by hand.',
      ],
      title: (id: string, path: string): string => `${id}: ${path}`,
      next: {
        write: (file: string): string =>
          `Write ${file}. It has a ${PENDING_MARKER} marker: pnpm test fails until you replace it, so it does not reach a project half-done.`,
        fill: 'Each canon:fill line opens the section for that slot; what follows it is inserted as written.',
        prompt: (id: string, file: string, path: string): string =>
          `Prompt for Claude Code: "In canon, write modules/${id}/${file}, which generates ${path}. Then run the tests and canon matrix --only ${id}. Work in checkpoints."`,
      },
    },

    tool: {
      name: 'What is it called in versions.json?',
      nameHint: 'The image or tool name. E.g.: redis, valkey',
      nameTaken: (name: string): string => `${name} already has a version entry`,
      badName: (name: string): string => `"${name}" must be lowercase letters, digits, - . / or @`,
      source: 'Where are its versions listed?',
      sourceHint: 'Read by people when they bump it; canon refresh does not move a pinned entry',
      resolved: 'Which version is pinned?',
      resolvedHint: 'As the image tag takes it. E.g.: 8.0, 18',
      templateValue: 'What do templates call it?',
      templateValueHint: 'E.g.: image: redis:{{redisVersion}}',
      title: (name: string): string => `New pinned tool: ${name}`,
      next: {
        use: (value: string): string => `Use it in a template as {{${value}}}, e.g. in a compose file's image tag.`,
        pinned:
          'It is pinned: canon refresh never moves it. Bump it by hand in versions.json when its support window says so.',
      },
    },

    matrixCase: {
      kind: 'Which kind of case?',
      pair: { label: 'A pair', hint: 'two modules of different categories that meet in one project' },
      extra: { label: 'A fixed combination', hint: 'a whole module list no single category explains' },
      first: 'First module of the pair?',
      second: 'Second module?',
      base: 'Which recipe does the case start from?',
      defaultBase: (id: string): string => `${id} (the default)`,
      id: 'Case id',
      idHint: 'kebab-case, shown in matrix-results.json. E.g.: next-auth-clerk',
      modules: 'Which modules? It starts from the base recipe',
      modulesHint: 'Swap what the case is about; auto modules are added by create as usual.',
      rigor: 'Which rigor?',
      why: 'Why is this case needed?',
      whyHint: 'What no other case reaches. E.g.: Prisma on MySQL: the adapter and the shadow database differ',
      invalid: (problem: string): string => `create would refuse this selection: ${problem}`,
      title: (label: string): string => `New matrix case: ${label}`,
      next: {
        run: (id: string): string => `Run canon matrix --only ${id} to produce its evidence.`,
      },
    },

    recipe: {
      id: 'Recipe id',
      idHint: 'kebab-case; canon create --recipe <id>. E.g.: webapp-solid',
      name: 'What is it called?',
      nameHint: 'How the first screen of canon create shows it. E.g.: WebApp (Solid)',
      description: 'What is it for?',
      descriptionHint: 'One sentence for the menu.',
      topology: 'Which topology?',
      topologies: {
        'single-app': { label: 'single-app', hint: 'one app at the root' },
        monorepo: { label: 'monorepo', hint: 'apps/ and packages/, each app with its framework' },
      },
      startFrom: 'Start from which recipe?',
      scratch: { label: 'From scratch', hint: 'only core-quality' },
      modules: 'Which modules?',
      modulesHint: 'Auto modules are added by create; the catalog test checks that none is rejected.',
      rigor: 'Which rigor?',
      rigors: {
        experiment: { label: 'Experiment', hint: 'the default: Biome, typecheck, Gitleaks, Knip' },
        production: {
          label: 'Production',
          hint: 'users, money or other people’s data: the stronger guards and the required tests',
        },
      },
      coverage: 'How does canon matrix test it?',
      coverageCase: {
        label: 'One case',
        hint: 'it creates the recipe as it is: cheap, and enough for a recipe made of picks',
      },
      coverageBase: {
        label: 'A base',
        hint: 'canon matrix varies every category from it, as webapp-react does: one case per option',
      },
      caseWhy: (name: string): string => `${name} as the recipe states it`,
      rigorRefused: (problem: string): string => `The recipe's modules do not fit that rigor: ${problem}`,
      title: (id: string): string => `New recipe: ${id}`,
      next: {
        case: (id: string): string => `Run canon matrix --ids ${id} to produce its evidence.`,
        create: (id: string): string => `Try it: canon create demo --recipe ${id}, then pnpm run verify inside it.`,
        matrix: 'Run canon matrix: a new base adds a case per category option, so it takes a while.',
        pinned: 'Tests that pin the shape of the real catalog (matrix.test.ts) may need their numbers updated.',
      },
    },

    retireFile: {
      pickModule: 'Which module?',
      pick: 'Which entry?',
      always: 'always',
      title: (id: string, path: string): string => `${id}: remove ${path}`,
      next: {
        kept: (file: string): string => `${file} stays on disk; delete it by hand if nothing else uses it.`,
        slots: (path: string): string =>
          `${path} is a skeleton: modules that fill its slots fail with SLOT_NO_TEMPLATE until another owner exists.`,
      },
    },

    position: {
      first: 'At the start',
      after: (title: string): string => `After ${title}`,
      orderHint: (order: number): string => `order ${order}`,
      noRoom: (choice: string): string =>
        `No whole number fits there (${choice}): pick another place, or renumber categories.json by hand.`,
    },

    modifyCategory: {
      pick: 'Which category?',
      pickField: 'Which field?',
      fields: {
        title: 'how it reads on the board',
        position: 'its place inside its area',
        preselected: 'whether its recommended option arrives activated',
        requires: 'shown only when all of these are present',
        requiresAny: 'shown when at least one of these is present',
      },
      yes: 'activated',
      no: 'off',
      title: 'What is the category called?',
      position: 'Where does it go on the board?',
      change: (title: string, field: string): string => `${title}: ${field}`,
      next: {
        options:
          'Its options keep their own requires: check that none asks for something the category no longer guarantees.',
        board: (area: string): string => `See it on the board: canon create <name> → ${area}.`,
      },
    },

    capability: {
      typeAnother: 'Type another…',
      typeAnotherHint: 'one no module provides yet',
      type: 'Which capability?',
      typeHint: 'Lowercase words with - and narrowed with :. E.g.: payments, orm:prisma, framework:svelte',
      invalid: (value: string): string => `"${value}" is not a capability: lowercase words with - and :`,
      taken: (value: string): string => `${value} is already in the list: mark it there`,
      nobodyProvides: 'no module provides it yet',
    },

    manifest: {
      pickModule: 'Which module?',
      pickField: 'Which field?',
      fields: {
        provides: 'what other modules can require or conflict with',
        requires: 'all of these must be present',
        requiresAny: 'at least one of these must be present',
        conflicts: 'never in the same project as these',
        packages: 'what it installs, each with an entry in versions.json',
        watch: 'what to keep an eye on',
        auto: 'enters on its own once its requires are met',
        exclusive: 'a host resource its matrix cases do not share',
        order: 'position among the options of its category',
        brief: 'commands, scaffold, remove, proof: a prompt for Claude Code',
      },
      empty: 'empty',
      absent: 'not set',
      pick: (field: string): string => `${field}: mark what it should hold`,
      packagesQuestion: 'Which packages does it install?',
      packagesHint:
        'Names separated by spaces or commas. A name with no entry in versions.json gets one, to be resolved',
      packagesChannel: 'Which channel do the new packages follow?',
      packagesRemoved: (names: string[]): string =>
        `${names.join(', ')} no longer listed: their versions.json entries are kept, in case another module uses them.`,
      packagesResolve: (names: string[]): string =>
        `Resolve ${names.length === 1 ? 'it' : 'them'}: ${names.map((name) => `canon refresh --only ${name} --write`).join(' · ')}`,
      otherSide: 'Also write the other side of the conflict?',
      otherSideHint: 'A conflict is written on both modules, so --modules refuses the pair from either side.',
      otherSideChoice: (id: string, capability: string): string => `${id}: conflicts gains ${capability}`,
      watchAction: 'watch',
      watchAdd: 'Add a line',
      watchRemove: (line: string): string => `Remove: ${line}`,
      watchLine: 'What should be watched?',
      watchLineHint: 'One sentence a reviewer can check. E.g.: v7 drops the CommonJS build',
      auto: 'Does it enter on its own once its requires are met?',
      yes: 'Yes',
      no: 'No',
      exclusive: 'Which host resource? Empty removes it',
      exclusiveHint: 'E.g.: supabase-ports',
      order: 'Which position? Empty removes it',
      orderHint: 'A whole number; options without one follow by id',
      notNumber: (value: string): string => `"${value}" is not a whole number. Nothing was changed.`,
      notNumberTitle: 'Not a position',
      unchangedTitle: 'Nothing to change',
      unchanged: 'The field already holds that.',
      title: (id: string, field: string): string => `${id}: ${field}`,
      briefField: 'Which field?',
      briefWish: 'What should change?',
      briefWishHint: 'In your words. E.g.: run the shadcn CLI with --base radix as well',
      briefTitle: (id: string, field: string): string => `Prompt for ${id}: ${field}`,
      brief: (id: string, field: string, wish: string): string[] => [
        `Prompt for Claude Code: "In canon, change \`${field}\` of modules/${id}/module.json: ${wish}. Read docs/catalog-flow.md for the field, then run the tests and canon ${COMMAND.matrix} ${FLAG.only} ${id}. Work in checkpoints."`,
        'Commands and proofs are found by running the tool without a terminal; a form cannot know the flags.',
      ],
      next: {
        test: 'Run pnpm test: the catalog test checks requires, conflicts and provides against each other.',
        noOwnCapability: (id: string): string =>
          `${id} provides nothing specific, so the other side of the conflict was not written: give it a provides first.`,
        removedConflict: 'A removed conflict stays on the other module until you remove it there too.',
        matrix: (id: string): string => `Run canon ${COMMAND.matrix} ${FLAG.only} ${id} to see it in real projects.`,
      },
    },

    open: {
      pickModule: 'Which module opens to another capability?',
      noConditions: 'No conditions',
      noConditionsBody: (id: string): string[] => [
        `${id} names no capability in its conditions: it already applies everywhere.`,
      ],
      beside: 'Beside which capability?',
      besideHint: 'The one the new capability is an alternative to. E.g.: framework:angular',
      target: (beside: string): string => `What is the alternative to ${beside}?`,
      markHint:
        'These entries name no condition, so they apply everywhere. Mark the ones written only for the capability you open beside: they get it as a requires and stay there.',
      mark: (from: string): string => `Which entries with no condition are only for ${from}?`,
      typeBeside: 'Beside which capability? Nothing in the module names one yet',
      shared: (to: string): string => `Which entries also work with ${to}? Unmarked ones need a twin`,
      sharedHint:
        'Marked: its condition widens. Unmarked: the file differs per framework and gets an entry of its own.',
      nothingTitle: 'Nothing to open',
      nothing: (id: string, to: string): string[] => [`${id} already accepts ${to} everywhere it could.`],
      title: (id: string, to: string): string => `Open ${id} to ${to}`,
      next: {
        ambiguous: (label: string): string =>
          `${label}: the module has several entries with no condition for this path, so none could be told apart: give each its condition by hand.`,
        twin: (label: string, to: string): string =>
          `${label}: add a twin entry for ${to} (Add → A file of a module, or by hand) and write its template.`,
        blocked: (label: string): string =>
          `${label}: its condition already has a requiresAny, so (old or new) cannot be added to requires. Use a capability both provide, or a twin.`,
        moduleBlocked: (id: string): string =>
          `${id}: the module-level requires could not be widened for the same reason; edit it by hand.`,
        variants: (to: string): string => `It has variants: add the package for ${to} if it needs another one.`,
        versions: 'If a package changes for the new capability, add it to versions.json.',
      },
    },

    retireLibrary: {
      pickOption: 'Which library do you want to retire?',
      impactTitle: (label: string): string => `Impact of retiring ${label}`,
      go: 'Continue and retire',
      pickAnother: 'Pick another',
      reason: 'Why is it being retired?',
      reasonHint: 'One sentence. E.g.: no releases in 14 months; the maintainer left the project',
      replacedBy: 'What replaces it?',
      title: (label: string): string => `Retire ${label}`,
      next: {
        menu: "It stops appearing in canon create's board from the next project on.",
        recipe: (recipe: string, module: string): string =>
          `Edit recipes/${recipe}.json: it uses ${module}, which is being retired. pnpm test fails until you change it.`,
        versions: 'Its versions.json entry is kept while the folder exists.',
        test: 'Run pnpm test.',
      },
    },

    retireSkill: {
      noneTitle: 'There are no skills',
      none: 'The agents module declares no skills.',
      pick: 'Which skill do you want to retire?',
      title: (name: string): string => `Retire ${name}`,
      next: (agentsModule: string, template: string): string[] => [
        `It stops reaching new projects. The template is kept at modules/${agentsModule}/files/${template}.`,
        'Existing projects keep the file: canon update does not delete what it already wrote.',
        'Run pnpm test.',
      ],
    },

    retireCategory: {
      pick: 'Which category do you want to retire?',
      impactTitle: (title: string): string => `Impact of retiring "${title}"`,
      go: 'Retire the category and its options',
      reason: 'Why is it being retired?',
      reasonHint: 'One sentence. It is written on the category and on each of its options',
      title: (title: string): string => `Retire "${title}"`,
      next: {
        menu: "The category and its options stop appearing in canon create's board from the next project on.",
        recipe: (recipe: string): string =>
          `Edit recipes/${recipe}.json: it uses options of this category. pnpm test fails until you change it.`,
        test: 'Run pnpm test.',
      },
    },

    modifyRecipe: {
      pick: 'Which recipe?',
      pickField: 'Which field?',
      fields: {
        name: 'how the first screen shows it',
        description: 'the sentence that explains it',
        modules: 'what it installs',
        rigor: 'experiment, or production with the stronger guards',
        matrix: 'how canon matrix tests it',
      },
      matrixNow: { base: 'a base', case: 'one case', none: 'nothing' },
      change: (id: string, field: string): string => `${id}: ${field}`,
      next: {
        create: (id: string): string => `Try it: canon create demo --recipe ${id}, then pnpm run verify inside it.`,
        matrix: (id: string): string => `Run canon matrix --only ${id} (or --ids) to refresh its evidence.`,
        pinned: 'A base adds a case per category option: it takes a while. matrix.test.ts may pin the numbers.',
      },
    },

    retireRecipe: {
      pick: 'Which recipe do you want to retire?',
      impactTitle: (name: string): string => `Impact of retiring "${name}"`,
      go: 'Retire the recipe',
      reason: 'Why is it being retired?',
      reasonHint: 'One sentence. It is written on the recipe',
      title: (id: string): string => `Retire "${id}"`,
      matrixEntries: (count: number): string =>
        `${count} ${count === 1 ? 'entry' : 'entries'} of matrix.json start from it and go with it`,
      keeps: 'The recipe file stays, as rejected: the menu stops listing it and canon create refuses it.',
      next: {
        menu: 'It stops appearing in the Recipes of canon create from the next project on.',
        test: 'Run pnpm test.',
      },
    },

    retireRule: {
      pick: 'Which rule block do you want to retire?',
      title: (block: string): string => `Retire ${block}`,
      next: [
        'The block file is kept: once it is not under "blocks" it no longer reaches AGENTS.md.',
        'Existing projects lose it only if they run canon update.',
      ],
    },

    recommended: {
      pickCategory: 'In which category do you change the recommended one?',
      pickOption: 'Which one should be the recommended?',
      alreadyTitle: 'Already the recommended one',
      already: (label: string, category: string): string => `${label} is already the recommended one of "${category}".`,
      title: 'Change the recommended one',
      next: [
        'Leave the why of the change in "watch" or "reason" of one of the two.',
        'If it is only the best on certain frameworks, use a list: "recommended": ["framework:angular"].',
        'Run pnpm test: it fails if two are recommended in the same context.',
      ],
    },

    guide: {
      missing: (path: string): string => `(${path} is missing. The instructions for this module go there: create it.)`,
      print: { label: 'Finish and print the instructions', hint: 'to keep them in view while you edit' },
    },

    version: {
      pick: 'Which package?',
      hint: (resolved: string, channel: string, holdUntil: string | undefined): string =>
        `${resolved} · channel ${channel}${holdUntil === undefined ? '' : ` · hold until ${holdUntil}`}`,
      title: (name: string): string => `Change the version of ${name}`,
      forThisPackage: 'For this package',
      hold: (name: string): string => `canon hold ${name} --until <version> --reason "<why>"`,
      refresh: 'canon refresh',
      refreshNote: '# proposes the latest of its channel and you approve the diff',
    },

    modifyRule: {
      pick: 'Which rule block do you want to change?',
      title: (block: string): string => `Change ${block}`,
      file: 'File',
      promptTitle: 'Prompt for Claude Code',
      prompt: (agentsModule: string, block: string): string =>
        `"In canon, change the rule in modules/${agentsModule}/blocks/${block}: <what you learned>. Work in checkpoints."`,
    },

    modifyTemplate: {
      pickModule: 'Which module?',
      title: (id: string): string => `Change a template of ${id}`,
      templatesOf: 'Templates of this module',
      biomeTitle: 'Change a Biome rule',
    },

    entry: {
      question: 'What do you want to do with the catalog?',
      verbQuestion: (verb: string): string => `What do you want to ${verb}?`,
      actions: {
        add: { label: 'Add', hint: 'library, category, file, tool, matrix case, recipe, skill or rule' },
        retire: { label: 'Remove', hint: 'with impact analysis; it is retired, not deleted' },
        modify: { label: 'Modify', hint: 'a manifest, the frameworks it opens to, recommended, status, instructions' },
      },
      targets: {
        library: { label: 'A library', hint: 'an option inside a category' },
        category: { label: 'A category', hint: 'a new row on the board' },
        skill: { label: 'A skill' },
        rule: { label: 'An agent rule' },
        recommended: { label: 'Which one is recommended', hint: 'edits two module.json' },
        manifest: { label: "A module's manifest", hint: 'provides, requires, conflicts, watch, auto…' },
        categoryModify: { label: 'A category', hint: 'title, position, when it is offered, activated' },
        file: { label: 'A file of a module', hint: 'its entry in files and a PENDING skeleton' },
        tool: { label: 'A pinned tool', hint: 'a Docker image or another version chosen by hand, under tools' },
        matrixCase: { label: 'A matrix case', hint: 'a pair or a fixed combination for canon matrix' },
        recipe: { label: 'A recipe', hint: 'a starting point for canon create, tested by canon matrix' },
        recipeModify: { label: 'A recipe', hint: 'name, modules, rigor, how canon matrix tests it' },
        recipeRetire: { label: 'A recipe', hint: 'the menu stops listing it and create refuses it' },
        open: { label: 'Open a module to another capability', hint: 'e.g. it now also works with framework:react' },
        version: { label: 'A package version', hint: 'instructions' },
        biome: { label: 'A Biome rule', hint: 'instructions' },
        template: { label: 'A template', hint: 'instructions' },
        ruleInstructions: { label: 'An agent rule', hint: 'instructions' },
      },
      updated: 'Catalog updated:',
      updatedHint: 'Run pnpm test, and see the result with canon create <name>.',
      previewSaved: 'Preview saved:',
      noChanges: 'No changes.',
    },
  },
} as const;
