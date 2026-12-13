import { describe, it, expect } from 'vitest'
import { toCents, fromCents, computeTotals, applyBasisPoints, type LineItem } from './money'
import { recommendPrice, identifyCategory, firstYearRevenue, internalCost, findComparables } from './pricing'
import { DEFAULT_SETTINGS, withDefaults } from './settings'
import { scoreLead, callResponse, findDuplicates, norm, mergeLeadFields, blankLead } from './leads'
import { safeCell, guessMapping, rowToLead } from './spreadsheet'
import { billingDay, addBillingMonths, computeMRR, invoiceStatus, balance, duePeriods, nextNumber, paymentBoard, issueDates, reminderTemplateFor, taxThresholdTracker } from './finance'
import { buildReaddyPromptWithinLimit, READDY_HARD_LIMIT, parseExternalAI, templateAvailable, renderTemplate, emailVars, buildReaddyPrompt } from './generators'
import { reconcile, tasksForCallOutcome, task, chaseStage, unansweredStreak, canEmailLead } from './automation'
import { periodLabel } from './workflows'
import { pdfSafe } from './pdf'
import { addBusinessDays, localToIso, dayOf, setTimeZone } from './dates'
import type { Lead, Invoice, Payment, ClientService, Demo, PricingRecord, Task, Project, Client, Expense, Quote } from './types'

// Fictional owner; DST-sensitive tests run in a zone with daylight saving time.
const S = { ...DEFAULT_SETTINGS, owner_name: 'Alex' }
setTimeZone('America/New_York')
const ts = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const lead = (p: Partial<Lead> = {}): Lead => ({ ...blankLead('Test Co'), id: 'l1', ...ts, ...p })

describe('money', () => {
  it('parses and formats cents exactly', () => {
    expect(toCents('$1,234.5')).toBe(123450)
    expect(toCents('0.1')).toBe(10)
    expect(toCents('19.99')).toBe(1999)
    expect(toCents('abc')).toBeNull()
    expect(fromCents(123405)).toBe('1234.05')
  })
  it('applies tax in basis points with rounding', () => {
    expect(applyBasisPoints(40000, 1300)).toBe(5200)
    expect(applyBasisPoints(1999, 1300)).toBe(260) // 259.87 -> 260
  })
  it('keeps recurring fees separate from amount due now on quotes', () => {
    const items: LineItem[] = [
      { description: 'Website', kind: 'one_time', qty: 1, unit_cents: 40000 },
      { description: 'Essential', kind: 'recurring', qty: 1, unit_cents: 2000 },
      { description: 'Domain', kind: 'domain', qty: 1, unit_cents: 2500 },
    ]
    const t = computeTotals(items, 5000, 0)
    expect(t.oneTime).toBe(40000)
    expect(t.recurringMonthly).toBe(2000)
    expect(t.subtotalDueNow).toBe(42500)
    expect(t.totalDueNow).toBe(37500)
  })
  it('discount cannot exceed subtotal', () => {
    const t = computeTotals([{ description: 'x', kind: 'one_time', qty: 1, unit_cents: 1000 }], 5000, 1300)
    expect(t.totalDueNow).toBe(0)
  })
})

describe('pricing engine', () => {
  it('identifies categories', () => {
    expect(identifyCategory({ build_type: ['landing'] }).key).toBe('landing')
    expect(identifyCategory({ pages: [{ name: 'Home', qty: 1 }, { name: 'About', qty: 1 }, { name: 'Services', qty: 1 }, { name: 'Contact', qty: 1 }] }).key).toBe('standard')
    expect(identifyCategory({ features: ['booking'], pages: [{ name: 'Home', qty: 1 }] }).key).toBe('booking')
    expect(identifyCategory({ build_type: ['redesign'] }).key).toBe('redesign')
    expect(identifyCategory({ commerce: ['cart', 'checkout'] }).key).toBe('ecommerce')
    expect(identifyCategory({ commerce: ['seller_accounts', 'listings'] }).key).toBe('marketplace')
    expect(identifyCategory({ features: ['accounts', 'database'] }).key).toBe('webapp')
    expect(identifyCategory({ pages: [{ name: 'Service', qty: 9 }] }).key).toBe('standard')
    expect(identifyCategory({ pages: [{ name: 'Service', qty: 11 }] }).key).toBe('advanced')
  })
  it('third-party store integration is NOT a custom e-commerce platform', () => {
    expect(identifyCategory({ commerce: ['store_3p'], pages: [{ name: 'Home', qty: 4 }] }).key).toBe('standard')
  })
  it('standard site stays inside the default $1,200–$2,000 benchmark when scope is baseline', () => {
    const r = recommendPrice({ pages: [{ name: 'Home', qty: 1 }, { name: 'About', qty: 1 }, { name: 'Services', qty: 1 }, { name: 'Contact', qty: 1 }], content_by: 'client', revisions: 'normal', wants_monthly: 'yes', features: ['contact_form', 'click_call'] }, S)
    expect(r.category).toBe('standard')
    expect(r.competitive).toBe(120000)
    expect(r.upper).toBe(200000)
    expect(r.recommended).toBeGreaterThanOrEqual(120000)
    expect(r.recommended).toBeLessThanOrEqual(200000)
    expect(r.missing).toHaveLength(0)
  })
  it('does not double count features included in the category', () => {
    // booking benchmark not below standard, so the booking baseline (which already includes booking) is used
    const S2 = { ...S, benchmarks: S.benchmarks.map((b) => (b.key === 'booking' ? { ...b, low_cents: 150000, high_cents: 220000 } : b)) }
    const a = recommendPrice({ features: ['booking'], booking_mode: 'third_party', pages: [{ name: 'Home', qty: 3 }] }, S2)
    expect(a.category).toBe('booking')
    expect(a.hours).toEqual([9, 15])
  })
  it('never prices a booking site or a 4+ page redesign below a standard site of the same size', () => {
    const std = recommendPrice({ pages: [{ name: 'P', qty: 5 }] }, S)
    const booking = recommendPrice({ features: ['booking'], booking_mode: 'third_party', pages: [{ name: 'P', qty: 5 }] }, S)
    expect(booking.categoryLabel).toBe('Booking website')
    expect(booking.competitive).toBeGreaterThan(std.competitive)
    expect(booking.hours).toEqual([12, 22]) // standard 10–18 + booking 2–4, counted once
    expect(recommendPrice({ build_type: ['redesign'], pages: [{ name: 'P', qty: 5 }] }, S).competitive).toBe(std.competitive)
    expect(recommendPrice({ build_type: ['redesign'], pages: [{ name: 'P', qty: 3 }] }, S).competitive).toBe(90000)
  })
  it('adds a per-page amount for 6–10 pages instead of jumping to advanced', () => {
    const price = (n: number) => recommendPrice({ pages: [{ name: 'P', qty: n }] }, S).recommended
    for (let n = 6; n <= 10; n++) expect(price(n) - price(n - 1)).toBeLessThan(2 * S.hourly_rate_cents)
    expect(recommendPrice({ pages: [{ name: 'P', qty: 11 }] }, S).category).toBe('advanced')
  })
  it('uses entered hours and the deterministic cost formula', () => {
    const r = recommendPrice({ build_type: ['custom_dev'], features: ['accounts', 'database'], estimated_hours: 40, direct_expenses_cents: 5000 }, S)
    expect(r.hoursSource).toBe('entered')
    expect(r.internalCost[0]).toBe(40 * S.hourly_rate_cents + 5000)
    expect(internalCost(10, 6000, 2000)).toBe(62000)
  })
  it('asks only material missing questions', () => {
    const r = recommendPrice({ features: ['booking'] }, S)
    const fields = r.missing.map((m) => m.field)
    expect(fields).toContain('booking_mode')
    expect(fields).toContain('pages')
    expect(fields).not.toContain('product_count')
  })
  it('first-year revenue example from the business model', () => {
    expect(firstYearRevenue(40000, 2000, 12)).toEqual({ recurring: 24000, total: 64000 })
    expect(firstYearRevenue(40000, 2000, 6).total).toBe(52000)
  })
  it('flags price below internal cost as trade-off', () => {
    const r = recommendPrice({ build_type: ['landing'], estimated_hours: 20 }, S)
    expect(r.tradeoffs.join(' ')).toMatch(/below your estimated internal cost/)
  })
  it('uses history only with enough comparable records', () => {
    const rec = (id: string, price: number): PricingRecord => ({ id, ...ts, consultation_id: null, lead_id: null, client_id: null, source: 'rules', category: 'standard', features: ['contact_form'], recommendation: null, proposed_price_cents: price, counteroffer_cents: null, final_price_cents: price, outcome: 'accepted', package_key: 'essential', actual_hours: null, actual_expenses_cents: null, notes: null, reason: null })
    const d = { pages: [{ name: 'Home', qty: 4 }], features: ['contact_form'], content_by: 'client' as const }
    const one = recommendPrice(d, S, [rec('a', 30000)])
    expect(one.historyNote).toMatch(/not enough/)
    const three = recommendPrice(d, S, [rec('a', 35000), rec('b', 35000), rec('c', 36000)])
    expect(three.historyNote).toMatch(/Blended/)
    expect(three.recommended).toBeLessThan(one.recommended)
    expect(findComparables('standard', ['contact_form'], [rec('a', 1)])).toHaveLength(1)
  })
})

describe('lead scoring & duplicates', () => {
  it('scores out of 100 and keeps unknowns unknown', () => {
    const s = scoreLead(lead({ website_condition: 'none', industry: 'Plumbing', phone: '555', email: 'a@b.c', google_rating: 4.6, review_count: 30 }), S.scoring)
    expect(s.max).toBe(100)
    expect(s.total).toBe(30 + 20 + 10 + 10 + 0 + 0 + 5) // call response is neutral (5/10) before the first call
    const u = scoreLead(lead(), S.scoring)
    expect(u.parts.find((p) => p.label === 'Website condition')!.known).toBe(false)
  })
  it('re-weights after each call outcome, not only when the stage moves', () => {
    const on = '2026-06-30'
    const call = (outcome: string, day: string, lead_id = 'L1') => ({ kind: 'call' as const, lead_id, outcome, occurred_at: `${day}T15:00:00Z` })
    const pts = (calls: ReturnType<typeof call>[], extra: Partial<Lead> = {}) =>
      scoreLead(lead({ id: 'L1', phone: '555', ...extra }), S.scoring, calls, on).parts.find((p) => p.label === 'Call response')!.points
    expect(pts([])).toBe(5) // not called yet: neutral
    expect(pts([call('interested', '2026-06-20')])).toBe(10)
    expect(pts([call('callback', '2026-06-20')])).toBe(8)
    expect(pts([call('not_interested', '2026-06-20')])).toBe(0)
    expect(pts([call('not_interested', '2026-02-01')])).toBe(5) // a refusal over 3 months old is neutral again
    // unanswered calls in a row lower it step by step: 5 → 3 → 2 → 0
    expect(pts([call('no_answer', '2026-06-28')])).toBe(3)
    expect(pts([call('no_answer', '2026-06-28'), call('voicemail', '2026-06-25')])).toBe(2)
    expect(pts([call('no_answer', '2026-06-28'), call('voicemail', '2026-06-25'), call('no_answer', '2026-06-20')])).toBe(0)
    // ...measured from the last time someone answered
    expect(pts([call('interested', '2026-06-01'), call('no_answer', '2026-06-28')])).toBe(7)
    expect(pts([call('no_answer', '2026-06-28'), call('interested', '2026-06-29')])).toBe(10)
    // an old unanswered streak fades back to neutral, and other leads' calls are ignored
    expect(pts([call('no_answer', '2026-03-01')])).toBe(5)
    expect(pts([call('not_interested', '2026-06-20', 'OTHER')])).toBe(5)
    // do-not-contact always scores 0
    expect(pts([call('interested', '2026-06-20')], { do_not_contact: true })).toBe(0)
    expect(callResponse([call('no_answer', '2026-06-28'), call('no_answer', '2026-06-27')], on).note).toBe('2 unanswered calls')
  })
  it('manual override wins', () => {
    expect(scoreLead(lead({ score_override: 77 }), S.scoring).total).toBe(77)
  })
  it('detects duplicates via normalized phone, email, domain, name', () => {
    const existing = [lead({ id: 'x', business_name: "Joe's Plumbing Inc.", phone: '(555) 555-0100', website: 'https://www.joesplumbing.example.com/', location: 'Springfield' })]
    expect(findDuplicates({ business_name: 'Other', phone: '+1 555-555-0100' }, existing)[0].reasons).toContain('same phone')
    expect(findDuplicates({ business_name: 'Other', website: 'joesplumbing.example.com' }, existing)[0].reasons).toContain('same website')
    expect(findDuplicates({ business_name: 'Joes Plumbing', location: 'Springfield' }, existing)).toHaveLength(1)
    expect(findDuplicates({ business_name: 'Joes Plumbing', location: 'Riverside' }, existing)).toHaveLength(0)
    expect(norm.name("Joe's Plumbing Inc.")).toBe('joes plumbing')
  })
  it('merge never overwrites existing values', () => {
    const p = mergeLeadFields(lead({ phone: '111', email: null }), { phone: '222', email: 'x@y.z' })
    expect(p.phone).toBeUndefined()
    expect(p.email).toBe('x@y.z')
  })
})

describe('spreadsheets', () => {
  it('neutralizes formula injection', () => {
    expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(safeCell('+1 555')).toBe(`'+1 555`)
    expect(safeCell('@SUM')).toBe(`'@SUM`)
    expect(safeCell('Normal')).toBe('Normal')
    expect(safeCell(5)).toBe(5)
  })
  it('guesses common column names and maps rows', () => {
    const m = guessMapping(['Business Name', 'Phone Number', 'E-mail', 'City', 'Status', 'Random'])
    expect(m['Business Name']).toBe('business_name')
    expect(m['Phone Number']).toBe('phone')
    expect(m['E-mail']).toBe('email')
    expect(m['City']).toBe('location')
    expect(m['Random']).toBe('ignore')
    const { lead: l, errors } = rowToLead({ 'Business Name': 'A', 'E-mail': 'bad', Status: 'interested' }, m, S.stages)
    expect(l.stage).toBe('Interested')
    expect(errors[0]).toMatch(/Invalid email/)
    expect(rowToLead({ 'Business Name': '' }, m, S.stages).errors).toContain('Missing business name')
  })
})

describe('finance', () => {
  const svc = (p: Partial<ClientService>): ClientService => ({ id: 's1', ...ts, client_id: 'c1', package_key: 'essential', name: 'Essential', inclusions: [], monthly_price_cents: 2000, billing_frequency: 'monthly', start_date: '2026-01-01', next_billing_date: '2026-10-01', status: 'active', cancelled_on: null, commitment_months: null, notes: null, ...p })
  it('MRR counts only active services', () => {
    expect(computeMRR([svc({}), svc({ id: 's2', monthly_price_cents: 6000 }), svc({ id: 's3', status: 'cancelled' }), svc({ id: 's4', status: 'paused' })])).toBe(8000)
  })
  const inv = (p: Partial<Invoice> = {}): Invoice => ({ id: 'i1', ...ts, number: 'INV-1', client_id: 'c1', quote_id: null, client_service_id: null, period_start: null, issue_date: '2026-11-01', due_date: '2026-11-15', status: 'sent', items: [{ description: 'Site', kind: 'one_time', qty: 1, unit_cents: 40000 }], discount_cents: 0, tax_rate_bp: 0, tax_label: null, notes: null, payment_instructions: null, recipient: { business_name: 'C' }, void_reason: null, ...p })
  const pay = (amt: number): Payment => ({ id: 'p' + amt, ...ts, invoice_id: 'i1', client_id: 'c1', amount_cents: amt, paid_on: '2026-11-10', method: 'etransfer', reference: null, notes: null })
  it('derives partial / paid / overdue status from payments', () => {
    expect(invoiceStatus(inv(), [pay(10000)], '2026-11-10')).toBe('partially_paid')
    expect(balance(inv(), [pay(10000)])).toBe(30000)
    expect(invoiceStatus(inv(), [pay(10000), pay(30000)], '2026-11-30')).toBe('paid')
    expect(invoiceStatus(inv(), [], '2026-11-30')).toBe('overdue')
    expect(invoiceStatus(inv({ status: 'void' }), [], '2026-11-30')).toBe('void')
  })
  it('recurring invoice periods are idempotent', () => {
    const s = svc({ next_billing_date: '2026-10-01' })
    expect(duePeriods(s, [], '2026-12-05')).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
    expect(duePeriods(s, [inv({ client_service_id: 's1', period_start: '2026-11-01' })], '2026-12-05')).toEqual(['2026-10-01', '2026-12-01'])
    expect(duePeriods(svc({ billing_frequency: 'quarterly' }), [], '2026-12-05')).toEqual(['2026-10-01'])
  })
  it('numbers documents sequentially', () => {
    const y = new Date().getFullYear()
    expect(nextNumber('INV-', [`INV-${y}-0007`, `INV-${y}-0002`])).toBe(`INV-${y}-0008`)
  })
})

describe('generators', () => {
  it('Readdy prompt always stays below 20,000 characters', () => {
    const huge = 'x'.repeat(30000)
    const r = buildReaddyPromptWithinLimit({ lead: { business_name: 'A' }, consultation: { notes: huge, custom_functionality: huge, objectives: huge }, notes: huge }, S)
    expect(r.text.length).toBeLessThan(READDY_HARD_LIMIT)
    expect(r.text.length).toBeLessThanOrEqual(19500)
  })
  it('uses placeholders instead of inventing details', () => {
    const r = buildReaddyPromptWithinLimit({ lead: { business_name: 'A' } }, S)
    expect(r.text).toMatch(/\[PLACEHOLDER: phone\]/)
    expect(r.text).toMatch(/\[PLACEHOLDER: business hours\]/)
  })
  it('validates pasted external AI JSON', () => {
    expect(parseExternalAI('Here: {"category":"standard","complexity":"low","hours_low":5,"hours_high":8,"competitive_price":350,"recommended_price":400,"upper_price":500}').ok).toBe(true)
    const bad = parseExternalAI('{"category":"x","complexity":"low","hours_low":5,"hours_high":8,"competitive_price":600,"recommended_price":400,"upper_price":500}')
    expect(bad.ok).toBe(false)
    expect(parseExternalAI('no json').ok).toBe(false)
  })
  it('never offers demo emails without an active demo', () => {
    expect(templateAvailable('demo_present', {}).ok).toBe(false)
    const demo = { demo_url: 'https://x', expires_on: '2999-01-01', status: 'sent' } as Demo
    expect(templateAvailable('demo_present', { demo }).ok).toBe(true)
    const v = emailVars(S, { lead: { business_name: 'Acme', contact_name: 'Sam Lee' } })
    expect(renderTemplate('Hi {{contact_first_name}} at {{business_name}} {{demo_url}}', v)).toBe('Hi Sam at Acme')
  })
})

describe('automation & dates', () => {
  it('adds business days skipping weekends', () => {
    expect(addBusinessDays('2026-12-04', 2)).toBe('2026-12-08') // Fri -> Tue
  })
  it('handles New York DST correctly', () => {
    expect(localToIso('2026-07-01T09:00', 'America/New_York')).toBe('2026-07-01T13:00:00.000Z')
    expect(localToIso('2026-12-01T09:00', 'America/New_York')).toBe('2026-12-01T14:00:00.000Z')
    expect(dayOf('2026-12-02T03:00:00.000Z', 'America/New_York')).toBe('2026-12-01')
  })
  it('creates demo reminders once and cancels obsolete tasks', () => {
    const l = lead({ id: 'L' })
    const demo: Demo = { id: 'D', ...ts, lead_id: 'L', status: 'sent', readdy_url: null, demo_url: 'u', created_on: null, sent_on: '2026-12-01', expires_on: '2026-12-15', feedback: null, consultation_id: null, proposed_price_cents: null, proposed_package: null, notes: null }
    const base = { settings: S, leads: [l], clients: [], tasks: [] as Task[], demos: [demo], domains: [], invoices: [], payments: [], services: [], quotes: [], on: '2026-12-05' }
    const out = reconcile(base)
    expect(out.create.map((t) => t.dedupe_key)).toEqual(['demo-followup:D:2026-12-01', 'demo-expiry:D:2026-12-15'])
    expect(out.create[0].due_date).toBe('2026-12-08')
    const again = reconcile({ ...base, tasks: out.create.map((t, i) => ({ ...t, id: 't' + i, ...ts })) })
    expect(again.create).toHaveLength(0)
    const lost = reconcile({ ...base, leads: [{ ...l, stage: 'Closed Lost' }], tasks: [{ ...out.create[0], id: 'T', ...ts }] })
    expect(lost.cancel).toEqual(['T'])
    expect(reconcile({ ...base, on: '2026-12-20' }).expireDemos).toEqual(['D'])
  })
  it('closes generated reminders once their reason is gone', () => {
    const demo = { id: 'D', ...ts, lead_id: 'L', status: 'feedback', sent_on: '2026-12-01' } as Demo
    const open = (k: string, id: string) => ({ ...task({ type: 'Follow-up', title: k, dedupe_key: k }), id, ...ts }) as Task
    const tasks = [open('demo-followup:D:2026-12-01', 'T1'), open('quote-followup:Q', 'T2'), open('service-bill:S:2026-12-01', 'T3'), open('invoice-overdue:I', 'T4')]
    const quotes = [{ id: 'Q', status: 'accepted', items: [] }] as any
    const invoices = [{ id: 'I', status: 'void', items: [] }, { id: 'R', status: 'draft', client_service_id: 'S', period_start: '2026-12-01', items: [] }] as any
    const out = reconcile({ settings: S, leads: [lead({ id: 'L' })], clients: [], tasks, demos: [demo], domains: [], invoices, payments: [], services: [], quotes, on: '2026-12-05' })
    expect(out.complete.sort()).toEqual(['T1', 'T2', 'T3'])
    expect(out.cancel).toEqual(['T4'])
  })
  it('suggests retry within two business days after no answer', () => {
    const t = tasksForCallOutcome(lead(), 'no_answer', S)
    expect(t).toHaveLength(1)
  })
})

import { clock, eventClock, moveEventToDay } from './calendar'
import { stageSinceMap, isStuck, pipelineOrder, relevantQuote } from './pipeline'
import { prefillConsultation, isEmptyConsultation, stageAfterConsultation } from './consultations'
import { fmtDay as _fmtDay, dayOf as _dayOf, setDateFormat } from './dates'
describe('timezone-aware day display', () => {
  it('uses the date format chosen in Settings', () => {
    setDateFormat('dd/MM/yyyy')
    expect(_fmtDay('2026-12-05')).toBe('05/12/2026')
    expect(_fmtDay('2026-12-05', 'MMM d')).toBe('Dec 5')
    setDateFormat('')
    expect(_fmtDay('2026-12-05')).toBe('Dec 5, 2026')
  })
  it('shows a 9 PM New York instant as the local day, not the UTC day', () => {
    // 2026-12-06T02:18Z is 2026-12-05 21:18 in America/New_York (EST)
    expect(_dayOf('2026-12-06T02:18:00.000Z', 'America/New_York')).toBe('2026-12-05')
    expect(_fmtDay('2026-12-06T02:18:00.000Z')).toBe('Dec 5, 2026')
    expect(_fmtDay('2026-12-06')).toBe('Dec 6, 2026')
  })
})

describe('email templates', () => {
  it('renders the cold intro naturally, with unsubscribe and no leftover variables', () => {
    const t = S.email_templates.find((x) => x.key === 'cold_intro')!
    const v = emailVars(S, { lead: { business_name: 'Acme Barbers', contact_name: 'Sam Lee', industry: 'Barber', location: 'Springfield', website_condition: 'none' } })
    const body = renderTemplate(t.body, v)
    expect(renderTemplate(t.subject, v)).toBe('Quick idea for Acme Barbers')
    expect(body).toMatch(/^Hi Sam,\n\nI'm Alex, a freelance web developer/)
    expect(body).toContain('barber businesses in Springfield')
    expect(body).toContain('reply "unsubscribe"')
    expect(body).not.toMatch(/\{\{/)
  })
  it('invoice reminder needs an invoice selected', () => {
    expect(templateAvailable('invoice_reminder', {}).ok).toBe(false)
    expect(templateAvailable('invoice_reminder', { extra: { invoice_number: 'INV-1' } }).ok).toBe(true)
  })
})

describe('Google Business Profile context', () => {
  const g = { business_name: 'Acme Barbers', contact_name: 'Sam Lee', industry: 'Barber', location: 'Springfield', website_condition: 'none' as const, google_rating: 4.9, review_count: 140, gbp_url: 'https://maps.app.goo.gl/example', description: 'Cuts and fades. Open Tue–Sat.' }
  it('compliments a strong rating in the cold email, and skips weak ones', () => {
    const t = S.email_templates.find((x) => x.key === 'cold_intro')!
    expect(renderTemplate(t.body, emailVars(S, { lead: g }))).toContain('Your 4.9-star rating from 140 Google reviews')
    expect(renderTemplate(t.body, emailVars(S, { lead: { ...g, google_rating: 3.9 } }))).not.toContain('star rating')
  })
  it('puts the profile, real rating and description in the Readdy prompt', () => {
    const p = buildReaddyPrompt({ lead: g }, S)
    expect(p).toContain('Google Business Profile: https://maps.app.goo.gl/example')
    expect(p).toContain('Google rating: 4.9★ from 140 reviews')
    expect(p).toContain('Cuts and fades. Open Tue–Sat.')
  })
  it('demo uses the owner info, fits the industry and invents nothing specific', () => {
    const p = buildReaddyPrompt({ lead: g }, S)
    expect(p).toContain('one-page website preview')
    expect(p).toContain('use the services named above')
    expect(p).toContain('use the hours in "About the business"')
    expect(p).toContain('Call to book')
    expect(p).not.toContain('Get a free quote')
    expect(p).toContain('a barber business in Springfield')
    expect(p).not.toContain('[PLACEHOLDER: list of services]')
  })
  it('final build marks gaps as placeholders, keeps the current site and hides weak ratings', () => {
    const p = buildReaddyPrompt({ lead: { ...g, description: null, website: 'acme.test', google_rating: 3.8 }, purpose: 'build' }, S)
    expect(p).toContain('[PLACEHOLDER: list of services]')
    expect(p).toContain('Current website: acme.test')
    expect(p).not.toContain('3.8')
  })
})

describe('call scripts', () => {
  const opener = S.call_scripts.find((x) => x.key === 'opener')!
  it('asks for the owner when no contact name is known, and matches the pitch to the website', () => {
    const out = renderTemplate(opener.body, emailVars(S, { lead: { business_name: 'Acme Barbers', industry: 'Barber', location: 'Springfield', website_condition: 'none' } }))
    expect(out).toMatch(/^Hi there! Is the owner around/)
    expect(out).not.toContain('is this there')
    expect(out).toContain("couldn't find a website for Acme Barbers")
    expect(out).not.toContain('outdated')
    expect(out).not.toMatch(/\{\{/)
  })
  it('greets a known contact by first name', () => {
    expect(renderTemplate(opener.body, emailVars(S, { lead: { business_name: 'A', contact_name: 'Sam Lee' } }))).toMatch(/^Hi, is this Sam\?/)
  })
  it('adds new default scripts to saved settings without overwriting edits', () => {
    const s = withDefaults({ call_scripts: [{ key: 'opener', name: 'Mine', body: 'my words' }] })
    expect(s.call_scripts[0].body).toBe('my words')
    expect(s.call_scripts.map((x) => x.key)).toContain('objections')
  })
})

describe('quotes & invoices automation', () => {
  it('asks you to review and send each draft invoice, and closes the reminder once it is sent', () => {
    const inv = { id: 'I', ...ts, number: 'INV-2026-0007', status: 'draft', issue_date: '2026-12-05', due_date: '2026-12-19', client_id: 'C', items: [{ description: 'Essential', kind: 'recurring', qty: 1, unit_cents: 2000 }], discount_cents: 0, tax_rate_bp: 0, recipient: { business_name: 'Acme' } } as unknown as Invoice
    const base = { settings: S, leads: [], clients: [], tasks: [] as Task[], demos: [], domains: [], invoices: [inv], payments: [], services: [], quotes: [], on: '2026-12-05' }
    const out = reconcile(base)
    const t = out.create.find((x) => x.dedupe_key === 'invoice-send:I')!
    expect(t.title).toBe('Review and send invoice INV-2026-0007 — Acme ($20.00)')
    const open = [{ ...t, id: 'T', ...ts }] as Task[]
    expect(reconcile({ ...base, tasks: open, invoices: [{ ...inv, status: 'sent' }] }).complete).toEqual(['T'])
    expect(reconcile({ ...base, tasks: open, invoices: [{ ...inv, status: 'void' }] }).cancel).toEqual(['T'])
  })
  it('labels a billing period in plain dates', () => {
    expect(periodLabel('2026-12-15', 1)).toBe('Dec 15, 2026 – Jan 14, 2027')
    expect(periodLabel('2026-01-31', 1)).toBe('Jan 31, 2026 – Feb 27, 2026')
    expect(periodLabel('2026-02-28', 1, 31)).toBe('Feb 28, 2026 – Mar 30, 2026') // next period is Mar 31
  })
})

describe('PDF text', () => {
  it('keeps dashes, quotes and bullets visible in the built-in PDF font', () => {
    expect(pdfSafe('Essential \u2014 Dec 7, 2026 \u2013 Jan 6, 2027')).toBe('Essential - Dec 7, 2026 - Jan 6, 2027')
    expect(pdfSafe('\u201CIt\u2019s live\u201D \u2022 caf\u00e9\u2026')).toBe('"It\'s live" - caf\u00e9...')
  })
})

describe('getting paid', () => {
  const inv = { id: 'I', ...ts, number: 'INV-9', client_id: 'C', quote_id: null, client_service_id: null, period_start: null, issue_date: '2026-11-01', due_date: '2026-11-20', status: 'sent', items: [{ description: 'Site', kind: 'one_time', qty: 1, unit_cents: 50000 }], discount_cents: 0, tax_rate_bp: 0, tax_label: null, notes: null, payment_instructions: null, recipient: { business_name: 'Acme' }, void_reason: null } as unknown as Invoice
  const base = { settings: S, leads: [], clients: [], tasks: [] as Task[], demos: [], domains: [], invoices: [inv], payments: [] as Payment[], services: [], quotes: [] }
  const keys = (on: string, extra = {}) => reconcile({ ...base, on, ...extra }).create.map((t) => t.dedupe_key)
  it('follows up on the due date, then 3, 10 and 30 days late', () => {
    expect(chaseStage('2026-11-20', '2026-11-19')).toBe(-1)
    expect(keys('2026-11-19')).toEqual([])
    expect(keys('2026-11-20')).toEqual(['pay-chase:I:0'])
    expect(keys('2026-11-23')).toEqual(['pay-chase:I:1'])
    expect(keys('2026-11-30')).toEqual(['pay-chase:I:2'])
    expect(keys('2026-12-20')).toEqual(['pay-chase:I:3'])
    const t = reconcile({ ...base, on: '2026-11-30' }).create[0]
    expect(t.title).toBe('Second payment reminder — call and email: INV-9 — Acme ($500.00 owing, 10 days late)')
    expect(t.priority).toBe('high')
  })
  it('closes the reminder once paid, and replaces it when a later step is reached', () => {
    const open = { ...task({ type: 'Invoice reminder', title: 'x', dedupe_key: 'pay-chase:I:1' }), id: 'T1', ...ts } as Task
    const later = reconcile({ ...base, on: '2026-11-30', tasks: [open] })
    expect(later.cancel).toEqual(['T1'])
    expect(later.create.map((t) => t.dedupe_key)).toEqual(['pay-chase:I:2'])
    const paid = reconcile({ ...base, on: '2026-11-30', tasks: [open], payments: [{ id: 'P', ...ts, invoice_id: 'I', amount_cents: 50000, paid_on: '2026-11-29', method: 'etransfer', reference: null, notes: null }] as unknown as Payment[] })
    expect(paid.complete).toEqual(['T1'])
    expect(paid.create).toHaveLength(0)
  })
  it('reminds you to invoice an accepted quote until the invoice exists', () => {
    const q = { id: 'Q', number: 'Q-1', status: 'accepted', lead_id: 'L', client_id: 'C', items: [{ description: 'Site', kind: 'one_time', qty: 1, unit_cents: 40000 }], discount_cents: 0, tax_rate_bp: 0, recipient: { business_name: 'Acme' } } as any
    expect(keys('2026-11-01', { quotes: [q], invoices: [] })).toEqual(['quote-invoice:Q'])
    expect(keys('2026-11-01', { quotes: [q], invoices: [{ ...inv, quote_id: 'Q', status: 'draft' }] })).not.toContain('quote-invoice:Q')
  })
  it('summarizes what is overdue, due soon, unsent, uninvoiced and about to be billed', () => {
    const draft = { ...inv, id: 'D', status: 'draft' } as Invoice
    const soon = { ...inv, id: 'S', due_date: '2026-12-08' } as Invoice
    const svc = { id: 'V', ...ts, client_id: 'C', package_key: 'essential', name: 'Essential', inclusions: [], monthly_price_cents: 2000, billing_frequency: 'monthly', start_date: '2026-11-07', next_billing_date: '2026-12-07', status: 'active', cancelled_on: null, commitment_months: null, notes: null } as ClientService
    const b = paymentBoard([inv, draft, soon], [], [], [svc], '2026-12-05')
    expect(b.overdue.map((x) => [x.inv.id, x.daysLate, x.balance])).toEqual([['I', 15, 50000]])
    expect(b.dueSoon.map((x) => x.inv.id)).toEqual(['S'])
    expect(b.drafts.map((x) => x.inv.id)).toEqual(['D'])
    expect(b.billing.map((x) => [x.date, x.amount])).toEqual([['2026-12-07', 2000]])
  })
  it('has firmer reminder templates that need an invoice', () => {
    for (const k of ['invoice_reminder_2', 'invoice_final']) {
      expect(S.email_templates.some((t) => t.key === k)).toBe(true)
      expect(templateAvailable(k, {}).ok).toBe(false)
    }
  })
})
describe('website projects', () => {
  const proj = (x: Partial<Project> = {}) => ({ id: 'P', ...ts, client_id: 'C', consultation_id: null, title: 'Acme website', stage: 'Development', scope: null, price_cents: 80000, deadline: '2026-12-10', readdy_url: null, live_url: null, requirements: null, revision_notes: null, revision_terms: null, actual_hours: null, expenses_cents: null, checklist: [], launched_on: null, ...x }) as Project
  const client = { id: 'C', business_name: 'Acme', status: 'active' } as Client
  const base = { settings: S, leads: [], clients: [client], tasks: [] as Task[], demos: [], domains: [], invoices: [] as Invoice[], payments: [], services: [], quotes: [] }
  const run = (on: string, x: Partial<Project> = {}, extra = {}) => reconcile({ ...base, projects: [proj(x)], on, ...extra })
  it('warns a week before the deadline, then flags a missed one', () => {
    expect(run('2026-12-01').create).toHaveLength(0)
    const soon = run('2026-12-05').create
    expect(soon.map((t) => [t.dedupe_key, t.due_date])).toEqual([['project-deadline:P:2026-12-10', '2026-12-08']])
    const late = run('2026-12-11', {}, { tasks: [{ ...soon[0], id: 'T1', ...ts }] })
    expect(late.create.map((t) => t.dedupe_key)).toEqual(['project-late:P:2026-12-10'])
    expect(late.cancel).toEqual(['T1'])
  })
  it('closes deadline reminders on launch and replaces them when the date moves', () => {
    const t = { ...task({ type: 'Website development', title: 'x', dedupe_key: 'project-deadline:P:2026-12-10' }), id: 'T1', ...ts } as Task
    expect(run('2026-12-05', { stage: 'Published', launched_on: '2026-12-05' }, { tasks: [t] }).complete).toEqual(['T1'])
    const moved = run('2026-12-05', { deadline: '2026-12-12' }, { tasks: [t] })
    expect(moved.cancel).toEqual(['T1'])
    expect(moved.create.map((x) => x.dedupe_key)).toEqual(['project-deadline:P:2026-12-12'])
  })
  it('adds launch follow-ups and asks to invoice whatever is left of the price', () => {
    const inv = { id: 'I', client_id: 'C', status: 'sent', client_service_id: null, items: [{ description: 'Deposit', kind: 'one_time', qty: 1, unit_cents: 40000 }], discount_cents: 0, tax_rate_bp: 0 } as unknown as Invoice
    const out = run('2026-12-05', { stage: 'Published', launched_on: '2026-12-05' }, { invoices: [inv] }).create
    expect(out.map((t) => t.dedupe_key)).toEqual(['launch-email:P', 'review-ask:P', 'project-invoice:P'])
    expect(out[1].due_date).toBe('2026-12-19')
    expect(out[2].title).toBe('Invoice the rest of the website price: $400.00 — Acme')
    const paidUp = run('2026-12-05', { stage: 'Approved' }, { invoices: [inv, { ...inv, id: 'I2' }] }).create
    expect(paidUp.map((t) => t.dedupe_key)).not.toContain('project-invoice:P')
    expect(run('2027-02-01', { stage: 'Published', launched_on: '2026-12-05' }, { invoices: [inv, { ...inv, id: 'I2' }] }).create).toHaveLength(0) // old launches aren't backfilled
  })
})
describe('finances', () => {
  const inv = (x: Partial<Invoice> = {}) => ({ id: 'I', ...ts, number: 'INV-1', client_id: 'C', quote_id: null, client_service_id: null, period_start: null, issue_date: '2026-11-20', due_date: '2026-12-04', status: 'sent', items: [{ description: 'Site', kind: 'one_time', qty: 1, unit_cents: 100000 }], discount_cents: 0, tax_rate_bp: 0, tax_label: null, notes: null, payment_instructions: null, recipient: { business_name: 'Acme' }, void_reason: null, ...x }) as Invoice
  it('re-dates a stale one-time draft when it is sent, keeping the days to pay', () => {
    expect(issueDates(inv({ status: 'draft' }), '2026-12-05')).toEqual({ issue_date: '2026-12-05', due_date: '2026-12-19' })
    expect(issueDates(inv({ status: 'draft', issue_date: '2026-12-05', due_date: '2026-12-19' }), '2026-12-05')).toEqual({ issue_date: '2026-12-05', due_date: '2026-12-19' })
    expect(issueDates(inv({ status: 'draft', client_service_id: 'S' }), '2026-12-05')).toEqual({ issue_date: '2026-11-20', due_date: '2026-12-04' })
  })
  it('picks the reminder email by how late the invoice is', () => {
    expect([2, 10, 29, 30].map(reminderTemplateFor)).toEqual(['invoice_reminder', 'invoice_reminder_2', 'invoice_reminder_2', 'invoice_final'])
    expect(templateAvailable('invoice_send', {}).ok).toBe(false)
  })
  it('tracks billing against the $30,000 small-supplier limit over four calendar quarters', () => {
    const list = [inv({ issue_date: '2026-01-15' }), inv({ id: 'b', issue_date: '2026-05-01', tax_rate_bp: 1300 }), inv({ id: 'c', issue_date: '2026-12-01' }), inv({ id: 'd', issue_date: '2026-12-02', status: 'draft' }), inv({ id: 'e', issue_date: '2026-12-02', status: 'void' })]
    const h = taxThresholdTracker(list, '2026-12-05')
    expect(h.quarters.map((q) => [q.label, q.cents])).toEqual([['2026 Q1', 100000], ['2026 Q2', 100000], ['2026 Q3', 0], ['2026 Q4', 100000]])
    expect(h.total).toBe(300000)
    expect(taxThresholdTracker(list, '2027-02-01').quarters[0].label).toBe('2026 Q2')
  })
  it('reminds to log a recurring expense a month after the last one, until it is recorded', () => {
    const e = { id: 'E', ...ts, date: '2026-11-03', vendor: 'Example Builder', category: 'Software', description: null, amount_cents: 2000, tax_cents: null, method: null, client_id: null, project_id: null, receipt_path: null, recurring: true, notes: null } as Expense
    const base = { settings: S, leads: [], clients: [], tasks: [] as Task[], demos: [], domains: [], invoices: [], payments: [], services: [], quotes: [], expenses: [e] }
    const out = reconcile({ ...base, on: '2026-12-05' }).create
    expect(out.map((t) => [t.dedupe_key, t.due_date])).toEqual([['expense-recur:example-builder:2026-12', '2026-12-03']])
    expect(reconcile({ ...base, on: '2026-12-02' }).create).toHaveLength(0)
    const t = { ...out[0], id: 'T', ...ts } as Task
    expect(reconcile({ ...base, on: '2026-12-05', tasks: [t], expenses: [e, { ...e, id: 'E2', date: '2026-12-04' }] }).complete).toEqual(['T'])
    expect(reconcile({ ...base, on: '2027-01-10' }).create).toHaveLength(0) // stopped recording it: no nagging
  })
})
describe('call outcomes', () => {
  const L = lead({ id: 'L', business_name: 'Acme', email: 'owner@example.com', consent_basis: 'Publicly listed business email, relevant offer' })
  const call = (outcome: string, at: string) => ({ kind: 'call' as const, lead_id: 'L', outcome, occurred_at: at })
  it('counts unanswered calls in a row, resetting when someone picks up', () => {
    expect(unansweredStreak([call('no_answer', '2026-12-01T15:00:00Z'), call('voicemail', '2026-12-03T15:00:00Z')], 'L')).toBe(2)
    expect(unansweredStreak([call('no_answer', '2026-12-01T15:00:00Z'), call('gatekeeper', '2026-12-02T15:00:00Z'), call('no_answer', '2026-12-03T15:00:00Z')], 'L')).toBe(1)
  })
  it('stops retrying after the limit and suggests email instead', () => {
    expect(tasksForCallOutcome(L, 'no_answer', S, null, { attempts: 2 }).map((t) => t.dedupe_key?.split(':')[0])).toEqual(['retry'])
    const give = tasksForCallOutcome(L, 'no_answer', S, null, { attempts: 3 })
    expect(give.map((t) => t.dedupe_key?.split(':')[0])).toEqual(['call-giveup'])
    expect(give[0].title).toContain('send a short email instead')
    expect(tasksForCallOutcome(L, 'no_answer', S, '2026-12-20', { attempts: 5 })[0].dedupe_key).toBe('retry:L:2026-12-20') // an explicit date keeps calling
    expect(tasksForCallOutcome(L, 'no_answer', { ...S, automation: { ...S.automation, max_call_attempts: 0 } }, null, { attempts: 9 })[0].dedupe_key?.startsWith('retry:')).toBe(true)
  })
  it('adds the same-day email after a voicemail only when email is allowed', () => {
    expect(tasksForCallOutcome(L, 'voicemail', S, null, { attempts: 1 }).map((t) => t.dedupe_key?.split(':')[0])).toEqual(['retry', 'vm-email'])
    expect(tasksForCallOutcome({ ...L, consent_basis: null }, 'voicemail', S, null, { attempts: 1 }).map((t) => t.dedupe_key?.split(':')[0])).toEqual(['retry'])
    expect(tasksForCallOutcome({ ...L, unsubscribed: true }, 'voicemail', S).map((t) => t.dedupe_key?.split(':')[0])).toEqual(['retry'])
  })
  it('never treats a phone-only lead as emailable', () => {
    expect(canEmailLead(L)).toBe(true)
    expect(canEmailLead({ ...L, consent_basis: 'phone_only' })).toBe(false)
    expect(tasksForCallOutcome({ ...L, consent_basis: 'phone_only' }, 'voicemail', S).map((t) => t.dedupe_key?.split(':')[0])).toEqual(['retry'])
  })
  it('plans the preview when interested and an optional check-back when not', () => {
    expect(tasksForCallOutcome(L, 'interested', S).map((t) => t.dedupe_key)).toEqual(['demo-make:L'])
    expect(tasksForCallOutcome(L, 'not_interested', S)).toHaveLength(0)
    expect(tasksForCallOutcome(L, 'not_interested', S, null, { checkBack: true })[0].title).toBe('Check back in with Acme (not interested 3 months ago)')
  })
})

describe('consultations', () => {
  it('copies only missing business details from the lead', () => {
    const d = prefillConsultation({ business_name: 'Kept' }, { business_name: 'Acme', phone: '555-555-0101', industry: 'Plumbing', website: 'https://example.com' })
    expect(d).toMatchObject({ business_name: 'Kept', contact_phone: '555-555-0101', industry: 'Plumbing', existing_website: 'https://example.com' })
    expect(prefillConsultation({ notes: 'x' }, null, null)).toEqual({ notes: 'x' })
  })
  it('treats a consultation with only copied details as empty', () => {
    expect(isEmptyConsultation({})).toBe(true)
    expect(isEmptyConsultation({ business_name: 'Acme', contact_phone: '555-555-0101', features: [], revisions: 'unknown', page_count_known: false })).toBe(true)
    expect(isEmptyConsultation({ business_name: 'Acme', features: ['contact_form'] })).toBe(false)
    expect(isEmptyConsultation({ notes: 'Wants online booking' })).toBe(false)
  })
  it('moves a lead past "Consultation Scheduled" only if it is not already further along', () => {
    expect(stageAfterConsultation(S.stages, 'Contacted')).toBe('Demo In Development')
    expect(stageAfterConsultation(S.stages, 'Consultation Scheduled')).toBe('Demo In Development')
    expect(stageAfterConsultation(S.stages, 'Quote Sent')).toBeNull()
    expect(stageAfterConsultation(S.stages, 'Closed Lost')).toBeNull()
    expect(stageAfterConsultation(['New Lead', 'Closed Won', 'Closed Lost'], 'New Lead')).toBeNull()
  })
})

describe('pipeline board', () => {
  const L = (x: Partial<Lead>) => lead({ id: 'A', business_name: 'A', priority: 'medium', next_follow_up: null, created_at: '2026-11-01T15:00:00.000Z', ...x })
  it('dates each lead from its latest stage change, else from when it was added', () => {
    const acts = [
      { kind: 'stage_change' as const, lead_id: 'A', subject: 'x', occurred_at: '2026-11-20T15:00:00.000Z' },
      { kind: 'stage_change' as const, lead_id: 'A', subject: 'y', occurred_at: '2026-11-25T15:00:00.000Z' },
      { kind: 'call' as const, lead_id: 'A', subject: 'z', occurred_at: '2026-12-01T15:00:00.000Z' },
    ]
    const m = stageSinceMap([L({}), L({ id: 'B' })], acts)
    expect(m.get('A')).toBe('2026-11-25')
    expect(m.get('B')).toBe('2026-11-01')
  })
  it('flags leads sitting two weeks with no next step', () => {
    expect(isStuck({ next_follow_up: null }, '2026-11-20', '2026-12-06')).toBe(true)
    expect(isStuck({ next_follow_up: '2026-12-10' }, '2026-11-20', '2026-12-06')).toBe(false)
    expect(isStuck({ next_follow_up: null }, '2026-11-30', '2026-12-06')).toBe(false)
  })
  it('orders overdue follow-ups first, then priority, then score', () => {
    const list = [L({ id: 'low', priority: 'low' }), L({ id: 'high', priority: 'high' }), L({ id: 'due', priority: 'low', next_follow_up: '2026-12-01' }), L({ id: 'future', priority: 'low', next_follow_up: '2026-12-20' })]
    expect(list.sort(pipelineOrder('2026-12-06', () => 0)).map((x) => x.id)).toEqual(['due', 'high', 'low', 'future'])
  })
  it('shows the quote that matters, not just the newest', () => {
    const qt = (id: string, status: string, created_at: string) => ({ id, status, created_at }) as unknown as Quote
    expect(relevantQuote([qt('a', 'accepted', '2026-11-01'), qt('b', 'draft', '2026-12-01')])?.id).toBe('a')
    expect(relevantQuote([qt('a', 'sent', '2026-11-01'), qt('b', 'sent', '2026-12-01')])?.id).toBe('b')
    expect(relevantQuote([])).toBeUndefined()
  })
})

describe('calendar', () => {
  it('shows 24-hour times as AM/PM and sorts them correctly', () => {
    expect(clock('09:00')).toBe('9:00 AM')
    expect(clock('14:30')).toBe('2:30 PM')
    expect(clock('00:05')).toBe('12:05 AM')
    expect(clock('12:00')).toBe('12:00 PM')
    expect(clock(null)).toBe('')
    expect(['10:00', '09:00', '14:00'].sort()).toEqual(['09:00', '10:00', '14:00'])
  })
  it('reads an event time in the owner time zone', () => {
    expect(eventClock({ starts_at: '2026-12-08T14:00:00.000Z', all_day: false })).toBe('09:00')
    expect(eventClock({ starts_at: '2026-12-08T14:00:00.000Z', all_day: true })).toBeUndefined()
  })
  it('moves an event to another day keeping its time and length', () => {
    const moved = moveEventToDay({ starts_at: '2026-12-08T14:00:00.000Z', ends_at: '2026-12-08T15:30:00.000Z' }, '2026-12-11')
    expect(moved).toEqual({ starts_at: '2026-12-11T14:00:00.000Z', ends_at: '2026-12-11T15:30:00.000Z' })
    // across the DST change the local time stays 9:00 AM
    expect(moveEventToDay({ starts_at: '2026-10-30T13:00:00.000Z', ends_at: null }, '2026-11-02').starts_at).toBe('2026-11-02T14:00:00.000Z')
  })
})

describe('month-end billing dates', () => {
  const svc = (start: string, next: string, f: 'monthly' | 'quarterly' | 'annual' = 'monthly') =>
    ({ id: 's', status: 'active', start_date: start, next_billing_date: next, billing_frequency: f, monthly_price_cents: 2000 }) as ClientService
  it('a plan on the 31st returns to the 31st after a short month (no drift to the 28th)', () => {
    expect(duePeriods(svc('2026-01-31', '2026-01-31'), [], '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'])
  })
  it('keeps the original day when resuming from a short-month date', () => {
    expect(billingDay(svc('2026-01-31', '2026-02-28'))).toBe(31)
    expect(billingDay(svc('2026-01-30', '2026-02-28'))).toBe(30)
    expect(duePeriods(svc('2026-01-30', '2026-02-28'), [], '2026-04-30')).toEqual(['2026-02-28', '2026-03-30', '2026-04-30'])
  })
  it('leap years and quarterly / annual plans', () => {
    expect(addBillingMonths('2028-01-31', 1, 31)).toBe('2028-02-29')
    expect(addBillingMonths('2026-11-30', 3, 31)).toBe('2027-02-28')
    expect(addBillingMonths('2027-02-28', 12, 29)).toBe('2028-02-29')
    expect(duePeriods(svc('2026-08-31', '2026-08-31', 'quarterly'), [], '2027-06-01')).toEqual(['2026-08-31', '2026-11-30', '2027-02-28', '2027-05-31'])
  })
  it('an owner-chosen billing day different from the start day is respected', () => {
    expect(billingDay(svc('2026-01-31', '2026-03-15'))).toBe(15)
    expect(duePeriods(svc('2026-01-17', '2026-03-01'), [], '2026-05-01')).toEqual(['2026-03-01', '2026-04-01', '2026-05-01'])
  })
  it('ordinary days are unchanged', () => {
    expect(duePeriods(svc('2026-01-15', '2026-01-15'), [], '2026-04-15')).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15'])
  })
})
