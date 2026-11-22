import { universalCapabilities, withAutoModules } from './catalog.ts';
import type { Selection } from './commands.ts';
import type { Decision } from './constants.ts';
import { DECISION, INDENT, SYMBOL } from './constants.ts';
import { ui } from './core.ts';
import type { Checker, Runner } from './engine.ts';
import { readState, runCheck, runCommand } from './engine.ts';
import type { MachineLine, MachineReport } from './machine.ts';
import { checkMachineTools, commandFor, describeMachine, machineModules, printMachine } from './machine.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { loadModules, resolveSelection } from './modules.ts';
import { interactive, select } from './prompt.ts';
import { loadVersions, templateValues } from './versions.ts';

// What is on offer for one tool that is missing or outdated; `command` is what "install now" would run.
export type Offer = {
  module: CanonModule;
  line: MachineLine;
  command: string[] | undefined;
  setup: string[] | undefined;
  deselectable: boolean;
};
export type Ask = (offer: Offer) => Promise<Decision>;

export type PrepareOptions = { dryRun: boolean; check?: Checker; run?: Runner; ask?: Ask };

async function askInTerminal({ line, command, setup, deselectable }: Offer): Promise<Decision> {
  const { machine: words } = messages;
  const steps = [command, setup].filter((argv): argv is string[] => argv !== undefined);

  const answer = await select(line.text, [
    ...(command === undefined
      ? []
      : [
          {
            value: 'install',
            label: line.verdict === 'outdated' ? words.upgradeNow : words.installNow,
            hint: steps.map((argv) => argv.join(' ')).join(' && '),
            recommended: true,
          },
        ]),
    { value: DECISION.continue, label: words.continueWithout },
    ...(deselectable ? [{ value: DECISION.deselect, label: words.deselect }] : []),
  ]);
  return answer.value === DECISION.install || answer.value === DECISION.deselect ? answer.value : DECISION.continue;
}

// Runs before `create` writes anything. It installs only when a person answers "install now" in a
// terminal, and never in a dry run; everywhere else it only reports.
export async function prepareMachine(
  canonRoot: string,
  selection: Selection,
  options: PrepareOptions,
): Promise<{ selection: Selection; report: MachineReport }> {
  const rigor = selection.answers.rigor;
  const catalog = loadModules(canonRoot);
  const ids = withAutoModules(selection.modules, catalog, rigor, selection.topology);
  const modules = resolveSelection(ids, catalog, universalCapabilities(rigor, selection.topology), selection.topology);
  const check = options.check ?? runCheck;
  const run = options.run ?? runCommand;
  const ask = options.ask ?? (interactive() ? askInTerminal : undefined);

  const values = selection.answers;
  let report = checkMachineTools(modules, values, check);
  if (ask === undefined || options.dryRun) return { selection, report };

  let chosen = selection.modules;
  for (const module of machineModules(modules)) {
    const line = describeMachine([module], report, process.platform, values)[0];
    if (line === undefined || line.verdict === 'ok') continue;

    const machine = module.machine;
    const command = commandFor(
      line.verdict === 'missing' ? machine?.install?.[process.platform] : machine?.upgrade?.[process.platform],
      values,
    );
    const setup = commandFor(machine?.setup, values);
    const decision = await ask({ module, line, command, setup, deselectable: chosen.includes(module.id) });

    if (decision === DECISION.deselect) {
      chosen = chosen.filter((id) => id !== module.id);
      const { [module.id]: _dropped, ...rest } = report;
      report = rest;
    } else if (decision === DECISION.install && command !== undefined) {
      for (const argv of [command, setup].filter((entry): entry is string[] => entry !== undefined)) {
        ui.say(`${INDENT}${ui.dim(`${SYMBOL.prompt} ${argv.join(' ')}`)}`);
        try {
          run(process.cwd(), argv);
        } catch (error) {
          ui.say(
            `${INDENT}${ui.warn(SYMBOL.warning)} ${messages.commands.commandMayFail(argv.join(' '), String(error))}`,
          );
          break;
        }
      }
      const again = checkMachineTools([module], values, check)[module.id];
      if (again !== undefined) report = { ...report, [module.id]: again };
    }
  }

  return { selection: { ...selection, modules: chosen }, report };
}

// Read-only: it re-runs every check the project recorded, and says what changed since creation.
export function doctor(canonRoot: string, options: { check?: Checker } = {}): number {
  const { doctor: words } = messages;
  const state = readState(process.cwd());

  ui.say();
  if (state === undefined) {
    ui.say(`${INDENT}${messages.status.notCanonFolder}`);
    ui.say();
    return 1;
  }

  const catalog = loadModules(canonRoot);
  const modules = machineModules(state.modules.flatMap((id) => catalog.get(id) ?? []));
  ui.say(`${INDENT}${ui.bold(words.title)}`);
  ui.say();
  if (modules.length === 0) {
    ui.say(`${INDENT}${words.none}`);
    ui.say();
    return 0;
  }

  // The project's own answers win (pnpm's pinned version); what it predates comes from the catalog today.
  const values = { ...templateValues(loadVersions(canonRoot)), ...state.answers };
  const report = checkMachineTools(modules, values, options.check ?? runCheck);
  printMachine(modules, report, values);

  const drifted = modules.filter((module) => {
    const before = state.machine?.[module.id];
    return before !== undefined && before.found !== report[module.id]?.found;
  });
  for (const module of drifted) {
    const before = state.machine?.[module.id];
    ui.say(`${INDENT}${ui.dim(words.drifted(module.label ?? module.id, before?.found === true))}`);
  }
  if (drifted.length > 0) ui.say();

  const healthy = describeMachine(modules, report, process.platform, values).every((line) => line.verdict === 'ok');
  ui.say(
    `${INDENT}${healthy ? ui.ok(`${SYMBOL.check} ${words.healthy}`) : ui.warn(`${SYMBOL.warning} ${words.problems}`)}`,
  );
  ui.say();
  return healthy ? 0 : 1;
}
