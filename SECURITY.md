# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report it privately through GitHub: on this repository's page, go to **Security → Report a vulnerability**. This
uses GitHub's private vulnerability reporting, so only the maintainer sees the report.

Please include:

- what is affected (a file, page or migration)
- steps to reproduce
- the impact you expect

This is a personal open-source project, maintained in spare time. Reports are read and handled at the maintainer's
discretion. There is no guaranteed response time and no bug bounty.

## Scope

In scope: this repository's code, SQL migrations and default configuration.

Out of scope:

- deployments run by other people
- Supabase, Cloudflare or GitHub themselves
- social engineering
- denial-of-service attacks

Never test against a deployment you do not own.

## Security model (summary)

- **Demo Mode** keeps all data in the visitor's browser (`localStorage`) and makes no backend calls. It is meant for
  fictional data only.
- **Cloud mode** relies on Supabase Row Level Security:
  - Every table has RLS and FORCE RLS, with the policy `is_owner() and owner_id = auth.uid()`.
  - `is_owner()` compares the caller with a single, immutable owner id. After a TOTP factor is verified, it also
    requires an `aal2` (two-factor) session.
- Only the project URL and the anon/publishable key ever reach the browser. Service-role keys and other secrets must
  never be put in a `VITE_` variable.
- Issued invoices are immutable (database trigger). A backup can only be restored into an empty database, and the
  restore goes through the same RLS policies.
- `public/_headers` sets a Content Security Policy, `frame-ancestors 'none'`, `nosniff` and a strict referrer policy.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details. To check your own deployment, see `npm run verify:rls` and
`supabase/tests/rls_probe.sql` in [docs/INSTALLATION.md](docs/INSTALLATION.md).
