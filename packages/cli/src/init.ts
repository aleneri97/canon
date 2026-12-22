import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { ERROR_CODE, EXAMPLE_CATALOG, INDENT, INIT_COPY, VERIFY_SKIP } from './constants.ts';
import { CanonError, ui } from './core.ts';
import { copyCatalog } from './engine.ts';
import { messages } from './messages.ts';

export function initCatalog(cwd: string, folder: string | undefined): void {
  if (folder === undefined || folder.startsWith('-')) {
    throw new CanonError(ERROR_CODE.ARG_MISSING, messages.init.missingFolder);
  }
  const destination = resolve(cwd, folder);
  if (existsSync(destination) && (!statSync(destination).isDirectory() || readdirSync(destination).length > 0)) {
    throw new CanonError(ERROR_CODE.DESTINATION_NOT_EMPTY, messages.init.notEmpty(folder));
  }
  copyCatalog(EXAMPLE_CATALOG, destination, INIT_COPY, VERIFY_SKIP);

  ui.say();
  ui.say(`${INDENT}${messages.init.done(folder)}`);
  for (const line of messages.init.next(folder)) ui.say(`${INDENT}${INDENT}${line}`);
  ui.say();
}
