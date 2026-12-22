# Documentation

| Read | To learn |
|---|---|
| [Architecture](architecture.md) | What canon is made of, how a project is created, who owns each file afterwards |
| [Catalog format](catalog-format.md) | How to write modules, recipes, categories and the versions file: the contract of a catalog |
| [Commands](commands.md) | Every command and option, and how canon finds a catalog |
| [Versions](guides/versions.md) | How to change the version canon installs: channels, holds and the tools it pins |
| [ADR 0001](adr/0001-what-canon-owns.md) | Why canon owns the layer on top of a scaffolder and nothing else |

New here? With the package installed (`npm install -g canon-cli`), `canon init my-catalog` gives you the example catalog. In a clone, create a project with it, then open the module it used:

```bash
mkdir -p sandbox && cd sandbox
node ../packages/cli/src/canon.ts create my-app --catalog ../examples/catalog --recipe webapp
cd my-app && node ../../packages/cli/src/canon.ts why biome.json --catalog ../../examples/catalog
```

Then read [`examples/catalog/modules/core-quality`](../examples/catalog/modules/core-quality): its `module.json` says what it places and in which mode, and its `guide.md` says how to change it.
