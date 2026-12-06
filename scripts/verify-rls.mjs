// Live check of the Supabase security rules (RLS + storage) — run: npm run verify:rls
//
// Reads VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from .env.local, then tests as:
//   1. a signed-out visitor (anon key only)
//   2. optionally, a signed-in NON-owner test user (you are prompted for its email + password; input is hidden
//      and never written anywhere). Create that user in the Supabase dashboard first and delete it afterwards.
//
// Every check must PASS before you enter real data. The script never reads, updates or deletes the owner's data:
// it only tries to SELECT (must see nothing) and INSERT (must be refused).
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const TABLES = [
  'app_owner', 'settings', 'clients', 'leads', 'activities', 'tasks', 'events', 'consultations', 'demos',
  'pricing_records', 'projects', 'client_services', 'domains', 'quotes', 'invoices', 'payments', 'expenses',
  'generated_content', 'integration_secrets',
]
const BUCKET = 'private-files'

function loadEnv() {
  const env = { ...process.env }
  for (const f of ['.env.local', '.env']) {
    if (!existsSync(f)) continue
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
  return env
}

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s) }
    }
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()) })
  })
}

let failures = 0, warnings = 0
const pass = (msg) => console.log(`  PASS  ${msg}`)
const fail = (msg) => { failures++; console.log(`  FAIL  ${msg}`) }
const warn = (msg) => { warnings++; console.log(`  ????  ${msg}`) }
const denied = (e) => e && (e.code === '42501' || /permission denied|row-level security|not allowed|unauthori[sz]ed/i.test(e.message ?? ''))

async function checkAs(label, sb, uid) {
  console.log(`\n== ${label} ==`)

  const { data: owner, error: ownerErr } = await sb.rpc('is_owner')
  if (owner === false) pass('is_owner() is false')
  else if (ownerErr && denied(ownerErr)) pass('is_owner() call refused')
  else if (ownerErr) warn(`is_owner() unexpected error (${ownerErr.code}: ${ownerErr.message})`)
  else fail('is_owner() returned true — this account is treated as the owner!')

  for (const t of TABLES) {
    const { data, error } = await sb.from(t).select('*').limit(5)
    if (error) {
      if (denied(error) || error.code === 'PGRST205' || error.code === '42P01') pass(`${t}: read refused`)
      else warn(`${t}: read returned an unexpected error (${error.code}: ${error.message})`)
    } else if (data.length === 0) pass(`${t}: read returns no rows`)
    else fail(`${t}: read returned ${data.length} row(s) — DATA IS EXPOSED`)

    // An empty insert: RLS is checked before NOT NULL constraints in Postgres, so a correct setup answers 42501.
    const { error: insErr } = await sb.from(t).insert({})
    if (!insErr) fail(`${t}: insert was ACCEPTED — a junk row may have been created; delete it in the dashboard`)
    else if (denied(insErr)) pass(`${t}: insert refused`)
    else warn(`${t}: insert failed for another reason (${insErr.code}: ${insErr.message}) — check manually`)
  }

  const { data: files, error: listErr } = await sb.storage.from(BUCKET).list(uid ?? '', { limit: 5 })
  if (listErr && !denied(listErr)) warn(`storage: list unexpected error (${listErr.message})`)
  else if (listErr || files.length === 0) pass(`storage: listing ${BUCKET} shows nothing`)
  else fail(`storage: listing ${BUCKET} returned ${files.length} item(s)`)

  const path = `${uid ?? 'anon'}/rls-check-${Date.now()}.txt`
  const { error: upErr } = await sb.storage.from(BUCKET).upload(path, new Blob(['rls check']), { contentType: 'text/plain' })
  if (upErr && denied(upErr)) pass('storage: upload refused')
  else if (upErr) warn(`storage: upload failed for another reason (${upErr.message}) — check manually`)
  else fail(`storage: upload ACCEPTED at ${path} — delete it in the dashboard`)
}

const env = loadEnv()
const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_ANON_KEY
if (!url || !key || url.includes('YOUR-PROJECT-REF')) {
  console.error('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local first (see docs/INSTALLATION.md).')
  process.exit(2)
}
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
console.log(`Checking ${new URL(url).host}`)
try {
  const r = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
} catch (e) {
  console.error(`Cannot reach the Supabase project (${e.message}). Is it paused, or is the URL/key wrong?`)
  process.exit(2)
}

await checkAs('Signed-out visitor (anon key)', createClient(url, key, opts))

const email = await ask('\nNon-owner TEST user email (leave blank to skip): ')
if (email) {
  const password = await ask('Password (hidden): ', true)
  const sb = createClient(url, key, opts)
  const { data, error } = await sb.auth.signInWithPassword({ email, password })
  if (error) { console.error(`Could not sign in as the test user: ${error.message}`); failures++ }
  else {
    await checkAs(`Signed-in non-owner (${email})`, sb, data.user.id)
    await sb.auth.signOut()
  }
} else {
  warn('Non-owner test skipped — run again with a test user before entering real data')
}

console.log(`\n${failures ? 'FAILED' : 'OK'}: ${failures} failure(s), ${warnings} item(s) to check manually.`)
process.exit(failures ? 1 : 0)
