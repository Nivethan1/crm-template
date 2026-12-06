// Local-only test of restore_backup() on PGlite (Postgres running inside Node). Synthetic data only; never connects
// to Supabase. Applies every migration to a throwaway in-memory database with a minimal auth/storage stub.
// Run: npm run test:db
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MIG = process.argv[2] ?? fileURLToPath(new URL('../migrations', import.meta.url))
const OWNER = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'
const TABLES = ['settings','leads','clients','activities','tasks','events','demos','consultations','pricing_records','projects','client_services','domains','quotes','invoices','payments','expenses','generated_content']

const prelude = `
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth; grant usage on schema auth to authenticated, anon;
create table auth.users (id uuid primary key);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public to authenticated;
`

async function freshDb() {
  const db = new PGlite()
  await db.exec(prelude)
  for (const f of fs.readdirSync(MIG).sort()) {
    let sql = fs.readFileSync(path.join(MIG, f), 'utf8').replace(/create extension[^;]*;/gi, '')
    await db.exec(sql)
  }
  await db.exec(`insert into auth.users values ('${OWNER}'), ('${OTHER}');
    insert into public.app_owner (user_id) values ('${OWNER}');
    insert into auth.mfa_factors (user_id, status) values ('${OWNER}', 'verified');`)
  return db
}
const as = (uid, aal) => `set role authenticated; select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid, aal })}', false);`

let fails = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) fails++ }

// ---- Source database with a full synthetic business ----
const A = await freshDb()
await A.exec(as(OWNER, 'aal2') + `
insert into settings (id, data) values ('a0000000-0000-0000-0000-000000000001', '{"business":{"name":"Example Web Co"}}');
insert into leads (id, business_name, email) values ('a0000000-0000-0000-0000-000000000010', 'Maple Test Bakery', 'pat@example.com');
insert into clients (id, business_name, lead_id) values ('a0000000-0000-0000-0000-000000000020', 'Maple Test Bakery', 'a0000000-0000-0000-0000-000000000010');
update leads set client_id = 'a0000000-0000-0000-0000-000000000020', stage = 'Closed Won';
insert into consultations (id, lead_id) values ('a0000000-0000-0000-0000-000000000030', 'a0000000-0000-0000-0000-000000000010');
insert into pricing_records (id, consultation_id, lead_id) values ('a0000000-0000-0000-0000-000000000040', 'a0000000-0000-0000-0000-000000000030', 'a0000000-0000-0000-0000-000000000010');
insert into demos (id, lead_id, consultation_id) values ('a0000000-0000-0000-0000-000000000050', 'a0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000030');
insert into activities (lead_id, kind) values ('a0000000-0000-0000-0000-000000000010', 'call');
insert into tasks (title, lead_id, dedupe_key) values ('Follow up', 'a0000000-0000-0000-0000-000000000010', 'k1');
insert into events (title, client_id, starts_at) values ('Kickoff', 'a0000000-0000-0000-0000-000000000020', now());
insert into projects (id, client_id, title) values ('a0000000-0000-0000-0000-000000000060', 'a0000000-0000-0000-0000-000000000020', 'Bakery site');
insert into client_services (id, client_id, package_key, name, monthly_price_cents, start_date, next_billing_date) values ('a0000000-0000-0000-0000-000000000070', 'a0000000-0000-0000-0000-000000000020', 'essential', 'Essential', 2000, '2026-01-31', '2026-03-31');
insert into domains (client_id, domain) values ('a0000000-0000-0000-0000-000000000020', 'bakery.example.com');
insert into quotes (id, number, title, issue_date, lead_id, pricing_record_id, items) values ('a0000000-0000-0000-0000-000000000080', 'Q-1', 'Website', '2026-12-01', 'a0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000040', '[{"description":"Website","kind":"one_time","qty":1,"unit_cents":42500}]');
insert into invoices (id, number, client_id, quote_id, issue_date, items, status) values ('a0000000-0000-0000-0000-000000000090', 'INV-1', 'a0000000-0000-0000-0000-000000000020', 'a0000000-0000-0000-0000-000000000080', '2026-12-01', '[{"description":"Website","kind":"one_time","qty":1,"unit_cents":42500}]', 'sent');
insert into invoices (number, client_id, client_service_id, period_start, issue_date, status) values ('INV-2', 'a0000000-0000-0000-0000-000000000020', 'a0000000-0000-0000-0000-000000000070', '2026-02-28', '2026-02-28', 'void');
insert into payments (invoice_id, amount_cents, paid_on, method) values ('a0000000-0000-0000-0000-000000000090', 20000, '2026-12-02', 'etransfer');
insert into expenses (date, amount_cents, project_id) values ('2026-12-03', 1500, 'a0000000-0000-0000-0000-000000000060');
insert into generated_content (kind, content, lead_id) values ('email', 'Hello', 'a0000000-0000-0000-0000-000000000010');
`)
const dumpSql = `select jsonb_build_object(${TABLES.map((t) => `'${t}', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from public.${t} x)`).join(', ')}) as d`
const exported = (await A.query(dumpSql)).rows[0].d
const backup = { format: 'website-crm-backup', version: 1, exported_at: new Date().toISOString(), tables: exported }
const total = TABLES.reduce((a, t) => a + exported[t].length, 0)
check('source has rows in every table', TABLES.every((t) => exported[t].length > 0), `(${total} rows)`)

const restore = async (db, b) => {
  try { const r = await db.query('select public.restore_backup($1::jsonb) as r', [JSON.stringify(b)]); return { ok: true, r: r.rows[0].r } }
  catch (e) { return { ok: false, err: e.message } }
}

// ---- Refusals ----
const B = await freshDb()
await B.exec(as(OWNER, 'aal2') + `insert into settings (data) values ('{"old":true}');`)
await B.exec('reset role;' + as(OWNER, 'aal1'))
let r = await restore(B, backup); check('aal1 (password only) is refused', !r.ok && /two-factor/.test(r.err), r.err)
await B.exec('reset role;' + as(OTHER, 'aal2'))
r = await restore(B, backup); check('non-owner is refused', !r.ok && /owner/.test(r.err), r.err)
await B.exec('reset role;')
r = await B.query("select has_function_privilege('anon', 'public.restore_backup(jsonb)', 'execute') as x"); check('anon cannot execute', r.rows[0].x === false)
await B.exec(as(OWNER, 'aal2'))
r = await restore(B, { tables: {} }); check('wrong format refused', !r.ok && /Not a Website CRM/.test(r.err), r.err)
r = await restore(B, { ...backup, tables: { ...exported, leads: [{ business_name: 'No id' }] } }); check('row without id refused', !r.ok && /without an id/.test(r.err), r.err)

// Atomic: a payment pointing at a missing invoice fails the whole restore
r = await restore(B, { ...backup, tables: { ...exported, payments: [...exported.payments, { id: 'b0000000-0000-0000-0000-000000000001', invoice_id: 'b0000000-0000-0000-0000-0000000000ff', amount_cents: 100, paid_on: '2026-12-01' }] } })
check('bad row fails the restore', !r.ok, r.err)
let c = (await B.query('select (select count(*) from leads)::int l, (select data from settings) s')).rows[0]
check('...and nothing was changed (all or nothing)', c.l === 0 && c.s.old === true)

// ---- Successful restore, owner overridden even if the file says otherwise ----
const tampered = { ...backup, tables: { ...exported, leads: exported.leads.map((l) => ({ ...l, owner_id: OTHER, unknown_future_field: 1 })) } }
r = await restore(B, tampered)
check('restore succeeds', r.ok, JSON.stringify(r.r ?? r.err))
const after = (await B.query(dumpSql)).rows[0].d
const strip = (rows) => rows.map(({ updated_at, ...x }) => x)
for (const t of TABLES) check(`${t}: identical rows`, JSON.stringify(strip(after[t])) === JSON.stringify(strip(exported[t])), `${after[t].length}/${exported[t].length}`)
c = (await B.query(`select count(*)::int n from leads where owner_id <> '${OWNER}'`)).rows[0]
check('owner_id always the caller', c.n === 0)
c = (await B.query(`select client_id from leads`)).rows[0]
check('lead ↔ client link restored', c.client_id === 'a0000000-0000-0000-0000-000000000020')

// Issued invoice still protected after restore
r = await B.query(`update invoices set items = '[]' where number = 'INV-1'`).then(() => 'updated', (e) => e.message)
check('restored issued invoice is still immutable', r !== 'updated', r)

// Second restore into the now non-empty DB is refused
r = await restore(B, backup); check('restore into non-empty database refused', !r.ok && /already has data/.test(r.err), r.err)

// Minimal / older backup: missing columns take DB defaults
const C = await freshDb(); await C.exec(as(OWNER, 'aal2'))
r = await restore(C, { format: 'website-crm-backup', version: 1, tables: { leads: [{ id: 'c0000000-0000-0000-0000-000000000001', business_name: 'Minimal Example' }] } })
c = (await C.query('select stage, created_at is not null as has_created from leads')).rows[0]
check('missing columns get database defaults', r.ok && c && c.has_created, JSON.stringify(r.err ?? c))

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
