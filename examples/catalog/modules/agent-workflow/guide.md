# How to change agent-workflow

This is the agents module: everything used for vibecoding (rules, MCP servers and
skills) lives here, and the only decision is whether to have it. Inside, each file
arrives or not depending on what the project already is (UI, API, production rigor),
not because someone turns it off.

## An existing rule

1. Edit the block in modules/agent-workflow/blocks/.
2. Write in the imperative and give the why in the same sentence.
3. Do not touch the canon:block markers: the engine places them.

## A new rule

1. If the topic already has a block, add it there. Rules are grouped by topic, not one per file.
2. If it is a new topic, create blocks/<topic>.md, without a number, and add it to the blocks array of AGENTS.md in module.json. The array order is the order in the document.
3. If it only applies with a UI or an API, declare the block with a condition: { "name": "<topic>.md", "requires": ["ui"] }. Without the capability, the block does not reach the project.
4. CLAUDE.md is sameAs AGENTS.md: there is no second list to maintain.

## An MCP server

1. Create blocks/<server>.json with { "mcpServers": { "<server>": { ... } } } and add it to the blocks of .mcp.json in module.json. Blocks are deep-merged.
2. If it runs with npx, pin the version: it goes under "tools" in versions.json and the block asks for it as {{versionName}}. npx without a version runs whatever was last published on every start.
3. An API key never goes in the block: .mcp.json is committed. Servers read it from an environment variable.
4. A code graph or another agent tool that lives on the machine is not added here: it is its own module of kind `machine` (like machine-pnpm and machine-gitleaks), which can contribute its own .mcp.json block.

context7 uses CONTEXT7_API_KEY (optional, raises the usage limit).

## A skill

It is one more file of this module, not a separate module.

1. Copy the SKILL.md to files/skills/<name>.tpl, unchanged.
2. Declare the file under "files": path .claude/skills/<name>/SKILL.md, mode managed, "requires" with the capabilities that activate it (without requires it always arrives) and "source" with repo, path, ref (a 40-character commit) and license.
3. The "name" in the frontmatter must match the folder name.
4. It is a frozen copy: canon refresh does not update it. To copy it again, change the template and source.ref.
5. If the license requires shipping the copyright notice, like MIT, keep the text next to the copies.

A skill that is someone else's evolving prompt is better by reference than copied: the engine generates one file
per template, and a frozen copy ages without notice. The file only explains how to install the real one, and
"source" still names the repository and commit you read. Name it `<skill>-install`, not `<skill>`: the real one is
installed at user level and a project skill with the same name would shadow it.

## Verify

    pnpm demo create test --dry-run
    pnpm test

## Before writing it

If the rule can be expressed as a Biome or TypeScript rule, do it that way:
a written rule is persuasion, one that breaks the build is physics.
