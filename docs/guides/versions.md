# How to change the version canon installs

No module.json or template writes versions: they all come from versions.json.
A project that already exists does not change; the new version reaches the next project.

## Depending on what you want

- The latest of its channel: canon refresh, and you approve the diff.
- Wait for a specific version: canon hold <package> --until <version> --reason "…".
- Change the policy: edit "channel" in versions.json: lts-active, lts-maintenance, latest-stable,
  latest-minor (stays in its major) or pinned (refresh never touches it).
- Pin a number by hand: edit "resolved". If it is on purpose, use hold: refresh would propose it again.

## Tools and hashes

`tools` are the tools that run in CI or with npx and are not installed in the project
(a vulnerability scanner, a workflow linter, context7). `resolved` has no prefix: the template adds
the `v` each source wants. `pin` is the commit, or the image digest, of that version:
a workflow must pin every `uses:` by hash because zizmor rejects a bare tag, and the
template asks for it as `{{<templateValue>Pin}}`. `canon refresh` updates a commit pin
itself (the commit of the new release's tag); an image digest (actionlint's) it only
reports, so change `resolved` and `pin` together by hand.

## Ranges a framework imposes

`constraints` is written by `canon refresh`, never by hand. A module declares where a range
comes from with `compat` (framework-angular: TypeScript from `@angular/build`'s peer
dependencies, at the Angular version canon resolves). `refresh` lists them under
"Constraints", says when canon's own version falls outside one, and keeps the last known
range if the source cannot be read. To change it, change the module's `compat` or the
version it follows, then run canon refresh.

## Verify

    canon refresh
    canon create test --dry-run

`refresh` shows the diff without writing it. `canon refresh --verify` goes further: it tries each change on a copy of the catalog (create, `verify` and each proof) before applying it.
