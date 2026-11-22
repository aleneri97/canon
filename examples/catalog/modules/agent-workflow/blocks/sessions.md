## How we work: in checkpoints

Work is delivered in checkpoints, not in one go. In each one:

1. Check that the git state is clean before starting.
2. Make **one** coherent change.
3. Run the project's verifications.
4. Report in this format and **stop**:

```
Checkpoint N — <what you did in one line>
Files:       <the ones you touched>
Verified:    <what you ran and what it gave>
Pending:     <what comes next, if applicable>
```

5. Wait for an explicit `ok`. Until you receive it, **do not commit**.
6. With the `ok`, commit and move on to the next checkpoint.

Do not group several checkpoints into one report. Do not commit "so as not to lose
progress". If something blocks you, report it and wait instead of improvising a way out.
