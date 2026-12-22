import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type EngineLayout = { root: string; sources: string; exampleCatalog: string; installed: boolean };

// The npm package runs from `dist`, where three levels up is the project that installed it, not canon's.
export function engineLayout(here: string): EngineLayout {
  const pkg = resolve(here, '..');
  const sources = resolve(pkg, 'src');
  if (basename(here) === 'dist')
    return { root: pkg, sources, exampleCatalog: resolve(pkg, 'catalog'), installed: true };
  const root = resolve(pkg, '..', '..');
  return { root, sources, exampleCatalog: resolve(root, 'examples', 'catalog'), installed: false };
}

const LAYOUT = engineLayout(dirname(fileURLToPath(import.meta.url)));

// Where the engine lives. Its catalog is usually here too, but `--catalog` or CANON_CATALOG can point elsewhere.
export const CANON_ROOT = LAYOUT.root;
export const ENGINE_SOURCES = LAYOUT.sources;
export const EXAMPLE_CATALOG = LAYOUT.exampleCatalog;
export const ENGINE_INSTALLED = LAYOUT.installed;

export const ENCODING = 'utf8';

// Read from the package, so the version canon reports is the one it was released as.
export const CANON_VERSION = (
  JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), ENCODING)) as {
    version: string;
  }
).version;

export const INDENT = '  ';

export const BLOCK_MARKER = {
  open: (id: string): string => `<!-- canon:block:${id} -->`,
  close: (id: string): string => `<!-- /canon:block:${id} -->`,
} as const;

export const COMMAND = {
  init: 'init',
  create: 'create',
  update: 'update',
  why: 'why',
  status: 'status',
  doctor: 'doctor',
  outdated: 'outdated',
  catalog: 'catalog',
  refresh: 'refresh',
  hold: 'hold',
  matrix: 'matrix',
  help: 'help',
} as const;

export const FLAG_PREFIX = '--';

// What a version looks like once it is about to be written into a workflow, a package.json or a command.
export const CHANNELS = ['lts-active', 'lts-maintenance', 'latest-stable', 'latest-minor', 'pinned'] as const;
export const TEMPLATE_VALUE_NAME = /^[a-zA-Z][a-zA-Z0-9_]*$/;

// The name is a folder, a package name and an argument of every scaffolder: lower case, digits and . _ -, never a
// path, a space or a shell character.
export const PROJECT_NAME = /^[a-z0-9][a-z0-9._-]*$/;
export const PROJECT_NAME_MAX = 100;

export const FLAG = {
  dryRun: '--dry-run',
  recipe: '--recipe',
  modules: '--modules',
  rigor: '--rigor',
  help: '--help',
  helpShort: '-h',
  history: '--history',
  write: '--write',
  until: '--until',
  reason: '--reason',
  release: '--release',
  usage: '--usage',
  days: '--days',
  only: '--only',
  jobs: '--jobs',
  keep: '--keep',
  topology: '--topology',
  verify: '--verify',
  majors: '--majors',
  ids: '--ids',
  live: '--live',
  changed: '--changed',
  catalog: '--catalog',
} as const;

// Where the catalog is when `--catalog` is not given; a relative path is read from the current folder.
export const CATALOG_ENV = 'CANON_CATALOG';

export type CommandName = (typeof COMMAND)[keyof typeof COMMAND];

// What each command reads: any other flag is a typo, and silently ignoring it can run something else.
export const COMMAND_FLAGS: Record<CommandName, readonly string[]> = {
  [COMMAND.init]: [],
  [COMMAND.create]: [FLAG.dryRun, FLAG.recipe, FLAG.modules, FLAG.rigor, FLAG.topology],
  [COMMAND.update]: [FLAG.dryRun],
  [COMMAND.why]: [FLAG.history],
  [COMMAND.status]: [],
  [COMMAND.doctor]: [FLAG.usage, FLAG.days],
  [COMMAND.outdated]: [],
  [COMMAND.catalog]: [],
  [COMMAND.refresh]: [FLAG.write, FLAG.verify, FLAG.majors, FLAG.dryRun, FLAG.jobs, FLAG.only],
  [COMMAND.hold]: [FLAG.until, FLAG.reason, FLAG.release],
  [COMMAND.matrix]: [FLAG.only, FLAG.ids, FLAG.jobs, FLAG.keep, FLAG.live, FLAG.changed],
  [COMMAND.help]: [],
};

// Flags whose next argument is their value, which may itself start with a dash.
export const VALUE_FLAGS: readonly string[] = [
  FLAG.recipe,
  FLAG.modules,
  FLAG.rigor,
  FLAG.topology,
  FLAG.days,
  FLAG.only,
  FLAG.ids,
  FLAG.jobs,
  FLAG.until,
  FLAG.reason,
];

// What a package entry says before anyone has resolved it: `refresh` treats it as "not yet", whatever its channel.
export const UNRESOLVED_VERSION = '0.0.0';

export const DEFAULT_RECIPE = 'default';
export const CORE_MODULE = 'core-quality';
export const CUSTOM_RECIPE = 'custom';

export const RIGOR = { experiment: 'experiment', production: 'production' } as const;
export type Rigor = (typeof RIGOR)[keyof typeof RIGOR];
export const DEFAULT_RIGOR = RIGOR.experiment;

export const CAPABILITY = {
  typescript: 'lang:typescript',
  // Derived, not provided: it is present when the selected modules include one that declares a scaffold.
  scaffold: 'scaffold',
  rigorProduction: 'rigor:production',
  ui: 'ui',
  api: 'api',
  // Present only in a monorepo: a module can ask for it the same way it asks for any other capability.
  monorepo: 'topology:monorepo',
} as const;

export const LOCALE = { esMX: 'es-MX', enUS: 'en-US' } as const;
// A catalog sets its own in `categories.json` `defaults.locale`; this is only for one that does not.
export const FALLBACK_LOCALE = LOCALE.enUS;

export const TOPOLOGY = { singleApp: 'single-app', monorepo: 'monorepo', library: 'library' } as const;
export const APP_CAPABILITY_SEPARATOR = ':';

// A `foundation` module with `app` owns `apps/<app>` in a monorepo: its scaffold runs there, and a
// shared module (no `app`) lands in every app whose capabilities meet its `requires` (docs/catalog-flow.md,
// "The monorepo topology").
export const APP = { web: 'web', api: 'api', docs: 'docs' } as const;
export type App = (typeof APP)[keyof typeof APP];

// `at: "root"` on a file or command sends it to the project root instead of into the app.
export const AT_ROOT = 'root';

export const MODE = { managed: 'managed', merged: 'merged', seeded: 'seeded', linked: 'linked' } as const;
export type FileMode = (typeof MODE)[keyof typeof MODE];

// The order commands run in, whatever the order of the recipe: a command says when it runs, not who came before it.
export const STAGE = { setup: 'setup', generate: 'generate', derive: 'derive', finish: 'finish' } as const;
export type Stage = (typeof STAGE)[keyof typeof STAGE];
export const STAGE_ORDER: Stage[] = [STAGE.setup, STAGE.generate, STAGE.derive, STAGE.finish];

export const ASSEMBLE = { markdown: 'markdown', json: 'json', lines: 'lines', slots: 'slots' } as const;
export type Assemble = (typeof ASSEMBLE)[keyof typeof ASSEMBLE];

// A module's lifecycle (2026-09-22): trial (being tried, never recommended), approved (wanted
// in projects, proven by a real create), rejected (tried or evaluated and discarded). Every
// transition is appended to the module's `history`, never overwritten.
export const STATUS = { trial: 'trial', approved: 'approved', rejected: 'rejected' } as const;

export const MODULE_KIND = { core: 'core', foundation: 'foundation', addon: 'addon', machine: 'machine' } as const;
// Later kinds override earlier ones when modules contribute to the same file.
export const KIND_ORDER: readonly string[] = [
  MODULE_KIND.core,
  MODULE_KIND.foundation,
  MODULE_KIND.addon,
  MODULE_KIND.machine,
];

// Where a machine tool is activated: per project (canon writes its entry into the project) or once per user.
export const MACHINE_SCOPE = { project: 'project', user: 'user' } as const;
export const MACHINE_SCOPES: readonly string[] = Object.values(MACHINE_SCOPE);
// What a person can answer when a machine tool is missing or outdated.
export const DECISION = { install: 'install', continue: 'continue', deselect: 'deselect' } as const;
export type Decision = (typeof DECISION)[keyof typeof DECISION];
export const CHECK_TIMEOUT_MS = 10_000;

// A program that is told to stop gets this long to do it before the rest of its group is killed outright.
export const KILL_GRACE_MS = 2_000;
export const REAP_POLL_MS = 50;

// pnpm 12 refuses to install a release younger than its minimumReleaseAge (a day by default).
export const MIN_RELEASE_AGE_MS = 24 * 60 * 60 * 1000;

export const UNATTENDED_ENV = { CI: 'true' } as const;

// What a child process may see of the environment: enough to run a tool, and nothing a person exported for
// something else (a token, a database URL). Compared without case, as Windows does; a prefix that could hold a
// token (GIT_, HOMEBREW_, DOCKER_) is spelled out name by name instead.
export const CHILD_ENV = {
  names: [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LANGUAGE',
    'TZ',
    'TERM',
    'COLORTERM',
    'NO_COLOR',
    'FORCE_COLOR',
    'CI',
    'SSH_AUTH_SOCK',
    'GPG_TTY',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_OPTIONS',
    'NODE_EXTRA_CA_CERTS',
    'NODE_USE_SYSTEM_CA',
    'NVM_DIR',
    'NVM_BIN',
    'PNPM_HOME',
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
    'GIT_EDITOR',
    'GIT_SSH_COMMAND',
    'GIT_CONFIG_GLOBAL',
    'HOMEBREW_PREFIX',
    'HOMEBREW_CELLAR',
    'HOMEBREW_REPOSITORY',
    'HOMEBREW_NO_AUTO_UPDATE',
    'HOMEBREW_NO_ANALYTICS',
    'DOCKER_HOST',
    'DOCKER_CONFIG',
    'DOCKER_CONTEXT',
    'DOCKER_CERT_PATH',
    'DOCKER_TLS_VERIFY',
    'PLAYWRIGHT_BROWSERS_PATH',
    'DO_NOT_TRACK',
    'NG_CLI_ANALYTICS',
    'SYSTEMROOT',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMFILES',
  ],
  prefixes: ['LC_', 'XDG_', 'NPM_CONFIG_', 'COREPACK_'],
  // A telemetry opt-out must survive, or a tool canon runs would start reporting.
  optOut: /_TELEMETRY_DISABLED$|_DISABLE_TELEMETRY$/,
  // Other names a setup needs, separated by commas; it is passed on, so a nested canon honors it too.
  passThrough: 'CANON_PASS_ENV',
} as const;
export const VERSION_IN_OUTPUT = /\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?/;

export const REVIEW_EVERY_DEFAULT = '6 months';
export const VERSION_PLACEHOLDER = '0.0.0';
// The packages `core-quality` is summarized by in the menu; a catalog that installs fewer is shown with fewer.
export const SHARED_TOOLS: readonly (readonly [string, string])[] = [
  ['Biome', '@biomejs/biome'],
  ['Lefthook', 'lefthook'],
  ['commitlint', '@commitlint/cli'],
];
export const SUMMARY_SEPARATOR = ' · ';
// The guards the menu names. Gitleaks is a binary with no version in the manifest, so it is shown by name; every other
// one is shown only when the catalog has a version for it, so a catalog with fewer guards is not shown with `?`.
export const GUARD_NAMELESS = 'Gitleaks';
export const GUARD_PACKAGE = { label: 'Knip', name: 'knip' } as const;
export const PRODUCTION_GUARDS: readonly (readonly [string, string])[] = [
  ['OSV-Scanner', 'google/osv-scanner-action'],
  ['Semgrep', 'semgrep'],
  ['actionlint', 'rhysd/actionlint'],
  ['zizmor', 'zizmor'],
];
export const PACKAGE_CHANNEL = 'latest-stable';
export const PACKAGE_SOURCE = 'npm';

export const MATRIX_LIST = { bases: 'bases', extra: 'extra', pairs: 'pairs' } as const;
export type MatrixList = (typeof MATRIX_LIST)[keyof typeof MATRIX_LIST];

export const VERSION_SECTION = { packages: 'packages', tools: 'tools' } as const;
export type VersionSection = (typeof VERSION_SECTION)[keyof typeof VERSION_SECTION];

// What templates ask for as `{{name}}`: camelCase, so it can never collide with a project value like `project-name`.
export const TEMPLATE_VALUE_PATTERN = /^[a-z][A-Za-z0-9]*$/;
// Where a pinned Docker image's supported versions are listed; the catalog's images all name it.
export const TOOL_SOURCE_PREFIX = 'endoflife.date/';

export const CHANNEL = {
  ltsActive: 'lts-active',
  ltsMaintenance: 'lts-maintenance',
  latestStable: 'latest-stable',
  latestMinor: 'latest-minor',
  pinned: 'pinned',
} as const;

// How a `versions.json` entry names where `canon refresh` resolves it.
export const SOURCE = {
  npm: 'npm',
  npmPrefix: 'npm:',
  githubPrefix: 'github:',
  pypiPrefix: 'pypi:',
  endoflifePrefix: 'endoflife.date/',
} as const;

export const SOURCE_URL = {
  npm: 'https://registry.npmjs.org',
  github: 'https://api.github.com',
  pypi: 'https://pypi.org/pypi',
  endoflife: 'https://endoflife.date/api',
} as const;

export const HTTP = {
  userAgent: 'canon',
  // The abbreviated document lists every version without their full manifests; only latest-minor needs it.
  npmAbbreviated: 'application/vnd.npm.install-v1+json',
  githubJson: 'application/vnd.github+json',
} as const;

// Hundreds of packages are checked per refresh; unbounded parallel requests make the network drop some at random.
export const FETCH_POLICY = {
  concurrency: 8,
  retries: 2,
  backoffMs: 500,
  retryStatus: 429,
  serverErrorFrom: 500,
  // A registry that never answers must not hang a refresh: the request is abandoned, then retried like a dropped one.
  timeoutMs: 30_000,
} as const;

// Optional: raises GitHub's anonymous limit of 60 requests an hour.
export const GITHUB_TOKEN_ENV = 'GITHUB_TOKEN';

// A pin canon can resolve itself (a tag's commit); any other shape, such as an image digest, is updated by hand.
export const COMMIT_PIN = /^[0-9a-f]{40}$/;

export const AREA = { web: 'web', api: 'api', agents: 'agents', ops: 'ops', project: 'project' } as const;
export type Area = (typeof AREA)[keyof typeof AREA];

export const ANSWER = {
  projectName: 'projectName',
  locale: 'locale',
  rigor: 'rigor',
  indentStyle: 'indentStyle',
  indentSize: 'indentSize',
  year: 'year',
  today: 'today',
  licenseHolder: 'licenseHolder',
} as const;

export const DEFAULT_INDENT_STYLE = 'space';
export const DEFAULT_INDENT_SIZE = 2;
export const DATE_LENGTH = 10;

export const KIND = {
  default: 'default',
  webapp: 'webapp',
  api: 'api',
  fullstack: 'fullstack',
  recipe: 'recipe',
} as const;

export const CHOICE = {
  yes: 'yes',
  no: 'no',
  create: 'create',
  adjust: 'adjust',
  cancel: 'cancel',
  back: 'back',
  quit: 'quit',
  continue: 'continue',
} as const;

export const SENTINEL = { back: '__back__', quit: '__quit__', none: '__none__' } as const;

export const KEY = {
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  escape: 'escape',
  return: 'return',
  space: 'space',
  backspace: 'backspace',
  c: 'c',
  a: 'a',
  q: 'q',
  h: 'h',
  j: 'j',
  k: 'k',
  l: 'l',
} as const;

export const ESC = '\u001B';
export const TERMINAL = {
  cursorHide: `${ESC}[?25l`,
  cursorShow: `${ESC}[?25h`,
  lineClear: `${ESC}[2K`,
  screenEnter: `${ESC}[?1049h`,
  screenLeave: `${ESC}[?1049l`,
  home: `${ESC}[H`,
  clearBelow: `${ESC}[J`,
  moveUp: (lines: number): string => `${ESC}[${lines}A`,
} as const;

export const SYMBOL = {
  pointer: '❯',
  prompt: '›',
  caret: '▏',
  check: '✓',
  cross: '✗',
  bullet: '·',
  up: '↑',
  down: '↓',
  arrowLeft: '‹',
  arrowRight: '›',
  markOn: '◉',
  markOff: '◯',
  warning: '⚠',
  star: '★',
  plus: '＋',
  alert: '!',
  ellipsis: '…',
  diffAdd: '+',
  diffRemove: '-',
} as const;

export const I18N_VARIANTS: Record<string, string> = {
  'framework:angular': 'Transloco',
  'framework:react': 'react-i18next',
  'framework:svelte': 'Paraglide (to verify)',
  'framework:astro': 'Astro native i18n (to verify)',
  'server:nestjs': 'nestjs-i18n (to verify)',
};

export const FILE = {
  state: '.canon.json',
  versions: 'versions.json',
  categories: 'categories.json',
  module: 'module.json',
  guide: 'guide.md',
  agents: 'AGENTS.md',
  mcp: '.mcp.json',
  matrix: 'matrix.json',
  matrixResults: 'matrix-results.json',
  liveResults: 'live-results.json',
} as const;

// What the scaffolder installs is checked against the version of its CLI: every @angular/* package shares it.
export const ANGULAR_SCOPE = '@angular/';
export const ANGULAR_ANCHOR = '@angular/cli';
export const ANGULAR_CORE = '@angular/core';
export const CANDIDATE_MAJORS = 2;
export const CANDIDATE_LIMIT = 8;

export const MATRIX_KIND = {
  base: 'base',
  with: 'with',
  without: 'without',
  framework: 'framework',
  extra: 'extra',
  pair: 'pair',
} as const;
export type MatrixKind = (typeof MATRIX_KIND)[keyof typeof MATRIX_KIND];

export const MATRIX_DIR = 'sandbox/matrix';
export const MATRIX_DEFAULT_JOBS = 3;

// What a matrix case's fingerprint is made of. Only agents read these generated files: no lint, build or proof does
// (Biome leaves Markdown alone, and a docs site lives in apps/docs), so editing them cannot change a case's result.
export const AGENT_ONLY_OUTPUT = /^(AGENTS\.md|CLAUDE\.md|(\.claude|docs)\/.+\.(md|txt))$/;
// Manifest keys that describe a module to people and never reach a generated project.
export const DESCRIPTIVE_KEYS = [
  'label',
  'bestFor',
  'reason',
  'history',
  'watch',
  'reviewedAt',
  'reviewEvery',
  'reconsiderWhen',
  'order',
] as const;
// The engine code a case is built with: what `create --modules` runs, followed declaration by declaration from here.
// canon.ts and args.ts are left out on purpose: they decide which command runs and with which flags, not what a project
// contains, and adding a command changes both.
export const ENGINE_DIR = 'packages/cli/src';
export const ENGINE_ENTRIES: Record<string, readonly string[]> = {
  'commands.ts': ['assertProjectName', 'selectionFromModules', 'selectionFromRecipe', 'createFromSelection'],
  'machine-flow.ts': ['prepareMachine'],
};
// What an earlier commit needs so a fingerprint can be computed as it would have been there.
export const FINGERPRINT_INPUTS = ['modules', FILE.versions, ENGINE_DIR] as const;
export const REVISION_DIR_PREFIX = 'canon-revision-';
// The catalog and the engine as a tar archive are a few megabytes; this leaves room for them to grow.
export const REVISION_MAX_BYTES = 256 * 1024 * 1024;

// `canon refresh --verify` checks a proposal on a copy of the catalog under here, never on the real one.
export const REFRESH_VERIFY_DIR = 'sandbox/refresh-verify';
// Only the catalog: the cases are created by the engine that is running, pointed at the copy.
// What makes a folder a catalog: `canon init` copies this and nothing a run left behind.
export const INIT_COPY = ['modules', 'recipes', 'categories.json', 'versions.json', 'matrix.json'] as const;
export const VERIFY_COPY = ['modules', 'recipes', 'categories.json', 'matrix.json'] as const;
export const VERIFY_SKIP = ['node_modules', 'sandbox', '.git'] as const;
export const REASON_LIMIT = 200;
export const MATRIX_STEP = { create: 'create', verify: 'verify', proof: 'proof', live: 'live' } as const;

// An environment variable a live proof asks for: upper case, so it cannot be mistaken for a command or a path.
export const LIVE_ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
export const MATRIX_CASE_TIMEOUT_MS = 1_200_000;

export const MS_PER_DAY = 86_400_000;

// `create` says so when versions.json was last checked longer ago than this: the catalog's whole promise is recent versions.
export const STALE_VERSIONS_DAYS = 14;

// A scaffolder that fails under load (a prompt no one can answer, a template download) usually passes when run again.
export const SCAFFOLD_ATTEMPTS = 2;
export const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
export const DEFAULT_USAGE_DAYS = 30;

// The MCP protocol as canon speaks it to measure a server, and how Claude Code stores what a session did.
export const MCP = {
  jsonrpc: '2.0',
  protocolVersion: '2024-11-05',
  client: { name: 'canon', version: CANON_VERSION },
  initialize: 'initialize',
  initialized: 'notifications/initialized',
  list: 'tools/list',
  initializeId: 1,
  listId: 2,
  probeTimeoutMs: 20_000,
  bytesPerKilobyte: 1024,
  transcriptsDir: '.claude/projects',
  transcriptExtension: '.jsonl',
  toolUse: 'tool_use',
  toolUseMarker: '"tool_use"',
  toolPrefix: 'mcp__',
} as const;

export const VERSIONS_GUIDE = 'docs/guides/versions.md';
export const PREVIEW_DIR = 'catalog-preview';
export const PENDING_MARKER = 'PENDING';

// A capability is lowercase words joined by `-`, optionally narrowed with `:` (`orm:drizzle`, `web:framework:angular`).
export const CAPABILITY_SEPARATOR = ':';

export const CAPABILITY_PATTERN = /^[a-z0-9][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$/;

export const ENTRY_LIST = { files: 'files', commands: 'commands' } as const;
export type EntryList = (typeof ENTRY_LIST)[keyof typeof ENTRY_LIST];

// Categories and options are numbered in steps of 10 so one can be inserted between two without renumbering.
export const ORDER_STEP = 10;

export const CATEGORY_FIELD_AFTER: Record<string, string> = { requires: 'preselected', requiresAny: 'requires' };

// Where a field a module did not have goes when canon catalog adds it, matching how the manifests are written by hand.
export const MODULE_FIELD_AFTER: Record<string, string> = {
  auto: 'status',
  order: 'bestFor',
  requiresAny: 'requires',
  exclusive: 'packages',
};

export const DIR = {
  modules: 'modules',
  recipes: 'recipes',
  files: 'files',
  blocks: 'blocks',
} as const;

export const JSON_EXTENSION = '.json';
export const PACKAGE_JSON = 'package.json';

export const CANON_DIR = '.canon';
export const BASE_DIR = `${CANON_DIR}/base`;
export const BACKUP_SUFFIX = '.canon-bak';
// A file several modules contribute to records them all as one owner, joined by this.
export const OWNER_SEPARATOR = ' + ';

export const HASH_ALGORITHM = 'sha256';
export const HASH_LENGTH = 16;

export const FALLBACK_NODE_VERSION = '24';

export const ERROR_CODE = {
  ARG_INVALID: 'ARG_INVALID',
  ARG_MISSING: 'ARG_MISSING',
  COMPAT_UNSATISFIED: 'COMPAT_UNSATISFIED',
  MATRIX_INVALID: 'MATRIX_INVALID',
  BLOCK_INVALID_JSON: 'BLOCK_INVALID_JSON',
  CATALOG_FILE_MISSING: 'CATALOG_FILE_MISSING',
  CATALOG_INVALID: 'CATALOG_INVALID',
  CATALOG_MISSING: 'CATALOG_MISSING',
  CATEGORIES_MISSING: 'CATEGORIES_MISSING',
  CATEGORY_DUPLICATE: 'CATEGORY_DUPLICATE',
  CATEGORY_INVALID: 'CATEGORY_INVALID',
  CATEGORY_UNKNOWN: 'CATEGORY_UNKNOWN',
  COMMAND_FAILED: 'COMMAND_FAILED',
  DESTINATION_NOT_EMPTY: 'DESTINATION_NOT_EMPTY',
  ENTRY_AMBIGUOUS: 'ENTRY_AMBIGUOUS',
  ENTRY_UNKNOWN: 'ENTRY_UNKNOWN',
  FILE_AMBIGUOUS: 'FILE_AMBIGUOUS',
  FILE_DOUBLE_OWNER: 'FILE_DOUBLE_OWNER',
  FILE_DUPLICATE: 'FILE_DUPLICATE',
  FILE_EXISTS: 'FILE_EXISTS',
  FILE_INVALID_JSON: 'FILE_INVALID_JSON',
  FILE_UNKNOWN: 'FILE_UNKNOWN',
  HOLD_UNKNOWN: 'HOLD_UNKNOWN',
  INPUT_CLOSED: 'INPUT_CLOSED',
  MODULE_CONFLICT: 'MODULE_CONFLICT',
  MATRIX_DUPLICATE: 'MATRIX_DUPLICATE',
  MATRIX_UNKNOWN: 'MATRIX_UNKNOWN',
  MODULE_DUPLICATE: 'MODULE_DUPLICATE',
  MODULE_INVALID: 'MODULE_INVALID',
  MODULE_UNKNOWN: 'MODULE_UNKNOWN',
  MODULE_UNSATISFIED: 'MODULE_UNSATISFIED',
  NOT_A_CANON_PROJECT: 'NOT_A_CANON_PROJECT',
  PATH_EMPTY: 'PATH_EMPTY',
  PATH_ESCAPE: 'PATH_ESCAPE',
  RECIPE_UNKNOWN: 'RECIPE_UNKNOWN',
  RECIPE_RETIRED: 'RECIPE_RETIRED',
  APP_DOUBLE: 'APP_DOUBLE',
  APP_INVALID: 'APP_INVALID',
  SAMEAS_INVALID: 'SAMEAS_INVALID',
  SCAFFOLD_DOUBLE: 'SCAFFOLD_DOUBLE',
  SCAFFOLD_EMPTY: 'SCAFFOLD_EMPTY',
  SLOT_INVALID: 'SLOT_INVALID',
  SLOT_NO_TEMPLATE: 'SLOT_NO_TEMPLATE',
  SLOT_UNKNOWN: 'SLOT_UNKNOWN',
  SOURCE_FAILED: 'SOURCE_FAILED',
  STATE_CORRUPT: 'STATE_CORRUPT',
  TEMPLATE_MISSING: 'TEMPLATE_MISSING',
  TEMPLATE_MISSING_VALUE: 'TEMPLATE_MISSING_VALUE',
  UNEXPECTED: 'ERROR',
  VERSIONS_MISSING: 'VERSIONS_MISSING',
  VERSIONS_INVALID: 'VERSIONS_INVALID',
  RECIPE_INVALID: 'RECIPE_INVALID',
} as const;

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

// `canon outdated`: what it reads in a project and how far apart two versions are.
export const WORKSPACE_FOLDERS = ['apps', 'packages'] as const;
export const NODE_VERSION_FILE = '.nvmrc';
export const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies'] as const;
export const VERSION_GAP = { major: 'major', minor: 'minor', patch: 'patch', prerelease: 'prerelease' } as const;
export type VersionGap = (typeof VERSION_GAP)[keyof typeof VERSION_GAP];
export const PACKAGE_MANAGER_SEPARATOR = '@';
// A leading operator that still names one exact version (`^1.2.3`, `~1.2.3`, `>=1.2.3`).
export const RANGE_PREFIX = /^(?:[\^~]|>=|=)/;
