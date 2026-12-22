// Builds what the npm package ships besides `src`: the compiled engine, the example catalog and the license. Node
// refuses to run TypeScript under `node_modules`, so the package runs `dist`; in a clone nothing is built.
//
//   node packages/cli/scripts/build-package.ts     (`npm pack` and `npm publish` run it as `prepack`)
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANON_ROOT, EXAMPLE_CATALOG, INIT_COPY, VERIFY_SKIP } from '../src/constants.ts';
import { copyCatalog } from '../src/engine.ts';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_CONFIG = join(PACKAGE_ROOT, 'tsconfig.build.json');
const LICENSE = 'LICENSE';
const COMPILED = join(PACKAGE_ROOT, 'dist');
const CATALOG = join(PACKAGE_ROOT, 'catalog');

// A file deleted from the sources must not survive in the package.
for (const folder of [COMPILED, CATALOG]) rmSync(folder, { recursive: true, force: true });

const compiler = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');
const compiled = spawnSync(process.execPath, [compiler, '-p', BUILD_CONFIG], { stdio: 'inherit' });
if (compiled.status !== 0) process.exit(1);

copyCatalog(EXAMPLE_CATALOG, CATALOG, INIT_COPY, VERIFY_SKIP);
cpSync(join(CANON_ROOT, LICENSE), join(PACKAGE_ROOT, LICENSE));
