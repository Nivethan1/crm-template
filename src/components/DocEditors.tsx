import { useEffect, useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Badge, Button, Field, Input, Modal, MoneyInput, Select, Textarea, CopyButton } from './ui'
import { EntityPicker, splitEntity, joinEntity } from './forms'
import { db } from '@/lib/db'
import { useMut, useRows, useSettings, useLookup } from '@/lib/hooks'
import type { Quote, Invoice, Recipient, Payment, Client } from '@/lib/types'
import { computeTotals, formatMoney, type LineItem } from '@/lib/money'
import { addDaysStr, today, fmtDay, daysBetween } from '@/lib/dates'
import { nextNumber, invoiceStatus, balance, paidOn, invoiceTotal, issueDates, reminderTemplateFor } from '@/lib/finance'
import { EmailModal } from './EmailComposer'
import { paymentInstructions, invoiceFromQuote, convertLead } from '@/lib/workflows'
import { gmailComposeLink } from '@/lib/generators'
import { labelOf } from '@/lib/catalog'

export function LineItems({ items, onChange, kinds = ['one_time', 'recurring', 'domain', 'third_party'], locked }: { items: LineItem[]; onChange: (i: LineItem[]) => void; kinds?: LineItem['kind'][]; locked?: boolean }) {
  const upd = (i: number, p: Partial<LineItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)))
  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-[1fr_130px_70px_120px_100px_32px] gap-2 text-[11px] font-medium uppercase text-zinc-500 md:grid"><span>Description</span><span>Type</span><span>Qty</span><span>Unit price</span><span className="text-right">Amount</span><span /></div>
      {items.map((it, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_130px_70px_120px_100px_32px]">
          <Input className="col-span-2 md:col-span-1" disabled={locked} value={it.description} onChange={(e) => upd(i, { description: e.target.value })} placeholder="Description" />
          <Select disabled={locked} value={it.kind} onChange={(e) => upd(i, { kind: e.target.value as any })}>{kinds.map((k) => <option key={k} value={k}>{{ one_time: 'One-time', recurring: 'Monthly', domain: 'Domain', third_party: 'Third-party' }[k]}</option>)}</Select>
          <Input disabled={locked} type="number" min="0" step="1" value={it.qty} onChange={(e) => upd(i, { qty: Math.max(0, Number(e.target.value)) })} />
          <MoneyInput disabled={locked} value={it.unit_cents} onChange={(v) => upd(i, { unit_cents: v ?? 0 })} />
          <div className="flex items-center justify-end text-sm tabular-nums">{formatMoney(Math.round(it.qty * it.unit_cents))}</div>
          {!locked && <Button variant="ghost" size="icon" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 className="h-4 w-4" /></Button>}
        </div>
      ))}
      {!locked && <Button size="sm" variant="outline" onClick={() => onChange([...items, { description: '', kind: kinds[0], qty: 1, unit_cents: 0 }])}>+ Line item</Button>}
    </div>
  )
}

function recipientFrom(lookup: ReturnType<typeof useLookup>, lead_id: string | null, client_id: string | null): Recipient {
  const c = lookup.client(client_id), l = lookup.lead(lead_id)
  const s = c ?? l
  return { business_name: s?.business_name ?? '', contact_name: s?.contact_name ?? null, email: s?.email ?? null, phone: s?.phone ?? null, address: s?.address ?? null }
}

async function quotePdf(...a: Parameters<typeof import('@/lib/pdf').quotePdf>) { return (await import('@/lib/pdf')).quotePdf(...a) }
async function invoicePdf(...a: Parameters<typeof import('@/lib/pdf').invoicePdf>) { return (await import('@/lib/pdf')).invoicePdf(...a) }
async function downloadPdf(doc: Promise<{ save: (n: string) => void }>, name: string) { (await doc).save(name) }

// ---------------- Quote editor ----------------
export function QuoteEditor({ quote, init, onClose }: { quote?: Quote | null; init?: { lead?: string | null; client?: string | null; consultation?: string | null; pricing?: string | null }; onClose: () => void }) {
  const { settings } = useSettings()
  const { rows: quotes } = useRows('quotes')
  const { rows: consultations } = useRows('consultations')
  const { rows: pricing } = useRows('pricing_records')
  const lookup = useLookup()
  const m = useMut()
  const blank = useMemo((): Partial<Quote> => {
    const cons = consultations.find((c) => c.id === init?.consultation)
    const rec = pricing.find((p) => p.id === init?.pricing)
    const lead_id = init?.lead ?? cons?.lead_id ?? null, client_id = init?.client ?? cons?.client_id ?? null
    const pkg = settings.packages.find((p) => p.key === rec?.package_key)
    const items: LineItem[] = [{ description: 'Website design & development', kind: 'one_time', qty: 1, unit_cents: rec?.final_price_cents ?? rec?.proposed_price_cents ?? 0 }]
    if (pkg && pkg.monthly_cents != null) items.push({ description: `${pkg.name} monthly service — ${pkg.inclusions.join(', ')}`, kind: 'recurring', qty: 1, unit_cents: pkg.monthly_cents })
    const d = cons?.data
    const scope = d ? [
      d.pages?.length ? `Pages: ${d.pages.map((p) => (p.qty > 1 ? `${p.name} (×${p.qty})` : p.name)).join(', ')}` : '',
      [...(d.build_type ?? []), ...(d.features ?? []), ...(d.commerce ?? []), ...(d.optimization ?? [])].length ? `Included: ${[...(d.build_type ?? []), ...(d.features ?? []), ...(d.commerce ?? []), ...(d.optimization ?? [])].map(labelOf).join(', ')}` : '',
      d.custom_functionality ? `Custom functionality: ${d.custom_functionality}` : '',
    ].filter(Boolean).join('\n') : ''
    return {
      number: nextNumber(settings.numbering.quote_prefix, quotes.map((q) => q.number)), lead_id, client_id, pricing_record_id: rec?.id ?? null,
      title: `Website for ${d?.business_name ?? lookup.nameOf(lead_id, client_id) ?? ''}`.trim(), issue_date: today(), expiry_date: addDaysStr(today(), settings.quote_defaults.validity_days),
      status: 'draft', scope, items, discount_cents: 0, tax_rate_bp: settings.tax.enabled && settings.tax.confirmed ? settings.tax.rate_bp : 0, tax_label: settings.tax.enabled && settings.tax.confirmed ? settings.tax.label : null,
      payment_terms: settings.quote_defaults.payment_terms, revision_terms: settings.quote_defaults.revision_terms, delivery_estimate: '', terms: settings.quote_defaults.terms,
      recipient: recipientFrom(lookup, lead_id, client_id),
    }
  }, [])
  const [f, setF] = useState<Partial<Quote>>(quote ?? blank)
  const [busy, setBusy] = useState(false)
  const savedId = quote?.id ?? (f as Quote).id ?? null
  const set = (k: keyof Quote, v: any) => setF((x) => ({ ...x, [k]: v }))
  const t = computeTotals(f.items ?? [], f.discount_cents ?? 0, f.tax_rate_bp ?? 0)
  const dirty = JSON.stringify(f) !== JSON.stringify(quote ?? blank)
  const locked = !!savedId && (quote?.status ?? f.status) !== 'draft'

  const save = async (patch: Partial<Quote> = {}) => {
    if (!f.title?.trim() || !f.recipient?.business_name) { m.toast('Title and recipient are required', 'err'); return null }
    setBusy(true)
    try {
      const row = { ...f, ...patch }
      const saved = savedId ? await m.update('quotes', savedId, row, 'Quote saved') : await m.insert('quotes', row, 'Quote created')
      setF(saved); return saved
    } finally { setBusy(false) }
  }
  const markSent = async () => {
    const q = await save({ status: 'sent' })
    if (q?.lead_id) {
      const l = lookup.lead(q.lead_id)
      if (l && settings.stages.indexOf('Quote Sent') > settings.stages.indexOf(l.stage)) { await m.update('leads', l.id, { stage: 'Quote Sent' }); await m.logActivity({ kind: 'stage_change', lead_id: l.id, subject: `${l.stage} → Quote Sent` }) }
    }
  }
  const accept = async () => {
    const q = await save({ status: 'accepted', accepted_on: today() })
    if (!q) return
    if (q.pricing_record_id) await m.update('pricing_records', q.pricing_record_id, { outcome: 'accepted', final_price_cents: t.oneTime - t.discount })
    let accepted = q
    let converted: Client | undefined
    if (q.lead_id && !q.client_id && confirm('Quote accepted. Convert this lead to a client now (creates client, project and onboarding tasks)?')) {
      const lead = lookup.lead(q.lead_id)!
      const rec = q.items.find((i) => i.kind === 'recurring')
      const pkg = settings.packages.find((p) => rec?.description.startsWith(p.name))
      const c = await convertLead(lead, settings, { createProject: true, projectTitle: q.title, agreedPrice: t.oneTime - t.discount, packageKey: rec ? (pkg?.key ?? 'custom') : null, monthlyPrice: rec ? rec.unit_cents * rec.qty : null, billingFrequency: 'monthly', serviceStart: today(), serviceAtLaunch: true, projectScope: q.scope, revisionTerms: q.revision_terms, onboardingTasks: true, createInvoice: false })
      converted = c
      accepted = await m.update('quotes', q.id, { client_id: c.id })
      setF(accepted)
      await m.invalidate('leads', 'clients', 'projects', 'client_services', 'tasks', 'consultations', 'pricing_records')
    }
    // Offer the first invoice straight away (a draft — you review and send it).
    const client = converted ?? (accepted.client_id ? lookup.client(accepted.client_id) : undefined)
    if (client && t.oneTime + t.domain + t.thirdParty > 0 && confirm(`Create the draft invoice for the one-time amount (${formatMoney(t.totalDueNow)}) now?\n\nIf you agreed on a deposit, edit the amount on the draft before sending.`)) {
      const inv = await invoiceFromQuote(settings, accepted, client)
      await m.invalidate('invoices'); m.toast(`Draft invoice ${inv.number} ready — review and send it from Finances`)
    }
  }
  const toInvoice = async () => {
    const q = savedId ? (quotes.find((x) => x.id === savedId) ?? (f as Quote)) : await save()
    if (!q) return
    const cid = q.client_id ?? f.client_id
    if (!cid) return m.toast('Accept the quote and convert the lead to a client first', 'err')
    const c = lookup.client(cid)!
    const before = (await db.list('invoices')).length
    const inv = await invoiceFromQuote(settings, q, c)
    await m.invalidate('invoices')
    m.toast((await db.list('invoices')).length > before ? `Draft invoice ${inv.number} created (one-time items only — monthly services are billed from the client’s services)` : `This quote already has invoice ${inv.number} — open it from the Invoices tab`)
    onClose()
  }
  const duplicate = async () => {
    const { id: _id, created_at: _c, updated_at: _u, ...rest } = f as Quote
    void _id; void _c; void _u
    await m.insert('quotes', { ...rest, number: nextNumber(settings.numbering.quote_prefix, quotes.map((q) => q.number)), status: 'draft', issue_date: today(), expiry_date: addDaysStr(today(), settings.quote_defaults.validity_days), accepted_on: null }, 'Duplicated as draft')
    onClose()
  }
  const emailBody = `Hi ${f.recipient?.contact_name?.trim().split(' ')[0] || 'there'},\n\nThanks again for taking the time to chat. I've attached the quote for your new website (${f.number}).\n\n• Website (one-time): ${formatMoney(t.totalDueNow)}${t.recurringMonthly ? `\n• Monthly plan (optional, billed separately): ${formatMoney(t.recurringMonthly)}/month` : ''}\n\nThe quote is good until ${fmtDay(f.expiry_date)}. Happy to go through it on a quick call or adjust anything that doesn't fit.\n\n${settings.email_signature}`

  return (
    <Modal open onClose={onClose} dirty={dirty} wide="xl" title={<span>{quote ? `Quote ${quote.number}` : 'New quote'} <Badge>{f.status}</Badge></span>}
      footer={<>
        {savedId && <Button variant="ghost" className="mr-auto" onClick={duplicate}>Duplicate</Button>}
        <Button variant="outline" onClick={() => downloadPdf(quotePdf(f as Quote, settings), `${f.number}.pdf`)}>PDF</Button>
        {f.status === 'draft' && <Button variant="outline" loading={busy} onClick={() => save()}>Save draft</Button>}
        {f.status === 'draft' && <Button loading={busy} onClick={markSent}>Mark as sent</Button>}
        {(f.status === 'sent' || f.status === 'expired') && <><Button variant="outline" onClick={() => save({ status: 'declined' })}>Declined</Button><Button onClick={accept}>Record acceptance</Button></>}
        {f.status === 'accepted' && <Button onClick={toInvoice}>Create invoice</Button>}
      </>}>
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="Number"><Input disabled={locked} value={f.number ?? ''} onChange={(e) => set('number', e.target.value)} /></Field>
            <Field label="Issue date"><Input disabled={locked} type="date" value={f.issue_date ?? ''} onChange={(e) => set('issue_date', e.target.value)} /></Field>
            <Field label="Valid until"><Input disabled={locked} type="date" value={f.expiry_date ?? ''} onChange={(e) => set('expiry_date', e.target.value)} /></Field>
            <Field label="For"><EntityPicker value={joinEntity(f.lead_id, f.client_id)} onChange={(v) => { const e = splitEntity(v); const autoTitle = !f.title?.trim() || /^Website for\b/.test(f.title.trim()); setF({ ...f, ...e, recipient: recipientFrom(lookup, e.lead_id, e.client_id), ...(autoTitle ? { title: `Website for ${lookup.nameOf(e.lead_id, e.client_id) ?? ''}`.trim() } : {}) }) }} /></Field>
          </div>
          <Field label="Project title"><Input disabled={locked} value={f.title ?? ''} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label="Website development scope"><Textarea disabled={locked} className="min-h-28" value={f.scope ?? ''} onChange={(e) => set('scope', e.target.value)} /></Field>
          <LineItems locked={locked} items={f.items ?? []} onChange={(i) => set('items', i)} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Field label="Discount (one-time)"><MoneyInput disabled={locked} value={f.discount_cents} onChange={(v) => set('discount_cents', v ?? 0)} /></Field>
            <Field label="Tax rate %" hint={!settings.tax.confirmed ? '(not configured)' : ''}><Input disabled={locked} type="number" min="0" max="100" step="0.01" value={(f.tax_rate_bp ?? 0) / 100} onChange={(e) => set('tax_rate_bp', Math.round(Number(e.target.value) * 100))} /></Field>
            <Field label="Tax label"><Input disabled={locked} value={f.tax_label ?? ''} onChange={(e) => set('tax_label', e.target.value)} /></Field>
            <Field label="Estimated delivery"><Input disabled={locked} value={f.delivery_estimate ?? ''} onChange={(e) => set('delivery_estimate', e.target.value)} placeholder="e.g. 2–3 weeks after content is received" /></Field>
            <Field label="Payment terms" className="md:col-span-2"><Input disabled={locked} value={f.payment_terms ?? ''} onChange={(e) => set('payment_terms', e.target.value)} placeholder="e.g. 50% deposit, 50% on launch" /></Field>
            <Field label="Revision terms" className="col-span-2 md:col-span-3"><Input disabled={locked} value={f.revision_terms ?? ''} onChange={(e) => set('revision_terms', e.target.value)} /></Field>
            <Field label="Terms and conditions" className="col-span-2 md:col-span-3"><Textarea disabled={locked} value={f.terms ?? ''} onChange={(e) => set('terms', e.target.value)} /></Field>
          </div>
          {locked && <p className="text-xs text-zinc-500">Sent quotes are locked to preserve what the customer saw. Duplicate to revise.</p>}
        </div>
        <div className="space-y-3">
          <div className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-800/60">
            <div className="flex justify-between"><span>One-time development</span><span>{formatMoney(t.oneTime)}</span></div>
            {t.domain > 0 && <div className="flex justify-between"><span>Domain</span><span>{formatMoney(t.domain)}</span></div>}
            {t.thirdParty > 0 && <div className="flex justify-between"><span>Third-party</span><span>{formatMoney(t.thirdParty)}</span></div>}
            {t.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>-{formatMoney(t.discount)}</span></div>}
            {t.tax > 0 && <div className="flex justify-between"><span>{f.tax_label ?? 'Tax'}</span><span>{formatMoney(t.tax)}</span></div>}
            <div className="mt-1 flex justify-between border-t border-zinc-200 pt-1 font-semibold dark:border-zinc-700"><span>Total one-time</span><span>{formatMoney(t.totalDueNow)}</span></div>
            {t.recurringMonthly > 0 && <div className="mt-2 flex justify-between text-emerald-700 dark:text-emerald-400"><span>Monthly services</span><span>{formatMoney(t.recurringMonthly)}/mo</span></div>}
            <p className="mt-2 text-[11px] text-zinc-500">Monthly fees are shown separately and never added to the one-time total.</p>
          </div>
          {!settings.tax.confirmed && <p className="rounded-md bg-amber-50 p-2 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">Tax is not configured. Confirm your sales-tax registration status in Settings before charging tax.</p>}
          <div className="space-y-1.5">
            <a href={gmailComposeLink(f.recipient?.email ?? '', `Quote ${f.number} — ${f.title}`, emailBody)} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="w-full">Open Gmail draft (attach the PDF)</Button></a>
            <CopyButton text={emailBody} label="Copy email text" />
          </div>
          <p className="text-[11px] text-zinc-500">Customer-facing only: no internal rate, costs, negotiation range or confidence appears on the quote.</p>
        </div>
      </div>
    </Modal>
  )
}

// ---------------- Invoice editor ----------------
export function InvoiceEditor({ invoice, init, onClose }: { invoice?: Invoice | null; init?: { client?: string | null }; onClose: () => void }) {
  const { settings } = useSettings()
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const lookup = useLookup()
  const m = useMut()
  const blank = useMemo((): Partial<Invoice> => ({
    number: nextNumber(settings.numbering.invoice_prefix, invoices.map((i) => i.number)), client_id: init?.client ?? null, issue_date: today(),
    due_date: addDaysStr(today(), settings.invoice_defaults.due_days), status: 'draft', items: [{ description: '', kind: 'one_time', qty: 1, unit_cents: 0 }],
    discount_cents: 0, tax_rate_bp: settings.tax.enabled && settings.tax.confirmed ? settings.tax.rate_bp : 0, tax_label: settings.tax.enabled && settings.tax.confirmed ? settings.tax.label : null,
    notes: settings.invoice_defaults.notes, payment_instructions: paymentInstructions(settings), recipient: recipientFrom(lookup, null, init?.client ?? null),
  }), [])
  const [createdId, setCreatedId] = useState<string | null>(null)
  const liveId = invoice?.id ?? createdId
  const live = liveId ? invoices.find((i) => i.id === liveId) ?? invoice ?? null : null
  const [f, setF] = useState<Partial<Invoice>>(live ?? blank)
  useEffect(() => { if (live) setF(live) }, [live?.updated_at])
  const [pay, setPay] = useState<Partial<Payment> | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Invoice, v: any) => setF((x) => ({ ...x, [k]: v }))
  const locked = !!live && live.status !== 'draft'
  const t = computeTotals(f.items ?? [], f.discount_cents ?? 0, f.tax_rate_bp ?? 0, true)
  const invPays = live ? payments.filter((p) => p.invoice_id === live.id) : []
  const status = live ? invoiceStatus(live, payments) : 'draft'
  const bal = live ? balance(live, payments) : t.totalDueNow

  const save = async (patch: Partial<Invoice> = {}) => {
    if (!f.client_id || !f.recipient?.business_name) { m.toast('Choose a client', 'err'); return null }
    if (!(f.items ?? []).length || (f.items ?? []).some((i) => !i.description.trim())) { m.toast('Every line needs a description', 'err'); return null }
    setBusy(true)
    try {
      const saved = live ? await m.update('invoices', live.id, { ...f, ...patch }, 'Invoice saved') : await m.insert('invoices', { ...f, ...patch }, 'Invoice created')
      setF(saved); setCreatedId(saved.id); return saved
    } finally { setBusy(false) }
  }
  const issue = async () => {
    if (!settings.payment_email && !confirm('Your payment email is not set in Settings, so payment instructions are incomplete. Issue anyway?')) return
    const dates = issueDates(f as Invoice)
    const moved = dates.issue_date !== f.issue_date ? `\n\nThis draft was dated ${fmtDay(f.issue_date)}, so it will be dated today and due ${fmtDay(dates.due_date)} (same number of days to pay).` : ''
    if (!confirm(`Mark as sent? Issued invoices are locked; corrections are made by voiding and re-issuing.${moved}\n\nNext, the invoice email opens for you to send.`)) return
    const sent = await save({ status: 'sent', ...dates, payment_instructions: !f.payment_instructions || f.payment_instructions.includes('not set') ? paymentInstructions(settings) : f.payment_instructions })
    if (sent && sent.client_id) setEmail('invoice_send')
  }
  const voidIt = async () => {
    const reason = prompt('Reason for voiding (kept on record)')
    if (reason === null || !live) return
    await m.update('invoices', live.id, { status: 'void', void_reason: reason || 'Voided' }, 'Invoice voided')
  }
  const correct = async () => {
    if (!live) return
    const { id: _a, created_at: _b, updated_at: _c, ...rest } = live
    void _a; void _b; void _c
    if (live.status !== 'void') await m.update('invoices', live.id, { status: 'void', void_reason: 'Replaced by corrected invoice' })
    const n = await m.insert('invoices', { ...rest, number: nextNumber(settings.numbering.invoice_prefix, invoices.map((i) => i.number)), status: 'draft', void_reason: null, notes: `${rest.notes ?? ''}\nReplaces ${live.number}.`.trim() }, 'Corrected draft created')
    setF(n); onClose()
  }
  const recordPayment = async () => {
    if (!pay || !live || !pay.amount_cents || pay.amount_cents <= 0 || !pay.paid_on) return m.toast('Enter a positive amount and date', 'err')
    if (pay.amount_cents > bal && !confirm(`Payment exceeds the balance (${formatMoney(bal)}). Record anyway?`)) return
    await m.insert('payments', { ...pay, invoice_id: live.id, client_id: live.client_id }, 'Payment recorded')
    setPay(null)
  }
  const daysLate = live?.due_date && status === 'overdue' ? daysBetween(live.due_date, today()) : 0

  return (
    <Modal open onClose={onClose} dirty={!locked && JSON.stringify(f) !== JSON.stringify(live ?? blank)} wide="xl" title={<span>{live ? `Invoice ${live.number}` : 'New invoice'} <Badge color={status === 'paid' ? 'green' : status === 'overdue' ? 'red' : status === 'void' ? 'gray' : 'blue'}>{status.replace('_', ' ')}</Badge></span>}
      footer={<>
        {live && live.status !== 'void' && live.status !== 'draft' && <Button variant="ghost" className="mr-auto text-red-600" onClick={voidIt}>Void</Button>}
        {live && live.status !== 'draft' && <Button variant="ghost" onClick={correct}>Void & correct</Button>}
        <Button variant="outline" onClick={() => downloadPdf(invoicePdf(f as Invoice, settings, live ? paidOn(live.id, payments) : 0), `${f.number}.pdf`)}>PDF</Button>
        {(!live || live.status === 'draft') && <><Button variant="outline" loading={busy} onClick={() => save()}>Save draft</Button>{live && <Button loading={busy} onClick={issue}>Mark as sent</Button>}</>}
        {live && live.status === 'sent' && bal > 0 && <Button onClick={() => setPay({ amount_cents: bal, paid_on: today(), method: 'etransfer' })}>Record payment</Button>}
      </>}>
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="Number"><Input disabled={locked} value={f.number ?? ''} onChange={(e) => set('number', e.target.value)} /></Field>
            <Field label="Client"><EntityPicker allowLeads={false} value={joinEntity(null, f.client_id)} onChange={(v) => { const c = splitEntity(v).client_id; if (!locked) setF({ ...f, client_id: c, recipient: recipientFrom(lookup, null, c) }) }} /></Field>
            <Field label="Invoice date"><Input disabled={locked} type="date" value={f.issue_date ?? ''} onChange={(e) => set('issue_date', e.target.value)} /></Field>
            <Field label="Due date"><Input disabled={live?.status === 'void'} type="date" value={f.due_date ?? ''} onChange={(e) => set('due_date', e.target.value)} /></Field>
          </div>
          <LineItems locked={locked} items={f.items ?? []} onChange={(i) => set('items', i)} />
          <div className="grid grid-cols-3 gap-3">
            <Field label="Discount"><MoneyInput disabled={locked} value={f.discount_cents} onChange={(v) => set('discount_cents', v ?? 0)} /></Field>
            <Field label="Tax rate %"><Input disabled={locked} type="number" min="0" max="100" step="0.01" value={(f.tax_rate_bp ?? 0) / 100} onChange={(e) => set('tax_rate_bp', Math.round(Number(e.target.value) * 100))} /></Field>
            <Field label="Tax label"><Input disabled={locked} value={f.tax_label ?? ''} onChange={(e) => set('tax_label', e.target.value)} /></Field>
          </div>
          <Field label="Payment instructions"><Textarea disabled={locked} value={f.payment_instructions ?? ''} onChange={(e) => set('payment_instructions', e.target.value)} /></Field>
          <Field label="Notes"><Textarea disabled={locked} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
          {live?.void_reason && <p className="text-sm text-zinc-500">Void reason: {live.void_reason}</p>}
          {live && (
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-zinc-500">Payments</h4>
              {invPays.length === 0 ? <p className="text-sm text-zinc-500">No payments recorded.</p> : (
                <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">{invPays.map((p) => <li key={p.id} className="flex items-center gap-3 py-1.5"><span>{fmtDay(p.paid_on)}</span><span>{p.method}</span><span className="text-zinc-500">{p.reference}</span><span className="ml-auto font-medium">{formatMoney(p.amount_cents)}</span><Button size="sm" variant="ghost" onClick={() => confirm('Delete this payment record?') && m.remove('payments', p.id, 'Payment removed')}>✕</Button></li>)}</ul>
              )}
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-800/60">
            <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(t.subtotalDueNow)}</span></div>
            {t.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>-{formatMoney(t.discount)}</span></div>}
            {t.tax > 0 && <div className="flex justify-between"><span>{f.tax_label ?? 'Tax'}</span><span>{formatMoney(t.tax)}</span></div>}
            <div className="flex justify-between border-t border-zinc-200 pt-1 font-semibold dark:border-zinc-700"><span>Total</span><span>{formatMoney(t.totalDueNow)}</span></div>
            {live && <><div className="flex justify-between"><span>Paid</span><span>{formatMoney(paidOn(live.id, payments))}</span></div><div className="flex justify-between font-semibold"><span>Balance</span><span>{formatMoney(bal)}</span></div></>}
          </div>
          {!settings.payment_email && <p className="rounded-md bg-amber-50 p-2 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">Set your payment email in Settings so payment instructions are complete.</p>}
          {live && live.status === 'sent' && live.client_id && (
            <div className="space-y-1.5">
              <Button size="sm" variant="outline" className="w-full" onClick={() => setEmail('invoice_send')}>Email invoice</Button>
              {bal > 0 && status === 'overdue' && <Button size="sm" className="w-full" onClick={() => setEmail(reminderTemplateFor(daysLate))}>Send reminder ({daysLate} days late)</Button>}
            </div>
          )}
          <p className="text-[11px] text-zinc-500">Invoices are marked paid only from payments you record. No bank connection.</p>
        </div>
      </div>
      {email && live?.client_id && <EmailModal open onClose={() => setEmail(null)} clientId={live.client_id} invoiceId={live.id} template={email} />}
      {pay && (
        <Modal open onClose={() => setPay(null)} title="Record payment" footer={<><Button variant="ghost" onClick={() => setPay(null)}>Cancel</Button><Button onClick={recordPayment}>Save payment</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount"><MoneyInput value={pay.amount_cents} onChange={(v) => setPay({ ...pay, amount_cents: v ?? 0 })} /></Field>
            <Field label="Date received"><Input type="date" value={pay.paid_on ?? ''} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></Field>
            <Field label="Method"><Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as any })}><option value="etransfer">E-transfer</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="credit_card">Credit card</option><option value="other">Other</option></Select></Field>
            <Field label="Reference"><Input value={pay.reference ?? ''} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="Transfer reference" /></Field>
            <Field label="Notes" className="col-span-2"><Input value={pay.notes ?? ''} onChange={(e) => setPay({ ...pay, notes: e.target.value })} /></Field>
            <p className="col-span-2 text-[11px] text-zinc-500">Balance: {formatMoney(bal)}. Partial payments are fine.</p>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

export { invoiceTotal }
