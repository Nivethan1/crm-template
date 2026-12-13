// End-to-end business workflow on the LOCAL adapter with synthetic data only:
// lead → outreach → consultation → pricing → quote → client → invoice → payments → recurring service.
// Guarded: it refuses to run if the app would talk to Supabase, so it can never touch real records.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import type { Lead, Quote, Invoice } from './types'

class MemoryStorage {
  private m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
}

let mod: {
  db: typeof import('./db')['db']; MODE: string
  wf: typeof import('./workflows'); fin: typeof import('./finance'); auto: typeof import('./automation')
  pricing: typeof import('./pricing'); leads: typeof import('./leads'); gen: typeof import('./generators')
  money: typeof import('./money'); S: typeof import('./settings')['DEFAULT_SETTINGS']; dates: typeof import('./dates')
}

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
  ;(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage()
  const dbm = await import('./db')
  mod = {
    db: dbm.db, MODE: dbm.MODE,
    wf: await import('./workflows'), fin: await import('./finance'), auto: await import('./automation'),
    pricing: await import('./pricing'), leads: await import('./leads'), gen: await import('./generators'),
    money: await import('./money'), S: (await import('./settings')).DEFAULT_SETTINGS, dates: await import('./dates'),
  }
})

describe('end-to-end business workflow (synthetic, local mode)', () => {
  it('never runs against the cloud database', () => {
    expect(mod.MODE).toBe('local')
  })

  it('lead → outreach → consultation → pricing → quote → client → invoice → payment → recurring', async () => {
    const { db, wf, fin, auto, pricing, leads, gen, money, dates } = mod
    const S = { ...mod.S, payment_email: 'owner@example.com' }
    const today = dates.today()

    // 1. Lead creation (+ duplicate detection, scoring)
    const lead = await db.insert('leads', {
      ...leads.blankLead('Maple Test Bakery'), contact_name: 'Pat Example', email: 'pat@example.com', phone: '555-555-0142',
      website_condition: 'none', industry: 'Bakery', location: 'Springfield', consent_basis: 'implied_published',
    }) as Lead
    expect(leads.findDuplicates({ business_name: 'Maple Test Bakery', phone: '(555) 555-0142' }, [lead]).length).toBe(1)
    expect(leads.scoreLead(lead, S.scoring).total).toBeGreaterThan(0)

    // 2. Outreach: an "interested" call creates follow-up work; email allowed only with a consent basis
    expect(auto.tasksForCallOutcome(lead, 'interested', S).length).toBeGreaterThan(0)
    expect(auto.canEmailLead(lead)).toBe(true)
    expect(auto.canEmailLead({ ...lead, do_not_contact: true })).toBe(false)

    // 3. Consultation → rule-based pricing recommendation inside the private benchmark
    const consult = { pages: [{ name: 'Home', qty: 1 }, { name: 'About', qty: 1 }, { name: 'Services', qty: 1 }, { name: 'Contact', qty: 1 }], features: ['contact_form'], content_by: 'client' as const, revisions: 'normal' as const }
    const rec = pricing.recommendPrice(consult, S)
    expect(rec.category).toBe('standard')
    expect(rec.recommended).toBeGreaterThanOrEqual(120000)
    expect(rec.recommended).toBeLessThanOrEqual(200000)

    // 4. Quote: negotiated $1,500 one-time + Essential $49/mo shown separately
    const quote = await db.insert('quotes', {
      number: fin.nextNumber(S.numbering.quote_prefix, []), lead_id: lead.id, title: 'Website for Maple Test Bakery', status: 'accepted',
      issue_date: today, expiry_date: dates.addDaysStr(today, 14), discount_cents: 0, tax_rate_bp: 0,
      items: [
        { description: 'Website development', kind: 'one_time', qty: 1, unit_cents: 150000 },
        { description: 'Essential plan', kind: 'recurring', qty: 1, unit_cents: 4900, period: 'month' },
      ],
      recipient: { business_name: lead.business_name, contact_name: lead.contact_name, email: lead.email, phone: lead.phone, address: null },
    }) as Quote
    const qt = money.computeTotals(quote.items, 0, 0)
    expect(qt.totalDueNow).toBe(150000) // recurring never folded into the amount due now
    expect(qt.recurringMonthly).toBe(4900)
    const email = gen.renderTemplate('{{quote_summary}}', gen.emailVars(S, { lead, quote }))
    expect(email).toContain('$1,500.00')
    expect(email).not.toMatch(/hourly|benchmark|\$60/i) // no internal data in customer text

    // 5. Client conversion (idempotent)
    const opts = { createProject: true, projectTitle: 'Bakery website', agreedPrice: 150000, packageKey: 'essential', monthlyPrice: 4900, billingFrequency: 'monthly' as const, serviceStart: today, onboardingTasks: true, createInvoice: false }
    const client = await wf.convertLead(lead, S, opts)
    const again = await wf.convertLead({ ...lead, client_id: client.id, stage: 'Closed Won' }, S, opts)
    expect(again.id).toBe(client.id)
    expect((await db.list('clients')).length).toBe(1)
    expect((await db.list('projects')).length).toBe(1)
    expect((await db.list('client_services')).length).toBe(1)

    // 6. Invoice from quote: only the one-time item, never a duplicate
    const inv = await wf.invoiceFromQuote(S, { ...quote, client_id: client.id }, client)
    const inv2 = await wf.invoiceFromQuote(S, { ...quote, client_id: client.id }, client)
    expect(inv2.id).toBe(inv.id)
    expect(inv.items.map((i) => i.kind)).toEqual(['one_time'])
    expect(inv.payment_instructions).toContain('owner@example.com')
    const sent = await db.update('invoices', inv.id, { status: 'sent' }) as Invoice
    await expect(db.update('invoices', inv.id, { items: [{ description: 'x', kind: 'one_time', qty: 1, unit_cents: 1 }] })).rejects.toThrow(/cannot be edited/)

    // 7. Payments: partial → paid, balance derived (never stored)
    await db.insert('payments', { invoice_id: inv.id, amount_cents: 60000, paid_on: today, method: 'etransfer' })
    let pays = await db.list('payments')
    expect(fin.invoiceStatus(sent, pays, today)).toBe('partially_paid')
    expect(fin.balance(sent, pays)).toBe(90000)
    await db.insert('payments', { invoice_id: inv.id, amount_cents: 90000, paid_on: today, method: 'etransfer' })
    pays = await db.list('payments')
    expect(fin.invoiceStatus(sent, pays, today)).toBe('paid')
    expect(fin.balance(sent, pays)).toBe(0)
    await expect(db.remove('invoices', inv.id)).rejects.toThrow(/Void it instead/)

    // 8. Recurring service: MRR/ARR and idempotent monthly drafts (never sent)
    const services = await db.list('client_services')
    expect(fin.computeMRR(services)).toBe(4900)
    expect(fin.computeMRR(services) * 12).toBe(58800)
    const n1 = await wf.prepareRecurringDrafts(S, services, [client], await db.list('invoices'), 7)
    const n2 = await wf.prepareRecurringDrafts(S, await db.list('client_services'), [client], await db.list('invoices'), 7)
    expect(n1).toBe(1)
    expect(n2).toBe(0)
    const recurring = (await db.list('invoices')).filter((i) => i.client_service_id)
    expect(recurring.length).toBe(1)
    expect(recurring[0].status).toBe('draft')
    expect(fin.invoiceTotal(recurring[0])).toBe(4900)

    // 9. Cash collected vs projected: only recorded payments count as collected
    const collected = (await db.list('payments')).reduce((a, p) => a + p.amount_cents, 0)
    expect(collected).toBe(150000)
  })
})

describe('financial edge cases', () => {
  it('rounding: per-line rounding, 13% tax and discounts never exceed the subtotal', () => {
    const { money } = mod
    const t = money.computeTotals([{ description: 'a', kind: 'one_time', qty: 3, unit_cents: 3333 }], 0, 1300)
    expect(t.subtotalDueNow).toBe(9999)
    expect(t.tax).toBe(1300) // 1299.87 → 1300
    expect(t.totalDueNow).toBe(11299)
    expect(money.computeTotals([{ description: 'a', kind: 'one_time', qty: 1, unit_cents: 5000 }], 9999).totalDueNow).toBe(0)
    expect(money.computeTotals([{ description: 'a', kind: 'one_time', qty: 1, unit_cents: 5000 }], -500).discount).toBe(0)
  })
  it('void invoices owe nothing and free their billing period for a corrected one', () => {
    const { fin } = mod
    const base = { id: 'v1', number: 'INV-1', client_id: 'c', items: [{ description: 'x', kind: 'recurring' as const, qty: 1, unit_cents: 4900 }], discount_cents: 0, tax_rate_bp: 0, client_service_id: 's1', period_start: '2026-01-01', due_date: '2026-01-15' } as unknown as Invoice
    expect(fin.balance({ ...base, status: 'void' }, [])).toBe(0)
    const svc = { id: 's1', status: 'active', next_billing_date: '2026-01-01', billing_frequency: 'monthly', monthly_price_cents: 4900 } as never
    expect(fin.duePeriods(svc, [{ ...base, status: 'void' }], '2026-01-10')).toEqual(['2026-01-01'])
    expect(fin.duePeriods(svc, [{ ...base, status: 'sent' }], '2026-01-10')).toEqual([])
  })
  it('cancelled or paused services are not counted in MRR', () => {
    const { fin } = mod
    const s = (status: string, c: number) => ({ status, monthly_price_cents: c }) as never
    expect(fin.computeMRR([s('active', 1500), s('paused', 12900), s('cancelled', 4900), s('active', 4900)])).toBe(6400)
  })
  it('overpayment shows as paid with zero balance (never negative)', () => {
    const { fin } = mod
    const inv = { id: 'o1', status: 'sent', items: [{ description: 'x', kind: 'one_time', qty: 1, unit_cents: 1000 }], discount_cents: 0, tax_rate_bp: 0, due_date: '2026-01-01' } as unknown as Invoice
    const pays = [{ invoice_id: 'o1', amount_cents: 1500 }] as never
    expect(fin.invoiceStatus(inv, pays, '2026-02-01')).toBe('paid')
    expect(fin.balance(inv, pays)).toBe(0)
  })
  it('accepting a quote is safe to retry: refresh, second click or two clicks at once', async () => {
    const { db, wf, leads, S, dates } = mod
    const lead = await db.insert('leads', { ...leads.blankLead('Retry Test Florist'), email: 'retry@example.com', phone: '555-555-0177', stage: 'Quote Sent' }) as Lead
    // Same options the quote "Accept" button uses: the monthly plan waits (paused) until launch.
    const opts = { createProject: true, projectTitle: 'Website for Retry Test Florist', agreedPrice: 120000, packageKey: 'essential', monthlyPrice: 4900, billingFrequency: 'monthly' as const, serviceStart: dates.today(), serviceAtLaunch: true, onboardingTasks: true, createInvoice: false }
    const [a, b] = await Promise.all([wf.convertLead(lead, S, opts), wf.convertLead(lead, S, opts)]) // double click
    const c = await wf.convertLead({ ...lead, client_id: a.id, stage: 'Closed Won' }, S, opts) // retry after a refresh
    expect(b.id).toBe(a.id)
    expect(c.id).toBe(a.id)
    const mine = <T extends { client_id: string | null }>(rows: T[]) => rows.filter((r) => r.client_id === a.id)
    expect((await db.list('clients')).filter((x) => x.lead_id === lead.id)).toHaveLength(1)
    expect(mine(await db.list('projects'))).toHaveLength(1)
    const services = mine(await db.list('client_services'))
    expect(services).toHaveLength(1)
    expect(services[0].status).toBe('paused')
    expect(mine(await db.list('tasks')).filter((t) => t.dedupe_key?.startsWith('onboard:'))).toHaveLength(5)
  })
})
