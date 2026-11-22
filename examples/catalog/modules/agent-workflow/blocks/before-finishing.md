## Before reporting a checkpoint

```bash
{{packageManager}} run check      # format and lint
{{packageManager}} run typecheck  # types
{{packageManager}} run test       # tests
```

All three must pass. If one fails and you cannot fix it, report it with the
error output instead of disabling the rule, marking the test as `skip` or
adding an `any`.

Before reporting, also reread your own diff for strings and numbers typed inline in the
logic (see "No hardcoded strings") and move them out.

These rules are not suggestions: almost all of them are also configured to
fail the build. A rule written here is persuasion; one that breaks the
build is physics. When the two say the same thing, physics wins.
