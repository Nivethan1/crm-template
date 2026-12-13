# CRM Template

[![CI](https://github.com/Nivethan1/crm-template/actions/workflows/ci.yml/badge.svg)](https://github.com/Nivethan1/crm-template/actions/workflows/ci.yml)

![A 20-second tour of the CRM Template demo: dashboard, leads, a lead's score, the sales pipeline and finances, all with fictional sample data](docs/screenshots/demo.gif)

**Live demo:** [crm-template.pages.dev](https://crm-template.pages.dev/)
The demo needs no sign-up. All data in it is fictional and stays in your own browser.

A single-owner CRM template to fork and make your own. It tracks the whole path from a cold lead to a paying client and
recurring revenue:

lead → pipeline → consultation → pricing → quote → client → invoice → payment → analytics.

It comes set up for a freelance web developer or small web studio: website categories, domains and a site-builder
prompt. Stages, packages, pricing benchmarks, lead scoring, templates, currency, tax and time zone are all settings,
so you can adapt it to another service business. Click **Use this template** on GitHub to start your own copy.

Built with React 19, TypeScript, Vite, Tailwind CSS 4 and TanStack Query. Storage is optional: Supabase (Postgres
with Row Level Security) or Demo Mode in the browser.

## Features

- **Leads**: CSV/Excel import with column mapping, duplicate detection (phone, email, website, name), lead scoring
  with weights you set (re-weighted after every call outcome), consent tracking and do-not-contact flags.
- **Sales pipeline**: a Kanban board with drag and drop, configurable stages, "stuck lead" detection and closed
  win/loss reasons.
- **Outreach**: call queue, call outcomes that create the right follow-up tasks, editable call scripts and email
  templates.
  - Emails are drafted, never sent automatically. You copy them or open them in Gmail or your mail app.
- **Consultations and pricing**: a requirements form feeds a **rule-based** pricing engine. It identifies the
  category, estimates hours, avoids double-counting features and explains every number.
  - Optionally, it builds a prompt for a second opinion that you paste into the AI assistant of your choice.
  - **No AI API is called by the app.**
- **Quotes and invoices**: line items, one-time and monthly fees kept separate, discount and optional sales tax,
  PDF export.
  - Internal rates, costs and negotiation ranges never appear on customer documents.
  - Issued invoices are immutable: you void and re-issue instead.
  - Accepting a quote is safe to retry: a refresh or double click reuses the same client, project, monthly plan,
    onboarding tasks and invoice instead of creating a second set.
- **Payments**: partial payments supported. "Paid", "partially paid" and "overdue" are worked out from recorded
  payments, never typed in.
- **Clients and recurring revenue**: projects with checklists, monthly service packages, domains, recurring invoice
  drafts, MRR and annual run-rate.
- **Finances**: cash collected vs expenses, outstanding and overdue amounts, revenue stages, project contribution, an
  optional tax-threshold tracker, and XLSX/CSV exports.
- **Automation**: idempotent reminder tasks for follow-ups, demo expiry, quote follow-up, payment chasing, deadlines
  and domain renewals.
- **Calendar** with `.ics` export, global search (Ctrl K), light and dark themes, and a responsive layout.
- **Configurable**: currency, number format, time zone, tax, packages, pricing benchmarks, stages, scoring and
  templates. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

| Pipeline | Pricing recommendation | Finances |
|---|---|---|
| ![Pipeline](docs/screenshots/pipeline.png) | ![Pricing](docs/screenshots/pricing.png) | ![Finances](docs/screenshots/finances.png) |

## Quick start

```bash
npm ci
npm run dev
```

Open http://localhost:5173. Without a `.env.local` file the app starts in **Demo Mode**:

- a banner reads "Demo Mode — Sample data is fictional. Changes are stored locally in your browser."
- **Reset demo data** restores the sample data at any time
- no login, no emails, no OAuth and no backend calls

To keep real data in your own Supabase project instead, see [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm test` | Unit and workflow tests (vitest, synthetic data) |
| `npm run test:db` | Applies every migration to an in-memory Postgres (PGlite) and tests backup restore, RLS ownership and invoice immutability |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm run build` | Production build into `dist/` |
| `npm run verify:rls` | Checks the security rules of *your* Supabase project (needs `.env.local`) |

CI runs lint, typecheck, `npm test`, `npm run test:db` and the build on every push and pull request.

## Security and privacy

- With a backend, every table uses Row Level Security, enforced with FORCE RLS.
- Access is limited to one registered owner. The database requires two-factor sign-in once it is set up.
- Only the public anon key ever reaches the browser.
- See [SECURITY.md](SECURITY.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

- [Installation](docs/INSTALLATION.md)
- [Configuration](docs/CONFIGURATION.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Contributing](CONTRIBUTING.md)

## Limitations

- Single owner by design: no teams, multi-tenancy or billing.
- No email sending, calendar sync or bank connection. Those steps stay manual on purpose.
- Not an accounting or tax system: the finance views are a business tracker.
- Default prices, packages and benchmarks are fictional placeholders. Set your own before quoting real work.

## Status

Feature-complete for a single owner and maintained. Bug reports and focused improvements are welcome. Each feature
above is backed by code and tests, and the demo runs the same code with fictional data.

## Licence

[MIT](LICENSE)
