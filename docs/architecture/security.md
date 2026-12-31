# Security design

To report a vulnerability, see [SECURITY.md](../../SECURITY.md).

## Accounts and sessions

- Passwords: Argon2id, 10 to 128 characters. Unknown emails take as long to check as wrong passwords, and the message is the same.
- Access token: a JWT that lasts 15 minutes and is held in memory by the browser, not in storage.
- Refresh token: random, stored as a hash, in an `HttpOnly`, `SameSite=Strict` cookie that only `/api/v1/auth` receives. It works once. If an old one is used again, every session from that sign-in ends.
- Roles per project: viewer, engineer, admin. People outside a project get 404, so its existence is not confirmed.
- **Isolation test:** every project route in the API schema is called by an outsider and without a token. New routes are included automatically.

## API keys

A key can only send telemetry. It is shown once, stored as a SHA-256 hash and compared in constant time. A fast hash is enough because the key holds 256 random bits.

## Input

- Every field has a type and a length. Requests over 2 MB are refused while they are read.
- All queries are parameterised. Search text is split into words before it reaches the full-text parser.
- Log text is always displayed as text. No page renders HTML from telemetry.
- nginx sends a Content Security Policy and replaces `X-Forwarded-For`, so clients cannot choose the address that is rate-limited.

## Redaction

Applied at ingestion and again before anything is sent to an AI provider.

**Covered:** private keys, JWTs, AWS access key IDs, common `sk-`, `pk-` and GitHub token formats, TraceLens keys, bearer and basic credentials, passwords in URLs, values after words such as `password=` or `token:`, email addresses, card numbers that pass the checksum, and attributes with sensitive names.

**Not covered:** secrets in unknown formats, names, addresses, phone numbers, health data and IP addresses. Do not log these. Patterns reduce risk and do not remove it.

## Configuration

In production mode the application refuses to start with the default secret, a short secret, the default database password or insecure cookies. API documentation is off. `/metrics` and `/health` are not exposed by the bundled web server.

## Known gaps

- No multi-factor authentication, single sign-on, password reset or email verification
- No lockout per account: sign-in attempts are limited per address only
- No audit log for member and key changes
- Rate limits stop working while Redis is down
- Telemetry is not encrypted at rest by TraceLens. Use disk encryption.
- There has been no independent security review
