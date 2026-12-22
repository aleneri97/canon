import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DIR, ERROR_CODE, FLAG } from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';

// `--catalog <folder>` is read before anything else and removed, so every command accepts it without listing it.
export function takeCatalogFlag(args: string[]): { args: string[]; catalog?: string } {
  const index = args.indexOf(FLAG.catalog);
  if (index === -1) return { args };
  const value = args[index + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new CanonError(ERROR_CODE.ARG_MISSING, messages.modules.catalogFlagValue);
  }
  return { args: [...args.slice(0, index), ...args.slice(index + 2)], catalog: value };
}

export type CatalogWhere = {
  flag?: string | undefined;
  env?: string | undefined;
  engineRoot: string;
  cwd: string;
  installed?: boolean;
};

// The flag wins over the environment, and both over a catalog living next to the engine. Nothing found is an error
// only when a command needs the catalog: `help` must work in a fresh clone.
export function findCatalogRoot({ flag, env, engineRoot, cwd }: CatalogWhere): string | undefined {
  const given = flag ?? (env === '' ? undefined : env);
  if (given !== undefined) return resolve(cwd, given);
  return existsSync(join(engineRoot, DIR.modules)) ? engineRoot : undefined;
}

export function catalogRootOrFail(where: CatalogWhere): string {
  const root = findCatalogRoot(where);
  if (root === undefined) {
    const reason = where.installed ? messages.init.noCatalog : messages.modules.noCatalog(where.engineRoot);
    throw new CanonError(ERROR_CODE.CATALOG_MISSING, reason);
  }
  // A mistyped folder would otherwise surface later as "no such recipe", far from its cause.
  const modules = join(root, DIR.modules);
  if (!existsSync(modules)) throw new CanonError(ERROR_CODE.CATALOG_MISSING, messages.modules.catalogMissing(modules));
  return root;
}
