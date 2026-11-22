// Just enough semver for canon's own decisions, without a dependency: parse, compare and
// tell a stable release from a prerelease. Partial versions ("7.1", "24") fill with zeros.

export type Version = { major: number; minor: number; patch: number; prerelease: string };

const VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parse(text: string): Version | undefined {
  const match = VERSION.exec(text.trim());
  if (match === null) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2] ?? 0),
    patch: Number(match[3] ?? 0),
    prerelease: match[4] ?? '',
  };
}

export const isStable = (text: string): boolean => parse(text)?.prerelease === '';

// A prerelease sorts before its release, as semver says; unparseable text sorts first.
export function compare(a: string, b: string): number {
  const left = parse(a);
  const right = parse(b);
  if (left === undefined || right === undefined) return left === right ? 0 : left === undefined ? -1 : 1;

  for (const field of ['major', 'minor', 'patch'] as const) {
    if (left[field] !== right[field]) return left[field] - right[field];
  }
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === '') return 1;
  if (right.prerelease === '') return -1;
  return left.prerelease < right.prerelease ? -1 : 1;
}

export function highest(versions: string[]): string | undefined {
  return [...versions].sort(compare).at(-1);
}

// Ranges as npm writes peer dependencies: `^`, `~`, comparators, x-ranges, space-separated
// sets (all must hold) and `||` between sets (any may hold). Hyphen ranges are not needed yet.
type Operator = '>=' | '>' | '<=' | '<' | '=';
type Comparator = { operator: Operator; version: Version };

const PARTIAL = /^(>=|<=|>|<|=|\^|~)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/;
const WILDCARD = /^[xX*]$/;

const at = (major: number, minor = 0, patch = 0, prerelease = ''): Version => ({ major, minor, patch, prerelease });

function comparators(token: string): Comparator[] | undefined {
  if (token === '' || WILDCARD.test(token)) return [];
  const match = PARTIAL.exec(token);
  if (match === null) return undefined;

  const [, operator = '', ...rest] = match;
  const numbers: number[] = [];
  for (const part of rest.slice(0, 3)) {
    if (part === undefined || WILDCARD.test(part)) break;
    numbers.push(Number(part));
  }
  if (numbers.length === 0) return operator === '<' || operator === '>' ? [{ operator: '<', version: at(0) }] : [];

  const [major = 0, minor = 0, patch = 0] = numbers;
  const low = at(major, minor, patch, numbers.length === 3 ? (rest[3] ?? '') : '');
  // The first version past what a partial version covers: "6.0" covers 6.0.x, so 6.1.0.
  const past = numbers.length === 1 ? at(major + 1) : numbers.length === 2 ? at(major, minor + 1) : undefined;

  switch (operator) {
    case '^': {
      const upper =
        major > 0 || numbers.length === 1
          ? at(major + 1)
          : minor > 0 || numbers.length === 2
            ? at(0, minor + 1)
            : at(0, 0, patch + 1);
      return [
        { operator: '>=', version: low },
        { operator: '<', version: upper },
      ];
    }
    case '~':
      return [
        { operator: '>=', version: low },
        { operator: '<', version: numbers.length === 1 ? at(major + 1) : at(major, minor + 1) },
      ];
    case '>':
      return past === undefined ? [{ operator: '>', version: low }] : [{ operator: '>=', version: past }];
    case '<=':
      return past === undefined ? [{ operator: '<=', version: low }] : [{ operator: '<', version: past }];
    case '>=':
    case '<':
      return [{ operator, version: low }];
    default:
      return past === undefined
        ? [{ operator: '=', version: low }]
        : [
            { operator: '>=', version: low },
            { operator: '<', version: past },
          ];
  }
}

// One entry per `||` alternative, each a list of comparators that must all hold; undefined when unreadable.
export function parseRange(range: string): Comparator[][] | undefined {
  const sets: Comparator[][] = [];
  for (const alternative of range.split('||')) {
    // "> 6" is written with a space by some packages: glue the operator back to its version.
    const tokens = alternative
      .trim()
      .replace(/([<>=^~]+)\s+/g, '$1')
      .split(/\s+/);
    const set: Comparator[] = [];
    for (const token of tokens) {
      const found = comparators(token);
      if (found === undefined) return undefined;
      set.push(...found);
    }
    sets.push(set);
  }
  return sets;
}

const show = (version: Version): string =>
  `${version.major}.${version.minor}.${version.patch}${version.prerelease === '' ? '' : `-${version.prerelease}`}`;

function holds(version: string, { operator, version: bound }: Comparator): boolean {
  const order = compare(version, show(bound));
  if (operator === '>=') return order >= 0;
  if (operator === '>') return order > 0;
  if (operator === '<=') return order <= 0;
  if (operator === '<') return order < 0;
  return order === 0;
}

// As npm does, a prerelease only matches a set that names a prerelease of the same major.minor.patch.
export function satisfies(version: string, range: string): boolean {
  const target = parse(version);
  const sets = parseRange(range);
  if (target === undefined || sets === undefined) return false;

  return sets.some(
    (set) =>
      set.every((comparator) => holds(version, comparator)) &&
      (target.prerelease === '' ||
        set.some(
          ({ version: bound }) =>
            bound.prerelease !== '' &&
            bound.major === target.major &&
            bound.minor === target.minor &&
            bound.patch === target.patch,
        )),
  );
}

// "6.0.x" or "6.x" when the range is exactly one minor or one major line; the range as written otherwise.
export function describeRange(range: string): string {
  const sets = parseRange(range);
  const [set] = sets ?? [];
  if (sets?.length !== 1 || set?.length !== 2) return range.trim();

  const [low, high] = set;
  if (low?.operator !== '>=' || high?.operator !== '<' || low.version.patch !== 0) return range.trim();
  const { major, minor } = low.version;
  if (compare(show(high.version), show(at(major, minor + 1))) === 0) return `${major}.${minor}.x`;
  if (minor === 0 && compare(show(high.version), show(at(major + 1))) === 0) return `${major}.x`;
  return range.trim();
}
