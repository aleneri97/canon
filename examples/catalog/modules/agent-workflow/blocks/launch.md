## Before going live

Before you call the app ready for release, deploy it to production, or answer "is it ready to launch?", run the
`launch-review` skill. It checks `docs/launch-review.md`: compliance and trust, security and what the project's stack adds.

- A row is `done` only with evidence you looked at in this session. A row you did not check stays `pending`.
- Do not run it on every checkpoint, only for a release.
- Legal text you write (privacy policy, terms, cookie policy, refund policy) is a draft for a person to review. Never invent
  business details such as the legal name, an address or the jurisdiction: ask.
- No `pending` row is left unless the owner accepted it, in that row.
