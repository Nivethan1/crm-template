// Demo Mode: first-visit load, reset, and that the sample data is coherent and entirely fictional.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import type { RowMap, TableName } from './types'

class MemoryStorage {
  private m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  keys() { return [...this.m.keys()] }
}

let storage: MemoryStorage
let demo: typeof import('./demo')
let db: typeof import('./db')
let fin: typeof import('./finance')
let auto: typeof import('./automation')

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
  storage = new MemoryStorage()
  ;(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = storage
  db = await import('./db')
  demo = await import('./demo')
  fin = await import('./finance')
  auto = await import('./automation')
})
beforeEach(() => storage.clear())

const T0 = '2026-06-15'

describe('demo mode', () => {
  it('only ever runs without a backend', () => {
    expect(db.MODE).toBe('local')
  })

  it('loads the demo data on the first visit only', async () => {
    expect(demo.ensureDemoData()).toBe(true)
    expect((await db.db.list('leads')).length).toBeGreaterThan(5)
    await db.db.insert('leads', { business_name: 'My own test lead' })
    const n = (await db.db.list('leads')).length
    expect(demo.ensureDemoData()).toBe(false) // a second visit keeps the visitor's changes
    expect((await db.db.list('leads')).length).toBe(n)
  })

  it('reloads when the demo dataset version changes', () => {
    demo.ensureDemoData()
    storage.setItem(demo.DEMO_FLAG, '0')
    expect(demo.ensureDemoData()).toBe(true)
  })

  it('reset replaces every change with a fresh copy', async () => {
    demo.resetDemoData(T0)
    const before = (await db.db.list('leads')).length
    await db.db.insert('leads', { business_name: 'Added by a visitor' })
    const first = (await db.db.list('leads'))[0]
    await db.db.update('leads', first.id, { business_name: 'Renamed' })
    await db.db.remove('clients', (await db.db.list('clients')).find((c) => !c.lead_id)?.id ?? 'none')
    demo.resetDemoData(T0)
    const after = await db.db.list('leads')
    expect(after.length).toBe(before)
    expect(after.some((l) => l.business_name === 'Added by a visitor' || l.business_name === 'Renamed')).toBe(false)
    expect(storage.getItem(demo.DEMO_FLAG)).toBe(String(demo.DEMO_VERSION))
  })

  it('reset also clears tables the demo leaves empty', async () => {
    demo.resetDemoData(T0)
    await db.db.insert('generated_content', { kind: 'email', content: 'draft' })
    demo.resetDemoData(T0)
    expect(await db.db.list('generated_content')).toEqual([])
  })
})

describe('demo data', () => {
  const data = () => demo.buildDemoData(T0)

  it('covers the whole workflow: lead → pipeline → pricing → quote → client → invoice → payment', () => {
    const d = data()
    const stages = new Set(d.leads.map((l) => l.stage))
    for (const s of ['New Lead', 'Interested', 'Demo Sent', 'Quote Sent', 'Closed Won', 'Closed Lost']) expect(stages).toContain(s)
    expect(d.pricing_records.length).toBeGreaterThan(0)
    expect(d.quotes.some((q) => q.status === 'sent')).toBe(true)
    expect(d.clients.length).toBeGreaterThan(0)
    const statuses = d.invoices.map((i) => fin.invoiceStatus(i, d.payments, T0))
    expect(statuses).toContain('paid')
    expect(statuses).toContain('overdue') // partly paid, past due
    expect(statuses).toContain('sent')
    expect(fin.computeMRR(d.client_services)).toBeGreaterThan(0)
  })

  it('every reference points at a record that exists', () => {
    const d = data()
    const ids = (t: TableName) => new Set((d[t] as { id: string }[]).map((r) => r.id))
    const leads = ids('leads'), clients = ids('clients'), invoices = ids('invoices')
    const ok = (set: Set<string>, v: string | null | undefined) => v == null || set.has(v)
    for (const c of d.clients) expect(ok(leads, c.lead_id)).toBe(true)
    for (const l of d.leads) expect(ok(clients, l.client_id)).toBe(true)
    for (const p of d.payments) { expect(invoices.has(p.invoice_id)).toBe(true); expect(ok(clients, p.client_id)).toBe(true) }
    for (const t of ['invoices', 'quotes', 'projects', 'client_services', 'domains'] as const)
      for (const r of d[t] as { client_id: string | null }[]) expect(ok(clients, r.client_id)).toBe(true)
    for (const t of ['activities', 'tasks', 'events', 'demos', 'consultations', 'pricing_records'] as const)
      for (const r of d[t] as { lead_id: string | null }[]) expect(ok(leads, r.lead_id)).toBe(true)
    const all = Object.values(d).flat() as { id: string }[]
    expect(new Set(all.map((r) => r.id)).size).toBe(all.length)
  })

  it('respects the same constraints as the database', () => {
    const d = data()
    const numbers = [...d.quotes, ...d.invoices].map((x) => x.number)
    expect(new Set(numbers).size).toBe(numbers.length)
    for (const r of [...d.invoices, ...d.quotes, ...d.payments, ...d.expenses, ...d.client_services] as unknown as Record<string, unknown>[])
      for (const [k, v] of Object.entries(r)) if (k.endsWith('_cents') && v != null) expect(Number.isInteger(v)).toBe(true)
    for (const inv of d.invoices) expect(['draft', 'sent', 'void']).toContain(inv.status) // paid/overdue are derived, never stored
  })

  it('automation runs cleanly on the demo data and finds work to do', () => {
    const d = data()
    const out = auto.reconcile({ settings: d.settings[0].data, leads: d.leads, clients: d.clients, tasks: d.tasks, demos: d.demos, domains: d.domains, invoices: d.invoices, payments: d.payments, services: d.client_services, quotes: d.quotes, projects: d.projects, expenses: d.expenses, on: T0 })
    expect(out.create.length).toBeGreaterThan(0)
    expect(out.expireQuotes).toEqual([])
  })

  it('is fictional: reserved phone numbers and example.com addresses only', () => {
    const d = data()
    const text = JSON.stringify(d)
    for (const m of text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) ?? []) expect(m).toMatch(/@([\w-]+\.)*example\.com$/)
    for (const m of text.match(/https?:\/\/[^\s"']+/g) ?? []) expect(m).toMatch(/^https:\/\/([\w-]+\.)*example\.com(\/|$)/)
    for (const l of [...d.leads, ...d.clients] as { phone: string | null }[]) if (l.phone) expect(l.phone).toMatch(/^555-01\d\d$/)
    const s: RowMap['settings']['data'] = d.settings[0].data
    expect(s.business_phone).toMatch(/^555-01\d\d$/)
  })

  it('dates follow "today", so the demo never looks stale', () => {
    const a = demo.buildDemoData('2026-06-15'), b = demo.buildDemoData('2027-01-10')
    expect(a.invoices[0].issue_date < '2026-06-15').toBe(true)
    expect(b.invoices[0].issue_date > '2026-06-15').toBe(true)
    expect(b.invoices[0].number).toMatch(/^INV-2027-/)
  })
})
