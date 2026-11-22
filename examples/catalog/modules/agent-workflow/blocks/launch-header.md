# Launch review

Everything to confirm before this app goes to real people. The `launch-review` skill walks the rows and fills the two
right-hand columns; a person confirms them.

- **Status:** `pending` (not checked), `done` (checked, with the evidence in the next column) or `n.a.` (does not apply, with the reason).
- **Evidence:** a file and line, a command and its result, or a URL. A row without evidence is still `pending`.
- Which laws apply depends on where the people you serve live (GDPR, CCPA, COPPA, LGPD and others differ). The owner decides
  that; this list does not assume one.
- This list covers what the code and the content can show. It is not legal advice: texts written here are drafts for a person to review.
- A row for something the project does not use stays as `n.a.`. A row that is missing for something it does use is added by hand.
