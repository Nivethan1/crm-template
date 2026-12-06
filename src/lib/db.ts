import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { RowMap, TableName } from './types'
import { resolveBackend } from './config'

// Two interchangeable storage back-ends with the same tiny API:
//  * Supabase (production): PostgreSQL + Row Level Security, owner-only.
//  * Local / Demo Mode (no credentials configured): browser localStorage with fictional sample data. No network calls.
// The local adapter mirrors the important database constraints so behaviour matches.

const backend = resolveBackend(import.meta.env.VITE_SUPABASE_URL as string | undefined, import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)

export const supabase: SupabaseClient | null =
  backend ? createClient(backend.url, backend.anonKey, { auth: { persistSession: true, autoRefreshToken: true } }) : null

/** 'local' is Demo Mode: everything stays in this browser. */
export const MODE: 'supabase' | 'local' = supabase ? 'supabase' : 'local'
export const IS_DEMO = MODE === 'local'

type Row<T extends TableName> = RowMap[T]
export type NewRow<T extends TableName> = Partial<Omit<Row<T>, 'id' | 'created_at' | 'updated_at'>> & { id?: string }

export interface Adapter {
  list<T extends TableName>(t: T): Promise<Row<T>[]>
  insert<T extends TableName>(t: T, row: NewRow<T>): Promise<Row<T>>
  insertMany<T extends TableName>(t: T, rows: NewRow<T>[]): Promise<Row<T>[]>
  update<T extends TableName>(t: T, id: string, patch: Partial<Row<T>>): Promise<Row<T>>
  remove(t: TableName, id: string): Promise<void>
}

function clean(row: Record<string, any>) {
  const r = { ...row }
  delete r.created_at; delete r.updated_at; delete r.owner_id
  return r
}

function friendly(e: { message: string; code?: string }): Error {
  if (e.code === '23505') return new Error('Duplicate record: ' + e.message)
  if (e.code === '42501' || /row-level security/i.test(e.message)) return new Error('Not authorized. Please sign in as the owner.')
  if (e.code === '23503') return new Error('This record is still referenced by other records (e.g. invoices or payments) and cannot be removed.')
  return new Error(e.message)
}

const supabaseAdapter = (sb: SupabaseClient): Adapter => ({
  async list(t) {
    const out: any[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(t).select('*').order('created_at', { ascending: true }).range(from, from + 999)
      if (error) throw friendly(error)
      out.push(...(data ?? []))
      if (!data || data.length < 1000) break
    }
    return out
  },
  async insert(t, row) {
    const { data, error } = await sb.from(t).insert(clean(row)).select().single()
    if (error) throw friendly(error)
    return data
  },
  async insertMany(t, rows) {
    if (!rows.length) return []
    const out: any[] = []
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error } = await sb.from(t).insert(rows.slice(i, i + 500).map(clean)).select()
      if (error) throw friendly(error)
      out.push(...(data ?? []))
    }
    return out
  },
  async update(t, id, patch) {
    const { data, error } = await sb.from(t).update(clean(patch as any)).eq('id', id).select().single()
    if (error) throw friendly(error)
    return data
  },
  async remove(t, id) {
    const { error } = await sb.from(t).delete().eq('id', id)
    if (error) throw friendly(error)
  },
})

// ---------------- Local adapter ----------------
const LS = (t: string) => `wcrm:${t}`
function read(t: string): any[] { try { return JSON.parse(localStorage.getItem(LS(t)) ?? '[]') } catch { return [] } }
function write(t: string, rows: any[]) { localStorage.setItem(LS(t), JSON.stringify(rows)) }
/** Demo Mode only: replace a whole local table (used to load and reset the fictional demo data). */
export function replaceLocalTable(t: TableName, rows: unknown[]) {
  if (MODE !== 'local') throw new Error('Only available in Demo Mode.')
  write(t, rows)
}

function checkConstraints(t: TableName, row: any, all: any[]) {
  const others = all.filter((r) => r.id !== row.id)
  const dup = (msg: string) => { throw new Error('Duplicate record: ' + msg) }
  if (t === 'tasks' && row.dedupe_key && others.some((r) => r.dedupe_key === row.dedupe_key)) dup('task already exists')
  if ((t === 'quotes' || t === 'invoices') && others.some((r) => r.number === row.number)) dup(`number ${row.number} already used`)
  if (t === 'clients' && row.lead_id && others.some((r) => r.lead_id === row.lead_id)) dup('a client already exists for this lead')
  if (t === 'invoices' && row.client_service_id && row.status !== 'void' &&
    others.some((r) => r.client_service_id === row.client_service_id && r.period_start === row.period_start && r.status !== 'void')) dup('invoice for this service period already exists')
  if (t === 'leads' && !String(row.business_name ?? '').trim()) throw new Error('Business name is required')
}

const localAdapter: Adapter = {
  async list(t) { return read(t) },
  async insert(t, row) {
    const all = read(t)
    const now = new Date().toISOString()
    const r = { ...clean(row), id: row.id ?? crypto.randomUUID(), created_at: now, updated_at: now }
    checkConstraints(t, r, all)
    all.push(r); write(t, all)
    return r as any
  },
  async insertMany(t, rows) {
    const out = []
    for (const r of rows) out.push(await localAdapter.insert(t, r))
    return out
  },
  async update(t, id, patch) {
    const all = read(t)
    const i = all.findIndex((r) => r.id === id)
    if (i < 0) throw new Error('Record not found')
    const old = all[i]
    if (t === 'invoices' && (old.status === 'sent' || old.status === 'void')) {
      const p = patch as any
      for (const k of ['items', 'discount_cents', 'tax_rate_bp', 'number', 'recipient'])
        if (k in p && JSON.stringify(p[k]) !== JSON.stringify(old[k])) throw new Error('Issued invoices cannot be edited. Void it and issue a corrected invoice.')
      if (old.status === 'void' && p.status && p.status !== 'void') throw new Error('A void invoice cannot be reopened.')
    }
    const r = { ...old, ...clean(patch as any), id, updated_at: new Date().toISOString() }
    checkConstraints(t, r, all)
    all[i] = r; write(t, all)
    return r
  },
  async remove(t, id) {
    if (t === 'invoices' && read('payments').some((p) => p.invoice_id === id)) throw new Error('This invoice has payments and cannot be deleted. Void it instead.')
    if (t === 'clients' && (read('invoices').some((p) => p.client_id === id) || read('projects').some((p) => p.client_id === id)))
      throw new Error('This client has invoices or projects and cannot be deleted. Archive it instead.')
    write(t, read(t).filter((r) => r.id !== id))
    // emulate ON DELETE CASCADE / SET NULL for the common relations
    if (t === 'leads') {
      for (const c of ['activities', 'tasks', 'demos']) write(c, read(c).filter((r) => r.lead_id !== id))
      for (const c of ['consultations', 'quotes', 'events', 'pricing_records', 'generated_content', 'clients'])
        write(c, read(c).map((r) => (r.lead_id === id ? { ...r, lead_id: null } : r)))
    }
  },
}

export const db: Adapter = supabase ? supabaseAdapter(supabase) : localAdapter

export const ALL_TABLES: TableName[] = [
  'settings', 'leads', 'clients', 'activities', 'tasks', 'events', 'demos', 'consultations', 'pricing_records', 'projects',
  'client_services', 'domains', 'quotes', 'invoices', 'payments', 'expenses', 'generated_content',
]

export async function uploadPrivateFile(file: File): Promise<string> {
  if (!supabase) throw new Error('File attachments require Supabase storage (not available in local mode).')
  const { data: u } = await supabase.auth.getUser()
  if (!u.user) throw new Error('Not signed in')
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100)
  const path = `${u.user.id}/${Date.now()}-${safeName}`
  const { error } = await supabase.storage.from('private-files').upload(path, file, { upsert: false })
  if (error) throw new Error(error.message)
  return path
}

export async function signedFileUrl(path: string): Promise<string> {
  if (!supabase) throw new Error('Not available in local mode')
  const { data, error } = await supabase.storage.from('private-files').createSignedUrl(path, 60)
  if (error) throw new Error(error.message)
  return data.signedUrl
}
