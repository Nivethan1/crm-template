import type { ClientService, Invoice, Payment, BillingFrequency, Quote } from './types'
import { computeTotals } from './money'
import { today, addMonthsStr, addDaysStr, daysBetween } from './dates'

export const FREQ_MONTHS: Record<BillingFrequency, number> = { monthly: 1, quarterly: 3, annual: 12 }

/** MRR: active recurring agreements, normalized to monthly. monthly_price_cents is always stored per month. */
export function computeMRR(services: ClientService[]): number {
  return services.filter((s) => s.status === 'active').reduce((a, s) => a + s.monthly_price_cents, 0)
}

/** Amount billed per invoice for a service (monthly price × months in period). */
export function periodAmount(s: ClientService): number { return s.monthly_price_cents * FREQ_MONTHS[s.billing_frequency] }

export function invoiceTotal(inv: Pick<Invoice, 'items' | 'discount_cents' | 'tax_rate_bp'>): number {
  return computeTotals(inv.items, inv.discount_cents, inv.tax_rate_bp, true).totalDueNow
}

export function paidOn(invId: string, payments: Payment[]): number {
  return payments.filter((p) => p.invoice_id === invId).reduce((a, p) => a + p.amount_cents, 0)
}

export type InvoiceDisplayStatus = 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'void'

/** Derived status — never stored, so it cannot drift from the payment records. */
export function invoiceStatus(inv: Invoice, payments: Payment[], on = today()): InvoiceDisplayStatus {
  if (inv.status === 'void') return 'void'
  if (inv.status === 'draft') return 'draft'
  const total = invoiceTotal(inv)
  const paid = paidOn(inv.id, payments)
  if (paid >= total && total > 0) return 'paid'
  if (inv.due_date && inv.due_date < on) return 'overdue'
  if (paid > 0) return 'partially_paid'
  return 'sent'
}

export function balance(inv: Invoice, payments: Payment[]): number {
  if (inv.status === 'void') return 0
  return Math.max(0, invoiceTotal(inv) - paidOn(inv.id, payments))
}

const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate() // m is 1-based

/**
 * The plan's billing day of the month. A plan that started on the 29th–31st keeps that day even after a short
 * month moved one period to the month's last day (Jan 31 → Feb 28 → Mar 31, never stuck on the 28th).
 * If the owner set the next billing date to a different day, that day wins.
 */
export function billingDay(s: Pick<ClientService, 'start_date' | 'next_billing_date'>): number {
  const ref = s.next_billing_date ?? s.start_date
  const [y, m, d] = ref.split('-').map(Number)
  const startDay = Number(s.start_date?.slice(8, 10)) || d
  return d === Math.min(startDay, lastDayOf(y, m)) ? startDay : d
}

/** `d` moved by `months`, landing on `day` of that month (or its last day if the month is shorter). */
export function addBillingMonths(d: string, months: number, day: number): string {
  const [y, m] = d.split('-').map(Number)
  const idx = y * 12 + (m - 1) + months
  const yy = Math.floor(idx / 12), mm = (idx % 12) + 1
  return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, lastDayOf(yy, mm))).padStart(2, '0')}`
}

/** Billing periods due on or before `upTo` that have no invoice yet (idempotent: keyed by service + period_start). */
export function duePeriods(s: ClientService, invoices: Invoice[], upTo = today()): string[] {
  if (s.status !== 'active' || !s.next_billing_date) return []
  const existing = new Set(invoices.filter((i) => i.client_service_id === s.id && i.status !== 'void').map((i) => i.period_start))
  const out: string[] = []
  const day = billingDay(s)
  let d = s.next_billing_date
  let guard = 0
  while (d <= upTo && guard++ < 24) {
    if (!existing.has(d)) out.push(d)
    d = addBillingMonths(d, FREQ_MONTHS[s.billing_frequency], day)
  }
  return out
}

export function nextNumber(prefix: string, existing: string[]): string {
  const year = new Date().getFullYear()
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${year}-(\\d+)$`)
  const max = existing.reduce((m, n) => { const x = re.exec(n); return x ? Math.max(m, Number(x[1])) : m }, 0)
  return `${prefix}${year}-${String(max + 1).padStart(4, '0')}`
}

export interface PaymentBoard {
  /** Sent, unpaid invoices past their due date, most late first. */
  overdue: { inv: Invoice; balance: number; daysLate: number }[]
  /** Sent, unpaid invoices due from today through the next `days` days. */
  dueSoon: { inv: Invoice; balance: number }[]
  /** Draft invoices that haven't been sent to the customer yet. */
  drafts: { inv: Invoice; total: number }[]
  /** Accepted quotes with a one-time amount and no (non-void) invoice yet. */
  toInvoice: { quote: Quote; total: number }[]
  /** Active monthly plans whose next billing date falls within the window. */
  billing: { service: ClientService; date: string; amount: number }[]
}

/** Everything that stands between the owner and getting paid, in one place (dashboard "Getting paid"). */
export function paymentBoard(invoices: Invoice[], payments: Payment[], quotes: Quote[], services: ClientService[], on = today(), days = 7): PaymentBoard {
  const end = addDaysStr(on, days)
  const open = invoices.filter((i) => ['sent', 'partially_paid', 'overdue'].includes(invoiceStatus(i, payments, on)))
  const invoiced = new Set(invoices.filter((i) => i.quote_id && i.status !== 'void').map((i) => i.quote_id))
  return {
    overdue: open.filter((i) => invoiceStatus(i, payments, on) === 'overdue')
      .map((inv) => ({ inv, balance: balance(inv, payments), daysLate: daysBetween(inv.due_date!, on) }))
      .sort((a, b) => b.daysLate - a.daysLate),
    dueSoon: open.filter((i) => i.due_date && i.due_date >= on && i.due_date <= end)
      .map((inv) => ({ inv, balance: balance(inv, payments) }))
      .sort((a, b) => (a.inv.due_date! < b.inv.due_date! ? -1 : 1)),
    drafts: invoices.filter((i) => i.status === 'draft').map((inv) => ({ inv, total: invoiceTotal(inv) })),
    toInvoice: quotes.filter((q) => q.status === 'accepted' && !invoiced.has(q.id))
      .map((quote) => ({ quote, total: computeTotals(quote.items, quote.discount_cents, quote.tax_rate_bp).totalDueNow }))
      .filter((x) => x.total > 0),
    billing: services.filter((s) => s.status === 'active' && s.next_billing_date && s.next_billing_date <= end)
      .map((service) => ({ service, date: service.next_billing_date!, amount: periodAmount(service) }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
  }
}

/**
 * Dates to use when a draft is actually sent. A one-time draft that sat for a while moves to today and keeps
 * the same number of days to pay; monthly-plan invoices keep their billing-period dates.
 */
export function issueDates(inv: Pick<Invoice, 'issue_date' | 'due_date' | 'client_service_id'>, on = today()): { issue_date: string; due_date: string | null } {
  if (inv.client_service_id || !inv.issue_date || inv.issue_date >= on) return { issue_date: inv.issue_date, due_date: inv.due_date }
  const gap = inv.due_date ? Math.max(0, daysBetween(inv.issue_date, inv.due_date)) : null
  return { issue_date: on, due_date: gap == null ? inv.due_date : addDaysStr(on, gap) }
}

/** Which reminder email fits how late an invoice is (matches the payment chase schedule). */
export function reminderTemplateFor(daysLate: number): string {
  return daysLate >= 30 ? 'invoice_final' : daysLate >= 10 ? 'invoice_reminder_2' : 'invoice_reminder'
}

/** Revenue tracked against an optional registration threshold (Settings → Payments & tax). */
export interface TaxThresholdTracker { quarters: { label: string; cents: number }[]; total: number; maxQuarter: number; threshold: number }

/** Amounts billed (issued, non-void invoices by invoice date, before tax) in the current and previous three calendar quarters. */
export function taxThresholdTracker(invoices: Invoice[], on = today(), threshold = 0): TaxThresholdTracker {
  const y = Number(on.slice(0, 4)), q = Math.floor((Number(on.slice(5, 7)) - 1) / 3)
  const quarters = [3, 2, 1, 0].map((back) => {
    const idx = y * 4 + q - back, yy = Math.floor(idx / 4), qq = idx % 4
    const start = `${yy}-${String(qq * 3 + 1).padStart(2, '0')}-01`, end = addMonthsStr(start, 3)
    const cents = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void' && i.issue_date >= start && i.issue_date < end)
      .reduce((a, i) => { const t = computeTotals(i.items, i.discount_cents, i.tax_rate_bp, true); return a + t.totalDueNow - t.tax }, 0)
    return { label: `${yy} Q${qq + 1}`, cents }
  })
  return { quarters, total: quarters.reduce((a, x) => a + x.cents, 0), maxQuarter: Math.max(...quarters.map((x) => x.cents)), threshold }
}
