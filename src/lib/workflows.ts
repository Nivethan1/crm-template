import { db } from './db'
import type { Lead, Client, ClientService, Quote, Invoice, Project } from './types'
import type { AppSettings } from './settings'
import { WON_STAGE } from './settings'
import { task } from './automation'
import { today, addDaysStr, nowIso, fmtDay } from './dates'
import { nextNumber, periodAmount, duePeriods, billingDay, addBillingMonths } from './finance'

export interface WonOptions {
  createProject: boolean
  projectTitle: string
  agreedPrice: number | null
  packageKey: string | null
  monthlyPrice: number | null
  billingFrequency: 'monthly' | 'quarterly' | 'annual'
  serviceStart: string
  onboardingTasks: boolean
  createInvoice: boolean
  /** Copied into a new project (or into its empty fields). */
  projectScope?: string | null
  revisionTerms?: string | null
  /** Hold the monthly plan (paused) until the project is marked Published, instead of starting on serviceStart. */
  serviceAtLaunch?: boolean
}

/** Marks a monthly plan that is waiting for the website to go live. */
export const LAUNCH_NOTE = 'Starts when the website launches.'

const converting = new Map<string, Promise<Client>>()

/**
 * Lead → client conversion. Safe to retry: it reuses the client (the DB also enforces one client per lead), the project
 * (same client and title), the monthly plan (same package, unless cancelled) and the onboarding tasks (dedupe keys).
 * A second call while one is still running (a double click) waits for the first instead of racing it.
 */
export function convertLead(lead: Lead, s: AppSettings, o: WonOptions): Promise<Client> {
  const running = converting.get(lead.id)
  if (running) return running
  const p = convertLeadOnce(lead, s, o).finally(() => converting.delete(lead.id))
  converting.set(lead.id, p)
  return p
}

async function convertLeadOnce(lead: Lead, s: AppSettings, o: WonOptions): Promise<Client> {
  const clients = await db.list('clients')
  let client = clients.find((c) => c.id === lead.client_id || c.lead_id === lead.id)
  if (!client) {
    client = await db.insert('clients', {
      lead_id: lead.id, business_name: lead.business_name, contact_name: lead.contact_name, email: lead.email, phone: lead.phone,
      address: lead.address, website: lead.website, acquired_on: today(), status: 'onboarding', notes: lead.notes,
    })
  }
  if (lead.client_id !== client.id || lead.stage !== WON_STAGE) {
    await db.update('leads', lead.id, { client_id: client.id, stage: WON_STAGE })
    if (lead.stage !== WON_STAGE) await db.insert('activities', { kind: 'stage_change', lead_id: lead.id, client_id: client.id, subject: `${lead.stage} → ${WON_STAGE}`, occurred_at: nowIso() })
  }
  // transfer consultations, pricing history, quotes
  for (const c of (await db.list('consultations')).filter((x) => x.lead_id === lead.id && !x.client_id)) await db.update('consultations', c.id, { client_id: client.id })
  for (const p of (await db.list('pricing_records')).filter((x) => x.lead_id === lead.id && !x.client_id)) await db.update('pricing_records', p.id, { client_id: client.id })
  for (const q of (await db.list('quotes')).filter((x) => x.lead_id === lead.id && !x.client_id)) await db.update('quotes', q.id, { client_id: client.id })

  if (o.createProject) {
    const existing = (await db.list('projects')).find((p) => p.client_id === client!.id && p.title === o.projectTitle)
    if (existing) {
      const fill: Partial<Project> = {}
      if (!existing.scope && o.projectScope) fill.scope = o.projectScope
      if (!existing.revision_terms && o.revisionTerms) fill.revision_terms = o.revisionTerms
      if (existing.price_cents == null && o.agreedPrice != null) fill.price_cents = o.agreedPrice
      if (Object.keys(fill).length) await db.update('projects', existing.id, fill)
    } else {
      const consult = (await db.list('consultations')).filter((x) => x.lead_id === lead.id).pop()
      await db.insert('projects', {
        client_id: client.id, consultation_id: consult?.id ?? null, title: o.projectTitle, stage: 'Requirements', price_cents: o.agreedPrice,
        scope: o.projectScope ?? null, revision_terms: o.revisionTerms ?? null,
        checklist: DEFAULT_CHECKLIST.map((label) => ({ label, done: false })),
      })
    }
  }
  if (o.packageKey && o.monthlyPrice != null) {
    const services = await db.list('client_services')
    const pkg = s.packages.find((p) => p.key === o.packageKey)
    if (!services.some((x) => x.client_id === client!.id && x.package_key === o.packageKey && x.status !== 'cancelled')) {
      await db.insert('client_services', {
        client_id: client.id, package_key: o.packageKey, name: pkg?.name ?? o.packageKey, inclusions: pkg?.inclusions ?? [],
        monthly_price_cents: o.monthlyPrice, billing_frequency: o.billingFrequency, start_date: o.serviceStart, next_billing_date: o.serviceStart,
        ...(o.serviceAtLaunch ? { status: 'paused' as const, notes: LAUNCH_NOTE } : { status: 'active' as const }),
      })
    }
  }
  if (o.onboardingTasks) {
    const items = ['Collect logo, photos and content', 'Confirm scope and revision terms in writing', 'Set up domain and hosting', 'Build first version', 'Client review']
    for (const [i, title] of items.entries())
      await db.insert('tasks', task({ type: i < 3 ? 'General task' : 'Website development', title: `${title} — ${client.business_name}`, client_id: client.id, due_date: addDaysStr(today(), i * 2 + 1), dedupe_key: `onboard:${client.id}:${i}` })).catch(() => {})
  }
  // cancel obsolete prospecting reminders
  for (const t of (await db.list('tasks')).filter((t) => t.lead_id === lead.id && t.status === 'open' && ['Cold call', 'Email', 'Website demonstration'].includes(t.type)))
    await db.update('tasks', t.id, { status: 'cancelled' })
  if (o.createInvoice && o.agreedPrice) {
    await createInvoice(s, client, [{ description: o.projectTitle || 'Website development', kind: 'one_time', qty: 1, unit_cents: o.agreedPrice }], { status: 'draft' })
  }
  return client
}

/**
 * The website went live: the client becomes active, and monthly plans that haven't been billed yet
 * start on the launch date (including plans held for launch). Returns what changed, for a toast.
 * Launch follow-up tasks are created by reconcile().
 */
export async function launchProject(project: Pick<Project, 'client_id'>, launchedOn: string): Promise<string[]> {
  const done: string[] = []
  const client = (await db.list('clients')).find((c) => c.id === project.client_id)
  if (client && client.status === 'onboarding') { await db.update('clients', client.id, { status: 'active' }); done.push('client is now active') }
  const invoices = await db.list('invoices')
  for (const sv of (await db.list('client_services')).filter((x) => x.client_id === project.client_id)) {
    const waiting = sv.status === 'paused' && sv.notes === LAUNCH_NOTE
    if (!waiting && sv.status !== 'active') continue
    if (invoices.some((i) => i.client_service_id === sv.id && i.status !== 'void')) continue // already billing
    if (!waiting && sv.start_date === launchedOn) continue
    await db.update('client_services', sv.id, { status: 'active', start_date: launchedOn, next_billing_date: launchedOn, ...(waiting ? { notes: null } : {}) })
    done.push(`${sv.name} billing starts ${fmtDay(launchedOn)}`)
  }
  return done
}

export const DEFAULT_CHECKLIST = [
  'Requirements confirmed', 'Content and images received', 'Design approved', 'Pages built', 'Mobile responsive check', 'Contact forms tested',
  'SEO metadata & structured data', 'Accessibility check', 'Performance check', 'Domain connected & SSL', 'Analytics / Search Console', 'Client approval', 'Launched',
]

export function paymentInstructions(s: AppSettings): string {
  if (!s.payment_email) return s.payment_instructions.replace('{{payment_email}}', '[payment email not set — add it in Settings]')
  return s.payment_instructions.replace('{{payment_email}}', s.payment_email)
}

export async function createInvoice(s: AppSettings, client: Pick<Client, 'id' | 'business_name' | 'contact_name' | 'email' | 'phone' | 'address'>, items: Invoice['items'], extra: Partial<Invoice> = {}): Promise<Invoice> {
  const all = await db.list('invoices')
  return db.insert('invoices', {
    number: nextNumber(s.numbering.invoice_prefix, all.map((i) => i.number)),
    client_id: client.id, issue_date: today(), due_date: addDaysStr(today(), s.invoice_defaults.due_days), status: 'draft', items,
    discount_cents: 0, tax_rate_bp: s.tax.enabled && s.tax.confirmed ? s.tax.rate_bp : 0, tax_label: s.tax.enabled && s.tax.confirmed ? s.tax.label : null,
    notes: s.invoice_defaults.notes, payment_instructions: paymentInstructions(s),
    recipient: { business_name: client.business_name, contact_name: client.contact_name, email: client.email, phone: client.phone, address: client.address },
    ...extra,
  })
}

/** Creates the invoice for an accepted quote, or returns the one that already exists (never a duplicate). */
export async function invoiceFromQuote(s: AppSettings, q: Quote, client: Client): Promise<Invoice> {
  const existing = (await db.list('invoices')).find((i) => i.quote_id === q.id && i.status !== 'void')
  if (existing) return existing
  // Only immediate charges go on the first invoice. Recurring services are billed per period via client services.
  const items = q.items.filter((i) => i.kind !== 'recurring')
  return createInvoice(s, client, items, { quote_id: q.id, discount_cents: q.discount_cents, tax_rate_bp: q.tax_rate_bp, tax_label: q.tax_label })
}

/** Idempotent recurring invoice draft for one service period. */
export async function recurringInvoice(s: AppSettings, svc: ClientService, client: Client, period: string): Promise<Invoice | null> {
  const all = await db.list('invoices')
  if (all.some((i) => i.client_service_id === svc.id && i.period_start === period && i.status !== 'void')) return null
  const months = { monthly: 1, quarterly: 3, annual: 12 }[svc.billing_frequency]
  const inv = await createInvoice(s, client, [{ description: `${svc.name} — ${periodLabel(period, months, billingDay(svc))}`, kind: 'recurring', qty: 1, unit_cents: periodAmount(svc) }], {
    client_service_id: svc.id, period_start: period, issue_date: period > today() ? today() : period, due_date: addDaysStr(period, s.invoice_defaults.due_days),
  })
  const next = addBillingMonths(period, months, billingDay(svc))
  if (!svc.next_billing_date || svc.next_billing_date <= period) await db.update('client_services', svc.id, { next_billing_date: next })
  return inv
}

/** Customer-friendly service period, e.g. "Dec 15, 2026 – Jan 14, 2027". */
export function periodLabel(start: string, months: number, day = Number(start.slice(8, 10))): string {
  return `${fmtDay(start)} – ${fmtDay(addDaysStr(addBillingMonths(start, months, day), -1))}`
}

/**
 * Prepares DRAFT invoices for monthly-plan periods starting within `daysAhead` days. Never sends anything.
 * Idempotent: one invoice per service period (also enforced by a unique index in the database).
 */
export async function prepareRecurringDrafts(s: AppSettings, services: ClientService[], clients: Client[], invoices: Invoice[], daysAhead: number): Promise<number> {
  let n = 0
  for (const svc of services) {
    const client = clients.find((c) => c.id === svc.client_id)
    if (!client) continue
    for (const period of duePeriods(svc, invoices, addDaysStr(today(), daysAhead)).slice(0, 3)) {
      const inv = await recurringInvoice(s, svc, client, period).catch(() => null)
      if (inv) n++
    }
  }
  return n
}
