# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `main` (1.x) | Yes |

## Reporting a Vulnerability

If you discover a security vulnerability (authentication bypass, XSS, SQL injection, path traversal, or secret exposure):

1. **Do not** open a public GitHub issue with exploit details.
2. Report it privately to the repository maintainer via GitHub Security Advisories (**Security → Advisories → New draft security advisory**).
3. Include steps to reproduce, affected endpoints/components, and potential impact.

## Security Practices in This Project

- Passwords are stored using `bcrypt` hashes.
- API keys are stored as SHA-256 hashes (`api_keys.key_hash`) and displayed only once upon creation.
- JWT signing secrets are stored locally in `data/.jwt_secret` (`0600`) or supplied via `KANBAN_JWT_SECRET`.
- Runtime database, attachments, and integration tokens are excluded from Git via `.gitignore`.
