import { INDENT, SYMBOL, VERSION_IN_OUTPUT } from './constants.ts';
import { render, ui } from './core.ts';
import type { Checker } from './engine.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { compare, parse } from './semver.ts';

export type MachineStatus = { found: boolean; version?: string; expected?: string };
export type MachineReport = Record<string, MachineStatus>;
export type Verdict = 'ok' | 'outdated' | 'missing';

export const machineModules = (modules: CanonModule[]): CanonModule[] =>
  modules.filter((module) => module.machine !== undefined);

type Values = Record<string, string | number>;

// What an install, upgrade or setup runs, with the versions of versions.json filled in: a tool is fetched at the
// release canon checked, never at whatever `main` or `latest` is today.
export const commandFor = (argv: string[] | undefined, values: Values): string[] | undefined =>
  argv?.map((part) => render(part, values));

export const verdictOf = (status: MachineStatus): Verdict => {
  if (!status.found) return 'missing';
  const outdated =
    status.expected !== undefined &&
    status.version !== undefined &&
    parse(status.expected) !== undefined &&
    parse(status.version) !== undefined &&
    compare(status.version, status.expected) < 0;
  return outdated ? 'outdated' : 'ok';
};

// Read-only: it asks each binary for its version and never installs anything.
export function checkMachineTools(modules: CanonModule[], values: Values, check: Checker): MachineReport {
  const report: MachineReport = {};

  for (const module of machineModules(modules)) {
    const machine = module.machine;
    if (machine === undefined) continue;

    const result = check(machine.check);
    const version = VERSION_IN_OUTPUT.exec(result.output)?.[0];
    const expected = machine.expects === undefined ? undefined : render(machine.expects, values);
    report[module.id] = {
      found: result.ok,
      ...(result.ok && version !== undefined ? { version } : {}),
      ...(expected === undefined ? {} : { expected }),
    };
  }

  return report;
}

export type MachineLine = { verdict: Verdict; text: string; hint?: string };

export function describeMachine(
  modules: CanonModule[],
  report: MachineReport,
  platform: string,
  values: Values = {},
): MachineLine[] {
  const { machine: words } = messages;

  return machineModules(modules).flatMap((module): MachineLine[] => {
    const status = report[module.id];
    if (status === undefined) return [];
    const label = module.label ?? module.machine?.bin ?? module.id;
    const verdict = verdictOf(status);
    const install = commandFor(module.machine?.install?.[platform], values);
    const upgrade = commandFor(module.machine?.upgrade?.[platform], values);
    const installHint = install === undefined ? words.noInstall : words.installWith(install.join(' '));

    if (verdict === 'missing') return [{ verdict, text: words.missing(label), hint: installHint }];
    if (verdict === 'outdated') {
      const hint = upgrade === undefined ? words.noInstall : words.upgradeWith(upgrade.join(' '));
      return [{ verdict, text: words.outdated(label, status.version ?? '', status.expected ?? ''), hint }];
    }
    return [
      {
        verdict,
        text: status.version === undefined ? words.foundNoVersion(label) : words.found(label, status.version),
      },
    ];
  });
}

export function printMachine(modules: CanonModule[], report: MachineReport, values: Values = {}): void {
  const lines = describeMachine(modules, report, process.platform, values);
  if (lines.length === 0) return;

  ui.say(`${INDENT}${ui.accent(messages.machine.title)}`);
  for (const line of lines) {
    if (line.verdict === 'ok') ui.say(`${INDENT}${INDENT}${ui.ok(SYMBOL.check)} ${line.text}`);
    else {
      const hint = ui.dim(`  ${SYMBOL.bullet} ${line.hint ?? ''}`);
      ui.say(`${INDENT}${INDENT}${ui.warn(SYMBOL.warning)} ${line.text}${hint}`);
    }
  }
  ui.say();
}
