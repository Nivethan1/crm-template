# Deployment

The app builds to static files (`dist/`) and runs on any static host that can serve a single-page app. Two common
setups follow. Both have free tiers. Check each provider's current pricing and limits yourself before you rely on
them.

## Option A: public demo (no backend)

Build **without** any `VITE_SUPABASE_*` variables. The site then runs only in Demo Mode: every visitor gets their own
fictional data in their own browser, and no backend exists to attack or pay for.

```bash
npm ci
npm run build:demo   # with no .env.local present
```

Upload `dist/` to your host. For Cloudflare Pages:

- **Git integration**:
  - build command: `npm run build:demo`
  - output directory: `dist`
  - environment variables: none
- **Direct upload**:
  1. Create the project once: `npx wrangler pages project create <your-project> --production-branch main --force`.
     Recent Wrangler 4 versions try to hand Pages commands over to Workers; `--force` creates a classic Pages
     project, which honours `_headers` and `_redirects`.
  2. Deploy: `npx wrangler pages deploy dist --project-name <your-project> --branch main`

The files in `public/` are copied into `dist/`:

- `_redirects` sends every route to `index.html`, so deep links work.
- `_headers` sets a Content Security Policy and other security headers (Cloudflare Pages and Netlify read this file).

Before you publish, check the build:

```bash
grep -rEo "https://[a-z0-9]{20}\.supabase\.co" dist/ && echo "STOP: a project URL is in the bundle" || echo "OK: demo-only build"
```

## Option B: your private instance (with Supabase)

1. Follow [INSTALLATION.md](INSTALLATION.md) §3 to set up the database and owner account.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as **build-time** environment variables on your host. Never
   set a service-role key there.
3. Build and deploy as in Option A.
4. In Supabase → Authentication → URL Configuration:
   - set **Site URL** to your deployed address
   - add `https://<your-domain>/**` and `http://localhost:5173/**` to the redirect URLs, so password-reset links work
5. Keep sign-ups disabled and turn on two-factor sign-in.

The CSP in `public/_headers` already allows `https://*.supabase.co`. If you self-host Supabase on another domain,
add it to `connect-src`.

## Backups

- In the app: Settings → Data & backup → **Full JSON export**. You can restore it into Demo Mode or into an empty
  cloud database (`restore_backup`).
- Database level: `supabase db dump` with the Supabase CLI. Keep dumps out of the repository: `backups/` is
  git-ignored.

## Search engines

`index.html` and `public/_headers` both set `noindex, nofollow`, because a real instance holds private business data.
`npm run build:demo` builds a public demo that search engines may index: it checks that no Supabase project URL is
in the bundle, then removes both lines from `dist/` only. Never use it for a real instance.
