# Contributing

Thanks for your interest. This is a small personal project. Issues and pull requests are welcome, but whether to
accept them is at the maintainer's discretion. There is no promised response time or support.

If you would like to propose a change:

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Keep pull requests focused. Before you push, run `npm run lint`, `npm run typecheck`, `npm test`,
   `npm run test:db` and `npm run build`.
3. Follow the project rules:
   - Money is integer cents.
   - Business dates are `yyyy-MM-dd` strings.
   - Data access goes through the adapter in `src/lib/db.ts`.
   - Business logic stays pure and tested.
   - Internal pricing data never appears on customer documents.
4. Use fictional data only: `example.com` addresses and `555-01xx` phone numbers. Never include real customer data or
   secrets.

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening an issue.
