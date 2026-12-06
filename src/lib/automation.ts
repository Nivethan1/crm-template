// Reminder reconciliation. The free hosting stack has no reliable background scheduler, so reminders are
// calculated when the app opens (and after relevant changes). These are IN-APP reminders, not push/email notifications.
// Every generated task carries a deterministic `dedupe_key`, so running this repeatedly never creates duplicates.

import type { Lead, Task, Demo, Domain, Invoice, Payment, ClientService, Quote, Client, Project, Expense, Activity } from './types'
import type { AppSettings } from './settings'
import { WON_STAGE, LOST_STAGE } from './settings'
import { addDaysStr, addMonthsStr, addBusinessDays, today, fmtDay, daysBetween } from './dates'
import { invoiceStatus, balance, invoiceTotal } from './finance'
import { formatMoney, computeTotals } from './money'

export type NewTask = Omit<Task, 'id' | 'created_at' | 'updated_at'>

export interface ReconcileInput {
  settings: AppSettings
  leads: Lead[]
  clients: Client[]
  tasks: Task[]
  demos: Demo[]
  domains: Domain[]
  invoices: Invoice[]
  payments: Payment[]
  services: ClientService[]
  quotes: Quote[]
  projects?: Project[]
  expenses?: Expense[]
  on?: string
}

export interface ReconcileOutput { create: NewTask[]; cancel: string[]; complete: string[]; expireDemos: string[]; expireQuotes: string[] }

const PROSPECTING_TYPES = new Set(['Cold call', 'Email', 'Follow-up', 'Website demonstration'])
const LIVE_STAGES = ['Published', 'Maintenance']

/** Groups recurring expenses by vendor (or description/category) — a safe key for dedupe_key. */
export function expenseKey(e: Pick<Expense, 'vendor' | 'description' | 'category'>): string {
  return (e.vendor || e.description || e.category).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'expense'
}
const INVOICE_DUE_STAGES = ['Approved', ...LIVE_STAGES]

/** One-time work billed to a client so far (non-void invoices that aren't monthly-plan bills). */
export function invoicedForProjects(clientId: string, invoices: Invoice[]): number {
  return invoices.filter((x) => x.client_id === clientId && x.status !== 'void' && !x.client_service_id).reduce((a, x) => a + invoiceTotal(x), 0)
}

/** Payment follow-up schedule for a sent, unpaid invoice: days after the due date and what to do. */
export const PAYMENT_CHASE = [
  { days: 0, title: 'Payment due today', note: 'Check your incoming payments. If it arrived, open the invoice and record the payment.' },
  { days: 3, title: 'Send a friendly payment reminder', note: 'Email → template "Invoice reminder" → pick this invoice.' },
  { days: 10, title: 'Second payment reminder — call and email', note: 'Call first, then email with template "Payment reminder (second)".' },
  { days: 30, title: 'Final payment notice', note: 'Call, then email with template "Final payment notice". Consider pausing their monthly plan until it is paid.' },
] as const

/** Index of the furthest follow-up step reached for an invoice due on `due` (-1 = not due yet). */
export function chaseStage(due: string, on: string): number {
  let s = -1
  PAYMENT_CHASE.forEach((c, k) => { if (addDaysStr(due, c.days) <= on) s = k })
  return s
}

export function task(partial: Partial<NewTask> & { title: string; type: string }): NewTask {
  return { lead_id: null, client_id: null, due_date: null, due_time: null, priority: 'medium', status: 'open', notes: null, completed_at: null, dedupe_key: null, ...partial }
}

export function reconcile(i: ReconcileInput): ReconcileOutput {
  const on = i.on ?? today()
  const a = i.settings.automation
  const keys = new Set(i.tasks.map((t) => t.dedupe_key).filter(Boolean))
  const create: NewTask[] = []
  const add = (t: NewTask) => { if (t.dedupe_key && !keys.has(t.dedupe_key)) { keys.add(t.dedupe_key); create.push(t) } }

  // Demos: follow-up + expiry review; mark expired.
  const expireDemos: string[] = []
  const leadById = new Map(i.leads.map((l) => [l.id, l]))
  for (const d of i.demos) {
    const lead = leadById.get(d.lead_id)
    if (!lead || lead.archived_at) continue
    if (d.status === 'sent' && d.sent_on) {
      add(task({ type: 'Follow-up', title: `Follow up on demo — ${lead.business_name}`, lead_id: lead.id, due_date: addDaysStr(d.sent_on, a.demo_followup_days), priority: 'high', dedupe_key: `demo-followup:${d.id}:${d.sent_on}` }))
      if (d.expires_on) add(task({ type: 'Website demonstration', title: `Demo expires today — review ${lead.business_name}`, lead_id: lead.id, due_date: d.expires_on, dedupe_key: `demo-expiry:${d.id}:${d.expires_on}` }))
    }
    if (['sent', 'ready', 'feedback'].includes(d.status) && d.expires_on && d.expires_on < on) expireDemos.push(d.id)
  }

  // Domain renewals
  const clientById = new Map(i.clients.map((c) => [c.id, c]))
  for (const dm of i.domains) {
    if (!dm.renewal_date) continue
    const notice = addDaysStr(dm.renewal_date, -a.domain_renewal_notice_days)
    if (notice <= on && dm.renewal_date >= addDaysStr(on, -30)) {
      add(task({ type: 'Domain renewal', title: `Domain renewal: ${dm.domain} (${fmtShort(dm.renewal_date)})`, client_id: dm.client_id, due_date: notice < on ? on : notice, priority: 'high', dedupe_key: `domain-renewal:${dm.id}:${dm.renewal_date}`, notes: `${dm.ownership === 'agency' ? 'Agency-managed' : 'Customer-owned'} — ${dm.provider ?? 'provider unknown'}` }))
    }
  }

  // Getting paid: follow up on every sent, unpaid invoice — on the due date, then 3, 10 and 30 days late.
  // Only the furthest step reached is created; earlier open steps are closed as superseded (below).
  if (a.overdue_invoice_tasks) {
    for (const inv of i.invoices) {
      const st = invoiceStatus(inv, i.payments, on)
      if (!inv.due_date || !['sent', 'partially_paid', 'overdue'].includes(st)) continue
      const k = chaseStage(inv.due_date, on)
      if (k < 0) continue
      const c = PAYMENT_CHASE[k]
      const late = c.days ? `, ${daysBetween(inv.due_date, on)} days late` : ''
      add(task({ type: 'Invoice reminder', title: `${c.title}: ${inv.number} — ${inv.recipient?.business_name ?? ''} (${formatMoney(balance(inv, i.payments))} owing${late})`, client_id: inv.client_id, due_date: on, priority: k === 0 ? 'medium' : 'high', notes: c.note, dedupe_key: `pay-chase:${inv.id}:${k}` }))
    }
  }

  // Accepted quotes that haven't been invoiced yet — money agreed but not yet billed.
  const invoicedQuotes = new Set(i.invoices.filter((x) => x.quote_id && x.status !== 'void').map((x) => x.quote_id))
  for (const q of i.quotes) {
    if (q.status !== 'accepted' || invoicedQuotes.has(q.id)) continue
    const due = computeTotals(q.items, q.discount_cents, q.tax_rate_bp).totalDueNow
    if (due <= 0) continue
    add(task({ type: 'Invoice reminder', title: `Invoice the accepted quote ${q.number} — ${q.recipient?.business_name ?? ''} (${formatMoney(due)})`, lead_id: q.lead_id, client_id: q.client_id, due_date: on, priority: 'high', notes: 'Open the quote and click "Create invoice" (or create it with the agreed deposit).', dedupe_key: `quote-invoice:${q.id}` }))
  }

  // Website projects: deadline warnings, launch follow-ups, and billing the rest of the price.
  for (const p of i.projects ?? []) {
    const who = clientById.get(p.client_id)?.business_name ?? ''
    const live = LIVE_STAGES.includes(p.stage)
    if (!live && p.deadline) {
      if (p.deadline < on) add(task({ type: 'Website development', title: `Missed deadline (${fmtShort(p.deadline)}): ${p.title} — tell ${who || 'the client'} the new date and update it`, client_id: p.client_id, due_date: on, priority: 'high', dedupe_key: `project-late:${p.id}:${p.deadline}` }))
      else if (addDaysStr(p.deadline, -7) <= on) add(task({ type: 'Website development', title: `Deadline ${fmtShort(p.deadline)}: ${p.title}`, client_id: p.client_id, due_date: addDaysStr(p.deadline, -2) > on ? addDaysStr(p.deadline, -2) : on, priority: 'high', dedupe_key: `project-deadline:${p.id}:${p.deadline}` }))
    }
    if (live && p.launched_on && p.launched_on >= addDaysStr(on, -30)) {
      add(task({ type: 'Email', title: `Send the "website is live" email — ${who}`, client_id: p.client_id, due_date: p.launched_on > on ? p.launched_on : on, notes: 'Email → template "Website completion" (it includes a friendly ask for a Google review).', dedupe_key: `launch-email:${p.id}` }))
      add(task({ type: 'Follow-up', title: `Check in with ${who}: happy with the site? Ask for a Google review if they haven't left one`, client_id: p.client_id, due_date: addDaysStr(p.launched_on, 14), dedupe_key: `review-ask:${p.id}` }))
    }
    if (INVOICE_DUE_STAGES.includes(p.stage) && p.price_cents && p.price_cents > 0) {
      const rest = p.price_cents - invoicedForProjects(p.client_id, i.invoices)
      if (rest > 0) add(task({ type: 'Invoice reminder', title: `Invoice the rest of the website price: ${formatMoney(rest)} — ${who}`, client_id: p.client_id, due_date: on, priority: 'high', notes: `Agreed price ${formatMoney(p.price_cents)}; invoiced so far ${formatMoney(p.price_cents - rest)}.`, dedupe_key: `project-invoice:${p.id}` }))
    }
  }

  // Recurring expenses (subscriptions, hosting): remind to log this month's charge, one month after the last one.
  const month = on.slice(0, 7), prevMonth = addMonthsStr(`${month}-01`, -1).slice(0, 7)
  const recurring = new Map<string, Expense>()
  for (const e of (i.expenses ?? []).filter((x) => x.recurring)) {
    const k = expenseKey(e), cur = recurring.get(k)
    if (!cur || e.date > cur.date) recurring.set(k, e)
  }
  for (const [k, last] of recurring) {
    if (last.date.slice(0, 7) !== prevMonth) continue // already logged this month, or no longer recorded
    const due = addMonthsStr(last.date, 1)
    if (due > on) continue
    add(task({ type: 'General task', title: `Record this month's ${last.vendor || last.description || last.category} expense (last time ${formatMoney(last.amount_cents)} on ${fmtShort(last.date)})`, due_date: due, dedupe_key: `expense-recur:${k}:${month}` }))
  }

  // Draft invoices waiting to be sent (e.g. prepared automatically for a monthly plan)
  for (const inv of i.invoices) {
    if (inv.status !== 'draft') continue
    add(task({ type: 'Invoice reminder', title: `Review and send invoice ${inv.number} — ${inv.recipient?.business_name ?? ''} (${formatMoney(invoiceTotal(inv))})`, client_id: inv.client_id, due_date: inv.issue_date > on ? inv.issue_date : on, priority: 'high', dedupe_key: `invoice-send:${inv.id}` }))
  }

  // Monthly service work: billing + package checklists for the upcoming period
  for (const s of i.services) {
    if (s.status !== 'active' || !s.next_billing_date) continue
    const start = addDaysStr(s.next_billing_date, -a.service_task_days_before)
    if (start > on) continue
    const c = clientById.get(s.client_id)
    const who = c?.business_name ?? 'client'
    const period = s.next_billing_date
    add(task({ type: 'Invoice reminder', title: `Bill ${s.name} — ${who} (period ${fmtShort(period)})`, client_id: s.client_id, due_date: period, dedupe_key: `service-bill:${s.id}:${period}` }))
    for (const [j, item] of serviceChecklist(s).entries()) {
      add(task({ type: item.type, title: `${item.title} — ${who}`, client_id: s.client_id, due_date: period, priority: 'low', dedupe_key: `service-work:${s.id}:${period}:${j}` }))
    }
  }

  // Quotes: follow up on sent quotes; expire past-due quotes.
  const expireQuotes: string[] = []
  for (const q of i.quotes) {
    if (q.status === 'sent') {
      add(task({ type: 'Follow-up', title: `Follow up on quote ${q.number} — ${q.recipient?.business_name ?? ''}`, lead_id: q.lead_id, client_id: q.client_id, due_date: addDaysStr(q.issue_date, a.quote_followup_days), dedupe_key: `quote-followup:${q.id}` }))
      if (q.expiry_date && q.expiry_date < on) expireQuotes.push(q.id)
    }
  }

  // Cancel obsolete prospecting tasks for closed / archived / do-not-contact leads.
  const cancel: string[] = []
  for (const t of i.tasks) {
    if (t.status !== 'open' || !t.lead_id || !PROSPECTING_TYPES.has(t.type)) continue
    const l = leadById.get(t.lead_id)
    if (!l) continue
    if (l.archived_at || l.do_not_contact || l.unsubscribed || l.stage === LOST_STAGE || (l.stage === WON_STAGE && t.type !== 'Follow-up')) cancel.push(t.id)
  }

  // Close generated reminders whose reason has gone away (quote answered, invoice paid, period billed, demo answered).
  const complete: string[] = []
  const quoteById = new Map(i.quotes.map((q) => [q.id, q]))
  const invById = new Map(i.invoices.map((x) => [x.id, x]))
  const projById = new Map((i.projects ?? []).map((x) => [x.id, x]))
  const demoById = new Map(i.demos.map((x) => [x.id, x]))
  const billed = new Set(i.invoices.filter((x) => x.client_service_id && x.period_start && x.status !== 'void').map((x) => `${x.client_service_id}:${x.period_start}`))
  for (const t of i.tasks) {
    if (t.status !== 'open' || !t.dedupe_key || cancel.includes(t.id)) continue
    const [kind, id, period] = t.dedupe_key.split(':')
    if (kind === 'quote-followup') {
      const q = quoteById.get(id)
      if (!q || q.status === 'draft') cancel.push(t.id)
      else if (q.status !== 'sent') complete.push(t.id)
    } else if (kind === 'invoice-overdue') {
      const inv = invById.get(id)
      const st = inv ? invoiceStatus(inv, i.payments, on) : 'void'
      if (st === 'paid') complete.push(t.id)
      else cancel.push(t.id) // replaced by the pay-chase schedule
    } else if (kind === 'pay-chase') {
      const inv = invById.get(id)
      const st = inv ? invoiceStatus(inv, i.payments, on) : 'void'
      if (st === 'paid') complete.push(t.id)
      else if (st === 'void' || st === 'draft') cancel.push(t.id)
      else if (inv?.due_date && chaseStage(inv.due_date, on) > Number(period)) cancel.push(t.id) // superseded by a later step
    } else if ((kind === 'project-deadline' || kind === 'project-late') && i.projects) {
      const p = projById.get(id)
      if (!p) cancel.push(t.id)
      else if (LIVE_STAGES.includes(p.stage)) complete.push(t.id)
      else if (p.deadline !== period) cancel.push(t.id) // deadline moved; a new reminder is made for the new date
      else if (kind === 'project-deadline' && p.deadline < on) cancel.push(t.id) // replaced by the missed-deadline task
    } else if (kind === 'project-invoice' && i.projects) {
      const p = projById.get(id)
      if (!p || !p.price_cents) cancel.push(t.id)
      else if (invoicedForProjects(p.client_id, i.invoices) >= p.price_cents) complete.push(t.id)
    } else if (kind === 'expense-recur' && i.expenses) {
      if (i.expenses.some((e) => expenseKey(e) === id && e.date.startsWith(period))) complete.push(t.id)
    } else if (kind === 'quote-invoice') {
      const q = quoteById.get(id)
      if (!q || q.status !== 'accepted') cancel.push(t.id)
      else if (invoicedQuotes.has(id)) complete.push(t.id)
    } else if (kind === 'invoice-send') {
      const inv = invById.get(id)
      if (!inv || inv.status === 'void') cancel.push(t.id)
      else if (inv.status !== 'draft') complete.push(t.id)
    } else if (kind === 'service-bill') {
      if (billed.has(`${id}:${period}`)) complete.push(t.id)
    } else if (kind === 'demo-followup') {
      const d = demoById.get(id)
      if (!d) cancel.push(t.id)
      else if (['feedback', 'accepted', 'declined'].includes(d.status)) complete.push(t.id)
    }
  }

  return { create, cancel, complete, expireDemos, expireQuotes }
}

/** Organizes work only — never marks SEO/AEO/maintenance as done. */
export function serviceChecklist(s: Pick<ClientService, 'package_key' | 'inclusions'>): { title: string; type: string }[] {
  switch (s.package_key) {
    case 'hosting': return [{ title: 'Hosting check (uptime, SSL, renewals)', type: 'Hosting renewal' }]
    case 'essential': return [{ title: 'Monthly SEO review', type: 'SEO maintenance' }, { title: 'Monthly AEO review', type: 'AEO maintenance' }]
    case 'growth': return [
      { title: 'Monthly SEO review + advanced SEO tasks', type: 'SEO maintenance' }, { title: 'Monthly AEO review + advanced AEO tasks', type: 'AEO maintenance' },
      { title: 'Monthly performance report', type: 'General task' }, { title: 'Agreed website maintenance', type: 'Website revision' },
    ]
    default: return (s.inclusions ?? []).slice(0, 8).map((x) => ({ title: x, type: /seo/i.test(x) ? 'SEO maintenance' : /aeo/i.test(x) ? 'AEO maintenance' : 'General task' }))
  }
}

function fmtShort(d: string) { return fmtDay(d, 'MMM d') }

// ---------- Event-driven rules (called from UI actions) ----------

/** Unanswered calls in a row (no answer / voicemail), most recent first, stopping at the last time someone picked up. */
export function unansweredStreak(calls: Pick<Activity, 'kind' | 'lead_id' | 'outcome' | 'occurred_at'>[], leadId: string): number {
  let n = 0
  for (const c of calls.filter((a) => a.kind === 'call' && a.lead_id === leadId).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))) {
    if (c.outcome !== 'no_answer' && c.outcome !== 'voicemail') break
    n++
  }
  return n
}

/** May this lead get a commercial email right now (consent basis recorded, not opted out)? */
export function canEmailLead(l: Pick<Lead, 'email' | 'do_not_contact' | 'unsubscribed' | 'consent_basis'>): boolean {
  return !!l.email && !l.do_not_contact && !l.unsubscribed && !!l.consent_basis && l.consent_basis !== 'phone_only'
}

export const GIVE_UP_PAUSE_DAYS = 60

/**
 * Tasks to create after a call. `attempts` = unanswered calls in a row including this one.
 * After `max_call_attempts` unanswered calls the retries stop and an email task replaces them.
 */
export function tasksForCallOutcome(lead: Lead, outcome: string, s: AppSettings, followUp?: string | null, opts: { attempts?: number; checkBack?: boolean } = {}): NewTask[] {
  const on = today()
  const out: NewTask[] = []
  const biz = lead.business_name
  if (outcome === 'no_answer' || outcome === 'voicemail') {
    const max = s.automation.max_call_attempts ?? 3
    const attempts = opts.attempts ?? 1
    if (!followUp && max > 0 && attempts >= max) {
      out.push(task({ type: 'Email', title: `No answer after ${attempts} calls — ${canEmailLead(lead) ? 'send a short email instead' : 'try email or another channel, or move on'} — ${biz}`, lead_id: lead.id, due_date: on, notes: `Calls are paused; the lead comes back to your call list in ${GIVE_UP_PAUSE_DAYS} days.`, dedupe_key: `call-giveup:${lead.id}:${on}` }))
    } else {
      const due = followUp || addBusinessDays(on, s.automation.no_answer_retry_business_days)
      out.push(task({ type: 'Cold call', title: `Call again — ${biz}`, lead_id: lead.id, due_date: due, dedupe_key: `retry:${lead.id}:${due}` }))
    }
    if (outcome === 'voicemail' && canEmailLead(lead) && !(max > 0 && attempts >= max))
      out.push(task({ type: 'Email', title: `Send a short email after your voicemail — ${biz}`, lead_id: lead.id, due_date: on, notes: 'Email → template "Initial cold outreach", so they can put a name to the voice.', dedupe_key: `vm-email:${lead.id}:${on}` }))
    return out
  }
  if (outcome === 'callback' && followUp) return [task({ type: 'Cold call', title: `Callback requested — ${biz}`, lead_id: lead.id, due_date: followUp, priority: 'high', dedupe_key: `callback:${lead.id}:${followUp}` })]
  if (outcome === 'interested') out.push(task({ type: 'Website demonstration', title: `Make the free website preview — ${biz}`, lead_id: lead.id, due_date: addBusinessDays(on, 1), priority: 'high', notes: 'Consultations → Site-builder prompt (Purpose: free preview) → Save & start demo. Then add the demo link on the lead.', dedupe_key: `demo-make:${lead.id}` }))
  if (outcome === 'not_interested' && opts.checkBack) {
    const due = addMonthsStr(on, 3)
    out.push(task({ type: 'Follow-up', title: `Check back in with ${biz} (not interested 3 months ago)`, lead_id: lead.id, due_date: due, dedupe_key: `checkback:${lead.id}:${due}` }))
  }
  if (followUp) out.push(task({ type: 'Follow-up', title: `Follow up — ${biz}`, lead_id: lead.id, due_date: followUp, dedupe_key: `followup:${lead.id}:${followUp}` }))
  return out
}

