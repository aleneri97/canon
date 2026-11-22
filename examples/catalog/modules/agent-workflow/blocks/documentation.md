## Documentation

**Documentation is part of the change.** A checkpoint is not done while a doc
describes the old behavior. When you add, change or remove a module, route,
command, environment variable or boundary, update the doc that covers it in the
same checkpoint and list that file under `Files`.

**Few documents, each with one job.** Do not create others unless asked.

| File | What it holds |
|---|---|
| `README.md` | What the project is and how to run it. Short |
| `docs/architecture.md` | How the parts fit, with diagrams. Create it once there is more than one part worth explaining |
| `docs/launch-review.md` | The checklist for going live. Filled only by the `launch-review` skill, for a release |

**Write what the code cannot say:** what the thing is for, how the parts fit, and
why a decision went one way. Not a line-by-line retelling.

**Diagrams are Mermaid, inside the Markdown.** When a doc explains structure or
flow, add a diagram in a fenced `mermaid` block in that same file:

- `flowchart` for architecture and processes, `sequenceDiagram` for a request
  between services, `erDiagram` for the data model, `stateDiagram-v2` for states.
- Mermaid only. No images, exported SVG or PNG, or HTML diagrams: they cannot be
  diffed and nobody updates them.
- One idea per diagram, about 15 nodes at most. Split a bigger one.
- Quote any label that has parentheses, brackets or colons: `A["Server (API)"]`.

A diagram that no longer matches the code is a bug. If your change alters what a
diagram shows, change the diagram in the same checkpoint.
