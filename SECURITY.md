# Security

## Reporting a vulnerability

Report it privately: open a [private vulnerability report](https://github.com/aleneri97/canon/security/advisories/new) on this repository (the **Security** tab, then **Report a vulnerability**). Please do not open a public issue or pull request for it. If you cannot use that, write to [contact@aleneri97.com](mailto:contact@aleneri97.com) and ask for a private channel before sending details.

Say what you found, how to reproduce it, and what an attacker gains. canon is maintained by one person: I will acknowledge a report as soon as I can, usually within a week, and tell you what I plan to do. Once a fix is released I am glad to credit you, if you want that.

## Supported versions

Only the latest 0.x release receives fixes.

## What is in scope

canon creates projects by running programs and writing files, so these are the things that matter:

- **Writing outside the project.** A path that comes from a catalog escaping the folder canon is writing into (`safeJoin` is the guard).
- **Running more than the catalog declared**, or running it with more access than it should have: command injection through a module's data, a value from a registry reaching a command unchecked.
- **Leaking the environment.** Programs canon runs get an allow-listed environment. A secret in your shell reaching an install script or a test would be a vulnerability.
- **Trusting what a registry or a release answers** without checking it (a version, a commit hash, a date).
- **Processes left running** after a command ends, holding ports or credentials.

## What is not

- **A catalog is code you run.** A module can declare commands, a scaffolder and files, and `canon create` executes them. canon validates the shape of a catalog; it cannot tell you whether its author is trustworthy. Use catalogs you wrote or have read, as you would a `postinstall` script. A malicious catalog doing what a catalog is allowed to do is not a vulnerability in the engine.
- **Vulnerabilities in the packages and tools a catalog installs** (a framework, a scaffolder, a linter). Report those to their projects.
- **The content of the example catalog as a stack recommendation.** It is a sample of the format.
