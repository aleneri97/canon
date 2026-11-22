import { satisfies } from './catalog.ts';
import { APP, APP_CAPABILITY_SEPARATOR, AT_ROOT, CAPABILITY, ERROR_CODE, TOPOLOGY } from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { checkFileClaims } from './modules.ts';

export const APPS_FOLDER = 'apps';
const APP_ORDER: string[] = Object.values(APP);

// How an app's context names what another app's foundation provides: `web:framework:react` inside the API.
export const appCapability = (app: string, capability: string): string =>
  `${app}${APP_CAPABILITY_SEPARATOR}${capability}`;

// Where a set of modules lands. A context has its own capabilities, so a module that asks for `ui` reaches the web
// app and not the API, and the files it declares are judged against the context they land in. A context also sees what
// the other apps' foundations provide, under the app's name, so a file of the API can depend on the web's framework.
export type Context = {
  // Relative to the project root; empty for the root itself and for a single app, where root and app are one folder.
  appDir: string;
  appName: string;
  modules: CanonModule[];
  capabilities: Set<string>;
};

export type Contexts = { root: Context; apps: Context[] };

// `universal` is what every context has whatever its app is (the rigor, `topology:monorepo`); the root sees everything.
// Outside a monorepo there are no apps: the root is the whole project, exactly as before the topology existed.
export function buildContexts(
  modules: CanonModule[],
  topology: string,
  projectName: string,
  rootCapabilities: Set<string>,
  universal: Iterable<string>,
): Contexts {
  const root: Context = { appDir: '', appName: projectName, modules, capabilities: rootCapabilities };
  if (topology !== TOPOLOGY.monorepo) return { root, apps: [] };

  const owners = new Map<string, CanonModule>();
  for (const module of modules) {
    if (module.app === undefined) {
      if (module.scaffold !== undefined)
        throw new CanonError(ERROR_CODE.APP_INVALID, messages.modules.appMissing(module.id));
      continue;
    }
    const clash = owners.get(module.app);
    if (clash !== undefined) {
      throw new CanonError(ERROR_CODE.APP_DOUBLE, messages.modules.appDouble(module.app, clash.id, module.id));
    }
    owners.set(module.app, module);
  }

  const shared = modules.filter((module) => module.app === undefined);
  const seed = [...universal];

  // Fixed order (web, api, docs), so the same modules give the same project whatever order they were chosen in.
  const ordered = [...owners.entries()].sort(([a], [b]) => APP_ORDER.indexOf(a) - APP_ORDER.indexOf(b));
  const apps = ordered.map(([app, owner]): Context => {
    const others = ordered
      .filter(([other]) => other !== app)
      .flatMap(([other, module]) => module.provides.map((capability) => appCapability(other, capability)));
    const capabilities = new Set([...owner.provides, ...seed, ...others, CAPABILITY.scaffold]);
    const placed = new Map<string, CanonModule>([[owner.id, owner]]);

    // Repeats until nothing new lands: `orm-drizzle` needs what `db-postgres` provides, once that one has landed.
    for (let grew = true; grew; ) {
      grew = false;
      for (const module of shared) {
        if (placed.has(module.id) || !satisfies(module, capabilities)) continue;
        placed.set(module.id, module);
        for (const capability of module.provides) capabilities.add(capability);
        grew = true;
      }
    }

    return { appDir: `${APPS_FOLDER}/${app}`, appName: app, modules: [...placed.values()], capabilities };
  });

  // Two modules writing the same file is only a clash where they land together: in one app, or at the root.
  checkFileClaims(modules, rootCapabilities, (file) => file.at === AT_ROOT);
  for (const app of apps) checkFileClaims(app.modules, app.capabilities, (file) => file.at !== AT_ROOT);

  return { root, apps };
}
