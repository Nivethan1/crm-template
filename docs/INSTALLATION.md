# Installation

## Requirements

- Node.js 22 or newer and npm
- Git
- Optional: a free [Supabase](https://supabase.com) account, to store real data in your own database

## 1. Run the demo locally (no account needed)

```bash
git clone <your fork or this repository>
cd website-crm-community
npm ci
npm run dev
```

Open http://localhost:5173. With no `.env.local` file the app starts in **Demo Mode**:

- it loads fictional sample data on the first visit
- everything is stored in your browser's `localStorage`
- there is no login and no network call to any backend

Use **Reset demo data** in the yellow banner to start again from the sample data. Use Settings → Data & backup →
**Start empty** to clear everything.

> Demo Mode is not a place for real customer data: it is not synced, not backed up and not protected by a login.

## 2. Check that everything works

```bash
npm run lint
npm run typecheck
npm test          # unit + workflow tests (synthetic data)
npm run test:db   # all migrations on an in-memory Postgres (PGlite)
npm run build
```

## 3. Optional: connect your own Supabase project

1. Create a project in the Supabase dashboard. Choose a strong database password and the region closest to you.
2. Apply the migrations in `supabase/migrations/`, in filename order. Either:
   - paste each file into the SQL editor and run it, or
   - with the Supabase CLI: `supabase link --project-ref <your-ref>`, then `supabase db push`.
3. **Authentication → Users → Add user**: create your own account (email + strong password).
4. **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up". This is a single-owner app.
5. Register yourself as the owner. In the SQL editor:

   ```sql
   insert into public.app_owner (user_id)
   select id from auth.users where email = 'you@example.com';
   ```

   Until this row exists, nobody (including you) can read or write business data.
6. Copy `.env.example` to `.env.local` and fill in the **Project URL** and the **anon / publishable key**. Both are
   in Project Settings → API. Never use the service-role key here.
7. Run `npm run dev` again. You now get a sign-in screen instead of the demo.
8. Recommended: Settings → Security → set up two-factor sign-in (authenticator app). After that, the database itself
   refuses sessions that have not entered the code.

### Verify the security rules

- `npm run verify:rls` signs in as an anonymous visitor (and optionally as a second, non-owner test user). It checks
  that every table returns nothing and refuses inserts.
- `supabase/tests/rls_probe.sql` runs the same checks inside the SQL editor and rolls everything back.

Next: [CONFIGURATION.md](CONFIGURATION.md) to make the app yours, [DEPLOYMENT.md](DEPLOYMENT.md) to put it online.
