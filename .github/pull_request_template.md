## What and why

<!-- Link the issue: Fixes #123 -->

## Checklist

- [ ] `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db` and `npm run build` pass
- [ ] Money stays in integer cents; business dates are `yyyy-MM-dd` strings
- [ ] Data access goes through `src/lib/db.ts`
- [ ] New business logic is pure and has tests
- [ ] Only fictional data (example.com, 555-01xx); no secrets
- [ ] Internal pricing data never appears on customer documents
