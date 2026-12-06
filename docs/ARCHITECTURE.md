# Architecture

CRM Template is a static single-page app. It has no custom backend server. Data lives in one of two places:

- **Demo Mode** (the default): the browser's `localStorage`. No account and no network calls.
- **Your own Supabase project** (optional): Postgres + Auth + Storage. Authorization is enforced by Row Level Security.

```mermaid
flowchart LR
  subgraph Browser["Browser (React SPA)"]
    UI["Pages & components<br/>src/pages, src/components"]
    Hooks["useRows / useMut / useSettings<br/>src/lib/hooks.ts (TanStack Query)"]
    Logic["Pure business logic<br/>money · pricing · finance · automation<br/>src/lib/*.ts (unit tested)"]
    Adapter{{"Adapter<br/>src/lib/db.ts"}}
    Local[("localStorage<br/>Demo Mode")]
  end
  subgraph Supabase["Your Supabase project (optional)"]
    Auth["Auth<br/>email + password, TOTP MFA"]
    PG[("Postgres<br/>RLS + FORCE RLS on every table")]
    Store[("Storage<br/>private bucket")]
  end
  UI --> Hooks --> Adapter
  UI --> Logic
  Hooks --> Logic
  Adapter -- "no backend configured" --> Local
  Adapter -- "VITE_SUPABASE_URL + anon key" --> PG
  UI -. sign-in .-> Auth
  UI -. receipts .-> Store
```

`src/lib/config.ts` decides the mode. Cloud mode needs both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, and
they must be valid and not the `.env.example` placeholders. There is **no built-in default project**: anything else
means Demo Mode.

## Frontend

| Layer | Location | Notes |
|---|---|---|
| Entry / routing | `src/main.tsx`, `src/App.tsx` | Loads demo data on the first visit, auth gate, lazy-loaded routes |
| Layout | `src/components/Layout.tsx` | Sidebar, Demo Mode banner, global search, Quick add, reminders, `AutomationRunner` |
| Pages | `src/pages/*` | Dashboard, Leads, Pipeline, Clients, Outreach, Calendar, Finances, Consultations, Settings, Login |
| Shared UI | `src/components/ui.tsx` | Small hand-written primitives (Button, Modal, Drawer, Table, Toast…) |
| Data hooks | `src/lib/hooks.ts` | `useRows`, `useMut`, `useSettings`, `useLookup` |
| Data adapter | `src/lib/db.ts` | One `Adapter` interface with a Supabase and a localStorage implementation |
| Demo data | `src/lib/demo.ts` | Fictional dataset built relative to today; load and reset |
| Business logic | `src/lib/*.ts` | Pure functions, covered by vitest |

### The adapter

- **Supabase adapter**: reads page through results 1,000 rows at a time. Every write goes through RLS.
- **Local adapter**: one `localStorage` key per table (`wcrm:<table>`). It copies the important database rules so
  Demo Mode behaves like production:
  - unique task `dedupe_key`
  - unique quote and invoice numbers
  - one client per lead
  - one recurring invoice per service and period
  - issued invoices are immutable
  - delete cascades

Pages never call Supabase directly. They use `useRows(table)` and `useMut()`.

### Main libraries

React 19, Vite 8, TypeScript 6, Tailwind CSS 4, react-router 7, TanStack Query 5, zod 4, date-fns 4 + date-fns-tz,
recharts 3, @dnd-kit/core (pipeline drag and drop) and lucide-react. jsPDF + jspdf-autotable produce the quote and
invoice PDFs and load only when used. SheetJS 0.20.3 comes from the official SheetJS CDN, because the `xlsx` package
on npm is outdated and has known advisories.

## Domain rules

- **Money** is integer cents (`bigint` in SQL). Tax rates are basis points (1,000 = 10%). See `src/lib/money.ts`.
  Currency and number format come from Settings.
- **Dates**: business dates are `'yyyy-MM-dd'` strings (`date` in SQL). Instants are UTC ISO strings
  (`timestamptz`), shown in the owner's time zone from Settings. Daylight saving time is handled by the tz database.
  See `src/lib/dates.ts`.
- **Invoice status**:
  - Stored values are only `draft`, `sent` and `void`.
  - `paid`, `partially_paid` and `overdue` are derived from payments and the due date (`invoiceStatus` in
    `src/lib/finance.ts`).
  - The `protect_issued_invoice` trigger blocks edits to the items, discount, tax, number or recipient of a sent or
    void invoice. It also blocks reopening a void invoice. The local adapter enforces the same rule.
- **Numbering**: `PREFIX-YYYY-NNNN`, unique per owner.
- **Pricing** is rule-based (Mode A, `src/lib/pricing.ts`). It uses your benchmarks, base hours, internal hourly rate
  and accepted past projects. Optionally (Mode B), the app builds a prompt that you copy into an AI assistant of
  your choice, then paste the JSON answer back. The answer is validated with zod. **The app never calls an AI API.**
- **Internal data stays internal**: the hourly rate, internal cost, benchmarks, comparables and negotiation range never
  appear on quote or invoice PDFs (`src/lib/pdf.ts`) or in customer email templates.
- **Automation**: `reconcile()` in `src/lib/automation.ts` runs in the browser while the app is open. It creates
  reminder tasks, which are deduplicated by `dedupe_key`, so running it twice creates nothing new. It never sends
  anything to customers.

## Database

Migrations live in `supabase/migrations/`:

| Migration | Purpose |
|---|---|
| `20261205000000_initial_schema.sql` | Tables, RLS, constraints, triggers and the private storage bucket |
| `20261206000000_require_mfa.sql` | Once a TOTP factor is verified, `is_owner()` requires an `aal2` session |
| `20261208000000_restore_backup.sql` | `restore_backup(jsonb)`: all-or-nothing restore of a JSON export into an empty database |

- `app_owner` holds one row with the owner's `auth.users` id. RLS is on and there are no policies, so it has no API
  access.
- `is_owner()` is a `SECURITY DEFINER` check that `auth.uid()` is that user. The second migration adds the MFA
  requirement.
- Every business table has:
  - `owner_id uuid default auth.uid()`
  - RLS **and** FORCE RLS
  - the policy `is_owner() and owner_id = auth.uid()` for every command
  - anon access revoked
  - an `updated_at` trigger
- `integration_secrets` is reserved for future server-side tokens. The browser cannot read it.
- `restore_backup` is `SECURITY INVOKER`. Every insert goes through the same RLS policies, and `owner_id` is always
  set to the caller.

## Tests

- `npm test`: vitest unit and workflow tests in `src/lib/*.test.ts`. They use synthetic data and the local adapter
  only.
- `npm run test:db`: runs every migration on PGlite (Postgres in Node, in memory) and checks `restore_backup`, RLS
  ownership and invoice immutability. It never connects to a real database.
