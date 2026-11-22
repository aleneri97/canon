## Precedence: checkpoints rule

If a skill, a plugin or a plan tells you to commit, open a PR or continue
in autonomous mode, the checkpoint protocol in this file rules: stop and
wait for the explicit `ok`. A skill says how to work; it does not decide when
the work is delivered. Without this rule, the first process skill you install
and this protocol contradict each other in the first plan.
