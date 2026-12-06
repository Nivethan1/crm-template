// Demo Mode data. EVERYTHING here is fictional: businesses, people, addresses, prices and numbers.
// Phone numbers use the reserved 555-01xx range; emails and websites use example.com (reserved for documentation).
// Dates are relative to "today", so the demo always looks current.
import { ALL_TABLES, MODE, replaceLocalTable } from './db'
import { DEFAULT_SETTINGS, DEFAULT_PACKAGES, WON_STAGE, LOST_STAGE, type AppSettings } from './settings'
import { blankLead } from './leads'
import { addDaysStr, localToIso, today } from './dates'
import { LAUNCH_NOTE, DEFAULT_CHECKLIST } from './workflows'
import type { LineItem } from './money'
import type { RowMap, TableName } from './types'

/** Bump when the demo dataset changes, so returning visitors get the new version. */
export const DEMO_VERSION = 2
export const DEMO_FLAG = 'wcrm:demo-version'

export const DEMO_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS,
  owner_name: 'Alex Morgan',
  business_name: 'Brightpath Web Studio',
  business_email: 'hello@brightpath.example.com',
  business_phone: '555-0100',
  business_address: '100 Example Street, Springfield',
  business_website: 'https://brightpath.example.com',
  business_location: 'Springfield',
  about_me: 'a freelance web developer who builds websites for local businesses',
  email_signature: 'Thanks,\nAlex Morgan',
  payment_email: 'billing@brightpath.example.com',
  tax: { ...DEFAULT_SETTINGS.tax, confirmed: true, enabled: false, registration_threshold_cents: 2_000_000 },
}

type Rows = { [T in TableName]: RowMap[T][] }

/** Builds the whole fictional dataset for a given day. Pure: no storage access. */
export function buildDemoData(t = today()): Rows {
  const d = (n: number) => addDaysStr(t, n)
  const at = (n: number, hhmm: string) => localToIso(`${d(n)}T${hhmm}`)
  const year = t.slice(0, 4)
  let seq = 0
  const id = (p: string) => `demo-${p}-${String(++seq).padStart(3, '0')}`
  const stamp = (n: number) => ({ created_at: at(n, '09:00'), updated_at: at(n, '09:00') })

  // ---------- leads ----------
  const L = (name: string, n: number, x: Partial<RowMap['leads']>): RowMap['leads'] => ({
    ...blankLead(name), id: id('lead'), ...stamp(n), location: 'Springfield', source: 'Local search', consent_basis: 'implied_published', ...x,
  })
  const bakery = L('Oak Street Bakery', -95, { industry: 'Bakery', contact_name: 'Jordan Lee', email: 'jordan@oakstreetbakery.example.com', phone: '555-0101', website: 'https://oakstreetbakery.example.com', website_condition: 'good', google_rating: 4.8, review_count: 212, priority: 'high', stage: WON_STAGE, last_contacted_at: at(-41, '10:00') })
  const dental = L('Pine Ridge Dental', -40, { industry: 'Dental clinic', contact_name: 'Sam Rivera', email: 'office@pineridgedental.example.com', phone: '555-0102', website: 'https://pineridgedental.example.com', website_condition: 'outdated', google_rating: 4.6, review_count: 88, priority: 'high', stage: WON_STAGE, last_contacted_at: at(-3, '15:00') })
  const yoga = L('Lakeside Yoga Studio', -24, { industry: 'Fitness', contact_name: 'Taylor Brooks', email: 'taylor@lakesideyoga.example.com', phone: '555-0103', website_condition: 'poor', google_rating: 4.9, review_count: 64, priority: 'high', stage: 'Quote Sent', estimated_value_cents: 140000, potential_mrr_cents: 4900, last_contacted_at: at(-3, '11:30'), next_follow_up: d(1) })
  const plumbing = L('Maple Lane Plumbing', -18, { industry: 'Plumbing', contact_name: 'Chris Patel', email: 'chris@maplelaneplumbing.example.com', phone: '555-0104', website_condition: 'none', google_rating: 4.4, review_count: 37, priority: 'medium', stage: 'Demo Sent', estimated_value_cents: 90000, potential_mrr_cents: 4900, last_contacted_at: at(-5, '13:00') })
  const auto = L('Cedar Auto Care', -12, { industry: 'Automotive', contact_name: 'Morgan Diaz', phone: '555-0105', website_condition: 'needs_improvement', google_rating: 4.3, review_count: 120, priority: 'high', stage: 'Interested', next_follow_up: t, last_contacted_at: at(-2, '16:10'), consent_basis: 'phone_only' })
  const florist = L('Elm Street Florist', -10, { industry: 'Retail', contact_name: 'Riley Chen', email: 'riley@elmstreetflorist.example.com', phone: '555-0106', website_condition: 'outdated', google_rating: 4.7, review_count: 51, priority: 'medium', stage: 'Consultation Scheduled', estimated_value_cents: 120000, last_contacted_at: at(-1, '10:20') })
  const landscaping = L('Riverbend Landscaping', -9, { industry: 'Landscaping', contact_name: 'Casey Nguyen', email: 'info@riverbendlandscaping.example.com', phone: '555-0107', website_condition: 'none', priority: 'medium', stage: 'Contacted', next_follow_up: d(2), last_contacted_at: at(-4, '14:00') })
  const cleaning = L('Hilltop Cleaning Co', -6, { industry: 'Cleaning', phone: '555-0108', website_condition: 'none', google_rating: 4.2, review_count: 19, priority: 'medium', stage: 'Contact Attempted', next_follow_up: t, last_contacted_at: at(-2, '11:00'), consent_basis: null })
  const barbers = L('Sunset Barbers', -2, { industry: 'Barber', phone: '555-0109', website_condition: 'none', google_rating: 4.9, review_count: 143, priority: 'high', stage: 'New Lead', consent_basis: null })
  const accounting = L('Willow Accounting', -1, { industry: 'Accounting', email: 'info@willowaccounting.example.com', phone: '555-0110', website: 'https://willowaccounting.example.com', website_condition: 'needs_improvement', priority: 'low', stage: 'New Lead' })
  const cafe = L('Bluebird Cafe', -30, { industry: 'Restaurant', contact_name: 'Avery Kim', phone: '555-0111', website_condition: 'outdated', priority: 'low', stage: LOST_STAGE, lost_reason: 'Chose to stay on social media for now' })
  const electric = L('Northgate Electric', -4, { industry: 'Electrical', phone: '555-0112', website_condition: 'poor', priority: 'medium', stage: 'New Lead', consent_basis: null })

  // ---------- clients ----------
  const C = (lead: RowMap['leads'], n: number, x: Partial<RowMap['clients']>): RowMap['clients'] => ({
    id: id('client'), ...stamp(n), lead_id: lead.id, business_name: lead.business_name, contact_name: lead.contact_name, email: lead.email, phone: lead.phone,
    address: null, website: lead.website, acquired_on: d(n), status: 'active', payment_terms: null, contract_notes: null, hosting_notes: null, notes: null, archived_at: null, ...x,
  })
  const cBakery = C(bakery, -80, { address: '12 Oak Street, Springfield', hosting_notes: 'Hosted on the Essential plan.' })
  const cDental = C(dental, -21, { status: 'onboarding', address: '48 Pine Ridge Road, Springfield', payment_terms: '50% deposit, 50% on launch' })
  bakery.client_id = cBakery.id
  dental.client_id = cDental.id

  // ---------- consultations & pricing history (private, never on customer documents) ----------
  const consultYoga: RowMap['consultations'] = {
    id: id('consult'), ...stamp(-6), lead_id: yoga.id, client_id: null, status: 'complete',
    data: {
      business_name: yoga.business_name, contact_name: yoga.contact_name ?? undefined, industry: 'Fitness', location: 'Springfield',
      contact_phone: yoga.phone ?? undefined, contact_email: yoga.email ?? undefined,
      objectives: 'Let new students see the class schedule and book a free first class from their phone.', challenges: 'Current site is hard to update and not mobile friendly.',
      build_type: ['multi_page'], pages: [{ name: 'Home', qty: 1 }, { name: 'Classes', qty: 1 }, { name: 'Teachers', qty: 1 }, { name: 'Pricing', qty: 1 }, { name: 'Contact', qty: 1 }],
      page_count_known: true, features: ['contact_form', 'booking'], booking_mode: 'third_party', content_by: 'shared', images_by: 'client', revisions: 'normal', wants_monthly: 'maybe',
    },
  }
  const consultFlorist: RowMap['consultations'] = { id: id('consult'), ...stamp(-1), lead_id: florist.id, client_id: null, status: 'draft', data: { business_name: florist.business_name, industry: 'Retail', notes: 'Wants online orders for bouquets. Meeting booked.' } }
  const P = (x: Partial<RowMap['pricing_records']>): RowMap['pricing_records'] => ({
    id: id('price'), ...stamp(-1), consultation_id: null, lead_id: null, client_id: null, source: 'rules', category: 'standard', features: [], recommendation: null,
    proposed_price_cents: null, counteroffer_cents: null, final_price_cents: null, outcome: 'pending', package_key: null, actual_hours: null, actual_expenses_cents: null, notes: null, reason: null, ...x,
  })
  const pricing = [
    P({ ...stamp(-85), lead_id: bakery.id, client_id: cBakery.id, category: 'standard', proposed_price_cents: 160000, final_price_cents: 150000, outcome: 'accepted', package_key: 'essential', actual_hours: 16, reason: 'Five pages, client supplied photos.' }),
    P({ ...stamp(-23), lead_id: dental.id, client_id: cDental.id, category: 'advanced', proposed_price_cents: 280000, final_price_cents: 280000, outcome: 'accepted', package_key: 'growth', reason: 'Eight pages plus appointment requests.' }),
    P({ ...stamp(-25), lead_id: cafe.id, category: 'landing', proposed_price_cents: 60000, outcome: 'rejected', reason: 'Decided to wait.' }),
    P({ ...stamp(-5), consultation_id: consultYoga.id, lead_id: yoga.id, category: 'booking', features: ['contact_form'], proposed_price_cents: 140000, package_key: 'essential' }),
  ]

  // ---------- quotes ----------
  const recip = (c: { business_name: string; contact_name: string | null; email: string | null; phone: string | null; address?: string | null }) =>
    ({ business_name: c.business_name, contact_name: c.contact_name, email: c.email, phone: c.phone, address: c.address ?? null })
  const Q = (n: number, x: Partial<RowMap['quotes']> & { items: LineItem[] }): RowMap['quotes'] => ({
    id: id('quote'), ...stamp(n), number: '', lead_id: null, client_id: null, pricing_record_id: null, title: 'Website proposal', issue_date: d(n), expiry_date: d(n + 14),
    status: 'sent', scope: null, discount_cents: 0, tax_rate_bp: 0, tax_label: null, payment_terms: DEFAULT_SETTINGS.quote_defaults.payment_terms,
    revision_terms: DEFAULT_SETTINGS.quote_defaults.revision_terms, delivery_estimate: null, terms: DEFAULT_SETTINGS.quote_defaults.terms, recipient: recip(cBakery), accepted_on: null, ...x,
  })
  const ess = DEFAULT_PACKAGES.find((p) => p.key === 'essential')!, growth = DEFAULT_PACKAGES.find((p) => p.key === 'growth')!
  const qBakery = Q(-84, { number: `Q-${year}-0001`, lead_id: bakery.id, client_id: cBakery.id, pricing_record_id: pricing[0].id, title: 'Oak Street Bakery website', status: 'accepted', accepted_on: d(-81), scope: 'Five-page website: Home, Menu, About, Catering, Contact.', delivery_estimate: '4 weeks', recipient: recip(cBakery),
    items: [{ description: 'Website design and development (5 pages)', kind: 'one_time', qty: 1, unit_cents: 150000 }, { description: `${ess.name} plan (optional)`, kind: 'recurring', qty: 1, unit_cents: ess.monthly_cents!, period: 'month' }] })
  const qDental = Q(-23, { number: `Q-${year}-0002`, lead_id: dental.id, client_id: cDental.id, pricing_record_id: pricing[1].id, title: 'Pine Ridge Dental website', status: 'accepted', accepted_on: d(-21), scope: 'Eight pages with an appointment-request form.', delivery_estimate: '6 weeks', recipient: recip(cDental), payment_terms: '50% deposit, 50% on launch',
    items: [{ description: 'Website design and development (8 pages)', kind: 'one_time', qty: 1, unit_cents: 280000 }, { description: `${growth.name} plan`, kind: 'recurring', qty: 1, unit_cents: growth.monthly_cents!, period: 'month' }] })
  const qYoga = Q(-3, { number: `Q-${year}-0003`, lead_id: yoga.id, pricing_record_id: pricing[3].id, title: 'Lakeside Yoga Studio website', scope: 'Five pages, class schedule and booking through the studio’s existing booking service.', delivery_estimate: '3–4 weeks', recipient: recip(yoga),
    items: [{ description: 'Website design and development (5 pages, booking integration)', kind: 'one_time', qty: 1, unit_cents: 140000 }, { description: `${ess.name} plan (optional)`, kind: 'recurring', qty: 1, unit_cents: ess.monthly_cents!, period: 'month' }] })

  // ---------- projects, services, domains ----------
  const projBakery: RowMap['projects'] = {
    id: id('project'), ...stamp(-80), client_id: cBakery.id, consultation_id: null, title: 'Oak Street Bakery website', stage: 'Published', scope: qBakery.scope, price_cents: 150000,
    deadline: d(-45), readdy_url: null, live_url: 'https://oakstreetbakery.example.com', requirements: 'Menu that staff can update; catering enquiry form.', revision_notes: null,
    revision_terms: 'Revisions as agreed.', actual_hours: 16, expenses_cents: 0, checklist: DEFAULT_CHECKLIST.map((label) => ({ label, done: true })), launched_on: d(-41),
  }
  const projDental: RowMap['projects'] = {
    id: id('project'), ...stamp(-21), client_id: cDental.id, consultation_id: null, title: 'Pine Ridge Dental website', stage: 'Development', scope: qDental.scope, price_cents: 280000,
    deadline: d(12), readdy_url: null, live_url: null, requirements: 'Services, team, insurance info, appointment requests.', revision_notes: 'Client asked for a calmer colour palette.',
    revision_terms: 'Revisions as agreed.', actual_hours: 9, expenses_cents: 0, checklist: DEFAULT_CHECKLIST.map((label, i) => ({ label, done: i < 4 })), launched_on: null,
  }
  const S = (x: Partial<RowMap['client_services']> & { client_id: string }): RowMap['client_services'] => ({
    id: id('service'), ...stamp(-41), package_key: ess.key, name: ess.name, inclusions: ess.inclusions, monthly_price_cents: ess.monthly_cents!, billing_frequency: 'monthly',
    start_date: d(-41), next_billing_date: d(19), status: 'active', cancelled_on: null, commitment_months: null, notes: null, ...x,
  })
  const svcBakery = S({ client_id: cBakery.id })
  const svcDental = S({ ...stamp(-21), client_id: cDental.id, package_key: growth.key, name: growth.name, inclusions: growth.inclusions, monthly_price_cents: growth.monthly_cents!, start_date: d(12), next_billing_date: d(12), status: 'paused', notes: LAUNCH_NOTE })
  const domain: RowMap['domains'] = {
    id: id('domain'), ...stamp(-80), client_id: cBakery.id, domain: 'oakstreetbakery.example.com', provider: 'Example Registrar', ownership: 'client', renewal_date: d(24),
    renewal_cost_cents: 1800, billed_amount_cents: null, responsibility: 'Client renews; we remind them.', notes: null,
  }

  // ---------- invoices & payments (status is derived from payments, never stored) ----------
  const I = (n: number, x: Partial<RowMap['invoices']> & { number: string; items: LineItem[] }): RowMap['invoices'] => ({
    id: id('invoice'), ...stamp(n), client_id: cBakery.id, quote_id: null, client_service_id: null, period_start: null, issue_date: d(n), due_date: d(n + 14), status: 'sent',
    discount_cents: 0, tax_rate_bp: 0, tax_label: null, notes: DEFAULT_SETTINGS.invoice_defaults.notes,
    payment_instructions: DEMO_SETTINGS.payment_instructions.replace('{{payment_email}}', DEMO_SETTINGS.payment_email), recipient: recip(cBakery), void_reason: null, ...x,
  })
  const iBakery = I(-81, { number: `INV-${year}-0001`, quote_id: qBakery.id, items: [qBakery.items[0]] })
  const iBakeryM1 = I(-41, { number: `INV-${year}-0002`, client_service_id: svcBakery.id, period_start: d(-41), items: [{ description: `${ess.name} — first month`, kind: 'recurring', qty: 1, unit_cents: ess.monthly_cents! }] })
  const iBakeryM2 = I(-11, { number: `INV-${year}-0003`, client_service_id: svcBakery.id, period_start: d(-11), items: [{ description: `${ess.name} — second month`, kind: 'recurring', qty: 1, unit_cents: ess.monthly_cents! }] })
  const iDental = I(-20, { number: `INV-${year}-0004`, client_id: cDental.id, quote_id: qDental.id, recipient: recip(cDental), items: [{ description: 'Website design and development — 50% deposit', kind: 'one_time', qty: 1, unit_cents: 140000 }] })
  const Pay = (inv: RowMap['invoices'], n: number, cents: number, ref: string): RowMap['payments'] => ({
    id: id('payment'), ...stamp(n), invoice_id: inv.id, client_id: inv.client_id, amount_cents: cents, paid_on: d(n), method: 'bank_transfer', reference: ref, notes: null,
  })
  const payments = [
    Pay(iBakery, -79, 75000, 'DEMO-1001'), Pay(iBakery, -40, 75000, 'DEMO-1002'), Pay(iBakeryM1, -35, ess.monthly_cents!, 'DEMO-1003'),
    Pay(iDental, -15, 70000, 'DEMO-1004'), // partial: the rest is overdue, so the payment chase shows up
  ]

  // ---------- demo, activities, events, tasks, expenses ----------
  const demo: RowMap['demos'] = {
    id: id('demo'), ...stamp(-7), lead_id: plumbing.id, status: 'sent', readdy_url: null, demo_url: 'https://demo.example.com/maple-lane-plumbing', created_on: d(-7), sent_on: d(-5),
    expires_on: d(9), feedback: null, consultation_id: null, proposed_price_cents: 90000, proposed_package: 'essential', notes: 'One-page preview with emergency call button.',
  }
  const A = (n: number, hhmm: string, x: Partial<RowMap['activities']> & { kind: RowMap['activities']['kind'] }): RowMap['activities'] => ({
    id: id('activity'), ...stamp(n), lead_id: null, client_id: null, outcome: null, duration_min: null, subject: null, body: null, occurred_at: at(n, hhmm), ...x,
  })
  const activities = [
    A(-41, '10:00', { kind: 'email_sent', lead_id: bakery.id, client_id: cBakery.id, subject: 'Your new website is live' }),
    A(-23, '14:00', { kind: 'meeting', lead_id: dental.id, subject: 'Consultation', body: 'Walked through pages and appointment requests.', duration_min: 45 }),
    A(-6, '10:00', { kind: 'meeting', lead_id: yoga.id, subject: 'Consultation', duration_min: 40 }),
    A(-5, '13:00', { kind: 'email_sent', lead_id: plumbing.id, subject: 'I made a website preview for Maple Lane Plumbing' }),
    A(-4, '14:00', { kind: 'call', lead_id: landscaping.id, outcome: 'callback', subject: 'Call', body: 'Busy season; asked to follow up next week.', duration_min: 4 }),
    A(-3, '11:30', { kind: 'email_sent', lead_id: yoga.id, subject: 'Your website proposal for Lakeside Yoga Studio' }),
    A(-3, '15:00', { kind: 'call', lead_id: dental.id, client_id: cDental.id, outcome: 'spoke_dm', subject: 'Design check-in', duration_min: 10 }),
    A(-2, '11:00', { kind: 'call', lead_id: cleaning.id, outcome: 'no_answer', subject: 'Call' }),
    A(-2, '16:10', { kind: 'call', lead_id: auto.id, outcome: 'interested', subject: 'Call', body: 'Owner likes the idea of a free preview. Prefers phone over email.', duration_min: 6 }),
    A(-1, '10:20', { kind: 'call', lead_id: florist.id, outcome: 'consultation', subject: 'Call', body: 'Booked a consultation.', duration_min: 7 }),
    A(0, '09:15', { kind: 'call', lead_id: cleaning.id, outcome: 'no_answer', subject: 'Call' }),
    A(0, '09:40', { kind: 'call', lead_id: barbers.id, outcome: 'voicemail', subject: 'Call', body: 'Left a short voicemail.' }),
    A(-1, '12:00', { kind: 'stage_change', lead_id: florist.id, subject: 'Interested → Consultation Scheduled' }),
  ]
  const E = (n: number, hhmm: string, mins: number, x: Partial<RowMap['events']> & { title: string; type: string }): RowMap['events'] => ({
    id: id('event'), ...stamp(-1), starts_at: at(n, hhmm), ends_at: new Date(Date.parse(at(n, hhmm)) + mins * 60000).toISOString(),
    all_day: false, lead_id: null, client_id: null, location: null, notes: null, google_event_id: null, ...x,
  })
  const events = [
    E(2, '10:00', 45, { title: 'Consultation — Elm Street Florist', type: 'Client consultation', lead_id: florist.id, location: 'Video call' }),
    E(4, '14:00', 30, { title: 'Design review — Pine Ridge Dental', type: 'Client meeting', client_id: cDental.id, lead_id: dental.id }),
    E(6, '11:00', 30, { title: 'Preview walkthrough — Maple Lane Plumbing', type: 'Demo presentation', lead_id: plumbing.id }),
  ]
  const T = (x: Partial<RowMap['tasks']> & { title: string; type: string }): RowMap['tasks'] => ({
    id: id('task'), ...stamp(-1), lead_id: null, client_id: null, due_date: t, due_time: null, priority: 'medium', status: 'open', notes: null, completed_at: null, dedupe_key: null, ...x,
  })
  const tasks = [
    T({ type: 'Website demonstration', title: 'Make the free website preview — Cedar Auto Care', lead_id: auto.id, priority: 'high', due_date: d(1) }),
    T({ type: 'Website development', title: 'Build the team page — Pine Ridge Dental', client_id: cDental.id, due_date: d(2) }),
    T({ type: 'Follow-up', title: 'Follow up on quote — Lakeside Yoga Studio', lead_id: yoga.id, due_date: d(1) }),
    T({ type: 'General task', title: 'Prepare questions for the Elm Street Florist consultation', lead_id: florist.id, due_date: d(1), priority: 'low' }),
    T({ type: 'Cold call', title: 'Call back — Riverbend Landscaping', lead_id: landscaping.id, due_date: d(2), status: 'open' }),
    T({ type: 'Email', title: 'Send onboarding checklist — Pine Ridge Dental', client_id: cDental.id, due_date: d(-19), status: 'done', completed_at: at(-19, '12:00') }),
  ]
  const X = (n: number, x: Partial<RowMap['expenses']> & { category: string; amount_cents: number }): RowMap['expenses'] => ({
    id: id('expense'), ...stamp(n), date: d(n), vendor: null, description: null, tax_cents: null, method: 'Card', client_id: null, project_id: null, receipt_path: null, recurring: false, notes: null, ...x,
  })
  const expenses = [
    X(-58, { category: 'Hosting', vendor: 'Example Hosting', description: 'Web hosting', amount_cents: 2400, recurring: true }),
    X(-28, { category: 'Hosting', vendor: 'Example Hosting', description: 'Web hosting', amount_cents: 2400, recurring: true }),
    X(-20, { category: 'Software', vendor: 'Example Design Tools', description: 'Design tool subscription', amount_cents: 1500, recurring: true }),
    X(-12, { category: 'Advertising', vendor: 'Example Ads', description: 'Local search ads test', amount_cents: 5000 }),
    X(-70, { category: 'Domains', vendor: 'Example Registrar', description: 'Studio domain renewal', amount_cents: 1800 }),
  ]

  const settingsRow: RowMap['settings'] = { id: 'demo-settings', ...stamp(-100), data: DEMO_SETTINGS }
  return {
    settings: [settingsRow],
    leads: [bakery, dental, yoga, plumbing, auto, florist, landscaping, cleaning, barbers, accounting, cafe, electric],
    clients: [cBakery, cDental], activities, tasks, events, demos: [demo], consultations: [consultYoga, consultFlorist], pricing_records: pricing,
    projects: [projBakery, projDental], client_services: [svcBakery, svcDental], domains: [domain], quotes: [qBakery, qDental, qYoga],
    invoices: [iBakery, iBakeryM1, iBakeryM2, iDental], payments, expenses, generated_content: [],
  }
}

/** Replace everything stored in this browser with a fresh copy of the demo data. Demo Mode only. */
export function resetDemoData(t = today()) {
  if (MODE !== 'local') throw new Error('Demo data can only be loaded in Demo Mode.')
  const data = buildDemoData(t)
  for (const table of ALL_TABLES) replaceLocalTable(table, data[table] ?? [])
  localStorage.setItem(DEMO_FLAG, String(DEMO_VERSION))
}

/** Load the demo data on the first visit (or when the dataset version changed). Returns true when it loaded. */
export function ensureDemoData(): boolean {
  if (MODE !== 'local') return false
  if (localStorage.getItem(DEMO_FLAG) === String(DEMO_VERSION)) return false
  resetDemoData()
  return true
}
