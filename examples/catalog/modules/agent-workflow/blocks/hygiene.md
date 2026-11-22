## Code hygiene

**Check before writing.** Before creating a component, a helper or a
utility, look for something equivalent already in the project. If something
covers 70% of the case, propose extending it instead of writing a new one.
Rewriting code that already exists is the costliest mistake you can make here.

**No hardcoded strings.** A string or number typed inline in the logic is a defect, not a shortcut. Give it a name and
put it in one place:

- *Text a person reads* (error and validation messages, labels, notifications, emails) lives in a single messages module.
  Never inside the function or component that shows it.
- *Values the code compares or sends* (error codes, event names, statuses, roles, HTTP headers, route paths, query, cache
  and storage keys, environment variable names, file names) are constants. So are numbers that mean something: timeouts,
  limits, sizes, ports, status codes. Put the unit in the name (`SESSION_TTL_MS`). `0`, `1`, `-1` and indexes are fine.
- Prefer an `as const` object with a union type derived from it
  (`type Status = (typeof STATUS)[keyof typeof STATUS]`). Use a TypeScript `enum` only where the framework asks for one.
  A plain constant is enough for a single value.
- Constants live next to what owns them (a `constants.ts` or `messages.ts` per feature, one shared file for what several
  features use), not one file per constant, and not inside the logic file.
- A value that appears twice is already a constant. A value that appears once but carries meaning gets a name too.
- Allowed inline: the description of a test and the fixture data inside it, the single definition of a name that a framework
  requires in place (a decorator's route segment, a config key), and utility classes in a template. Never repeat any of them
  somewhere else: the second use is the signal to extract it.
- When you touch code that already has a loose literal, move it. Do not copy the pattern because it was there.

**Comments: almost none.** Names and types explain the code. If it needs a
comment to be understood, rename or split it instead. A comment is allowed only
for three things: a non-obvious decision (the *why*), an external constraint (a
dependency bug, a spec, a law), or a temporary workaround with the condition for
removing it. No JSDoc or TSDoc that repeats the name or the types, no
commented-out code, no section banners.

**Do not create summary files.** No `SUMMARY.md`, `CHANGES.md` or notes on what
you did. The checkpoint report is the summary.
