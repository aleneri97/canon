import { satisfies } from './catalog.ts';
import type { MachineReport } from './machine.ts';
import { commandFor, machineModules, verdictOf } from './machine.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';

const CELL_BREAK = '<br>';

// A table cell cannot hold a pipe or a line break without breaking the row.
const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

const row = (cells: readonly string[]): string => `| ${cells.map(cell).join(' | ')} |`;

function stateOf(module: CanonModule, report: MachineReport): string {
  const { canonDoc: words } = messages;
  const status = report[module.id];
  if (status === undefined) return words.notChecked;

  const verdict = verdictOf(status);
  if (verdict === 'missing') return words.missing;
  if (verdict === 'outdated') return words.outdated(status.version ?? '', status.expected ?? '');
  return status.version === undefined ? words.found : words.foundVersion(status.version);
}

function installOf(module: CanonModule, values: Record<string, string | number>): string {
  const install = Object.entries(module.machine?.install ?? {});
  if (install.length === 0) return messages.canonDoc.noInstall;
  return install.map(([platform, argv]) => `${platform}: \`${commandFor(argv, values)?.join(' ')}\``).join(CELL_BREAK);
}

// An automatic module can be in the selection and yet place nothing (Vitest and Zod with a framework that
// brings its own): listing it would say canon put something in the project that it did not.
function contributes(module: CanonModule, capabilities: Set<string>): boolean {
  if (module.files.length === 0) return true;
  return module.files.some((file) =>
    file.blocks === undefined
      ? satisfies(file, capabilities)
      : satisfies(file, capabilities) && file.blocks.some((block) => satisfies(block, capabilities)),
  );
}

// Tables the engine computes from module data, so the block text stays plain Markdown with no logic.
export function canonDocValues(
  modules: CanonModule[],
  report: MachineReport,
  capabilities: Set<string> = new Set(),
  values: Record<string, string | number> = {},
): Record<string, string> {
  const { canonDoc: words } = messages;
  const tools = machineModules(modules);
  const rest = modules.filter((module) => module.machine === undefined && contributes(module, capabilities));

  const moduleTable = [
    row(words.moduleHeader),
    row(['---', '---']),
    ...rest.map((module) => row([`\`${module.id}\``, module.reason])),
  ];
  const toolTable = [
    row(words.toolHeader),
    row(['---', '---', '---', '---']),
    ...tools.map((module) =>
      row([module.label ?? module.id, module.reason, stateOf(module, report), installOf(module, values)]),
    ),
  ];

  return {
    canonModules: moduleTable.join('\n'),
    canonMachineTools: tools.length === 0 ? words.noMachine : toolTable.join('\n'),
  };
}
