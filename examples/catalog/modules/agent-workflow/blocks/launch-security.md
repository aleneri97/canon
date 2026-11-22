
## Security

| Item | Status | Evidence |
|---|---|---|
| No secret, key, token or password in the code or in the git history (scan the whole history, not only the working tree) | pending | |
| Anything that leaked once is rotated, not only removed | pending | |
| Environment files are ignored by git; the repository only has an example with names and no values | pending | |
| Only public keys reach the browser bundle or the mobile app; secret and service keys stay on the server | pending | |
| Dependencies are scanned and there are no unaddressed high or critical advisories | pending | |
| Every input is validated on the server against a schema, whatever the client already checked | pending | |
| User-provided content is escaped or sanitized wherever it is shown; no raw HTML from users is injected | pending | |
| Sensitive data is encrypted in transit and at rest, and never written to logs | pending | |
| Uploaded files are limited by type and size, checked by content, stored privately and under names the user does not choose | pending | |
| HTTPS is enforced everywhere, with HSTS | pending | |
| Security headers are set: Content-Security-Policy, X-Content-Type-Options, frame-ancestors, Referrer-Policy, Permissions-Policy | pending | |
| Public forms (sign-up, login, contact) are protected against bots | pending | |
