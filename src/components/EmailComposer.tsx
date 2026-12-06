import { useEffect, useMemo, useState } from 'react'
import { Button, Field, Input, Select, Textarea, CopyButton, Modal, Badge } from './ui'
import { useMut, useRows, useSettings, useLookup } from '@/lib/hooks'
import { emailVars, renderTemplate, templateAvailable, gmailComposeLink, mailtoLink } from '@/lib/generators'
import { EntityPicker, splitEntity, joinEntity } from './forms'
import { task } from '@/lib/automation'
import { addDaysStr, today, fmtDay } from '@/lib/dates'
import { balance } from '@/lib/finance'
import { formatMoney } from '@/lib/money'

const COMMERCIAL = new Set(['cold_intro', 'demo_present', 'followup_7', 'demo_final'])

export function EmailComposer({ leadId, clientId, initialTemplate, initialInvoiceId, onDone }: { leadId?: string | null; clientId?: string | null; initialTemplate?: string; initialInvoiceId?: string; onDone?: () => void }) {
  const { settings } = useSettings()
  const { lead: getLead, client: getClient } = useLookup()
  const { rows: demos } = useRows('demos')
  const { rows: quotes } = useRows('quotes')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const m = useMut()
  const [entity, setEntity] = useState(joinEntity(leadId, clientId))
  const { lead_id, client_id } = splitEntity(entity)
  const lead = getLead(lead_id) ?? (client_id ? undefined : undefined)
  const client = getClient(client_id)
  const linkedLead = lead ?? (client?.lead_id ? getLead(client.lead_id) : undefined)
  const demo = demos.filter((d) => d.lead_id === linkedLead?.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  const relatedQuotes = quotes.filter((q) => (lead_id && q.lead_id === lead_id) || (client_id && q.client_id === client_id))
  const [quoteId, setQuoteId] = useState('')
  const quote = relatedQuotes.find((q) => q.id === quoteId) ?? null
  const relatedInvoices = client_id ? invoices.filter((i) => i.client_id === client_id && i.status === 'sent') : []
  const [invoiceId, setInvoiceId] = useState(initialInvoiceId ?? '')
  const invoice = relatedInvoices.find((i) => i.id === invoiceId) ?? null
  const [tpl, setTpl] = useState(initialTemplate ?? 'cold_intro')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [to, setTo] = useState('')
  const [followDays, setFollowDays] = useState('')
  const [busy, setBusy] = useState(false)
  const extra = invoice ? { invoice_number: invoice.number, invoice_balance: formatMoney(balance(invoice, payments)), invoice_due_date: fmtDay(invoice.due_date), invoice_final_date: fmtDay(addDaysStr(today(), 7)) } : undefined
  const ctx = { lead: linkedLead, client, demo, quote, extra }
  const avail = templateAvailable(tpl, ctx)
  const blocked = COMMERCIAL.has(tpl) && (linkedLead?.do_not_contact || linkedLead?.unsubscribed)
  const phoneOnly = COMMERCIAL.has(tpl) && linkedLead?.consent_basis === 'phone_only'
  const noBasis = COMMERCIAL.has(tpl) && linkedLead && !linkedLead.consent_basis

  const generate = () => {
    const t = settings.email_templates.find((x) => x.key === tpl)
    if (!t) return
    const v = emailVars(settings, ctx)
    setSubject(renderTemplate(t.subject, v))
    setBody(renderTemplate(t.body, v).replace(/^\s*$\n?/gm, (x) => x))
  }
  useEffect(() => { setTo(client?.email ?? linkedLead?.email ?? '') }, [entity])
  useEffect(() => { if (avail.ok) generate() }, [tpl, entity, quoteId, invoiceId, invoice?.updated_at, demo?.id])
  const unfilled = [...new Set(`${subject} ${body}`.match(/\[[^\]\n]{3,60}\]/g) ?? [])]
  const noAddress = COMMERCIAL.has(tpl) && !settings.business_address

  const record = async (status: 'sent' | 'draft') => {
    if (status === 'sent' && !confirm('Record this email as SENT? Only confirm after you have actually sent it from Gmail or your mail app.')) return
    setBusy(true)
    try {
      if (status === 'sent') {
        await m.logActivity({ kind: 'email_sent', lead_id: linkedLead?.id ?? null, client_id: client?.id ?? null, subject, body: `To: ${to}\n\n${body}` }, linkedLead ?? null)
        if (linkedLead && linkedLead.stage === 'New Lead') await m.update('leads', linkedLead.id, { stage: 'Contact Attempted' })
        if (followDays) await m.insert('tasks', task({ type: 'Follow-up', title: `Follow up on email — ${linkedLead?.business_name ?? client?.business_name}`, lead_id: linkedLead?.id ?? null, client_id: client?.id ?? null, due_date: addDaysStr(today(), Number(followDays)), dedupe_key: `email-fu:${linkedLead?.id ?? client?.id}:${addDaysStr(today(), Number(followDays))}` })).catch(() => {})
        m.toast('Recorded as sent')
      } else {
        await m.insert('generated_content', { kind: 'email', lead_id: linkedLead?.id ?? null, client_id: client?.id ?? null, title: subject, content: body, meta: { to, template: tpl } }, 'Draft saved')
      }
      onDone?.()
    } finally { setBusy(false) }
  }

  const tpls = useMemo(() => settings.email_templates, [settings])
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {!leadId && !clientId && <Field label="Recipient record"><EntityPicker value={entity} onChange={setEntity} /></Field>}
        <Field label="Template"><Select value={tpl} onChange={(e) => setTpl(e.target.value)}>{tpls.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select></Field>
        {relatedInvoices.length > 0 && <Field label="Invoice"><Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}><option value="">—</option>{relatedInvoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}</Select></Field>}
        {relatedQuotes.length > 0 && <Field label="Quote"><Select value={quoteId} onChange={(e) => setQuoteId(e.target.value)}><option value="">—</option>{relatedQuotes.map((q) => <option key={q.id} value={q.id}>{q.number}</option>)}</Select></Field>}
      </div>
      {!avail.ok && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">{avail.reason}</p>}
      {blocked && <p className="rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">This lead is marked do-not-contact / unsubscribed. Commercial outreach is blocked.</p>}
      {phoneOnly && !blocked && <p className="rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">This lead's contact basis is "Phone only — no commercial email". Don't send this as a sales email unless they've since agreed to email.</p>}
      {noBasis && !blocked && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">No consent / contact basis is recorded for this lead. Under anti-spam laws such as CASL, publicly listed contact info does not automatically permit commercial email — record the basis on the lead first.</p>}
      {noAddress && !blocked && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">Add your mailing address in Settings → Business first. Anti-spam laws (for example CASL and CAN-SPAM) require a postal address in commercial emails.</p>}
      {tpl === 'invoice_send' && <p className="rounded-md bg-blue-50 p-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">Download the invoice PDF (PDF button on the invoice) and attach it in Gmail before you send. Gmail links can't attach files.</p>}
      {unfilled.length > 0 && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">Fill in before sending: {unfilled.join(', ')}</p>}
      <Field label="To"><Input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Body" hint="edit freely before sending"><Textarea className="min-h-[260px] font-[inherit]" value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Badge color="violet">Template-generated (Mode A)</Badge>
        <CopyButton text={`Subject: ${subject}\n\n${body}`} label="Copy email" />
        <a href={blocked ? undefined : gmailComposeLink(to, subject, body)} target="_blank" rel="noreferrer"><Button variant="outline" size="sm" disabled={!!blocked}>Open in Gmail</Button></a>
        <a href={blocked ? undefined : mailtoLink(to, subject, body)}><Button variant="outline" size="sm" disabled={!!blocked}>Mail app</Button></a>
        <Button variant="outline" size="sm" loading={busy} onClick={() => record('draft')}>Save draft</Button>
        <div className="ml-auto flex items-center gap-2">
          <Select className="h-7 w-36 text-xs" value={followDays} onChange={(e) => setFollowDays(e.target.value)}><option value="">No follow-up</option><option value="3">Follow up in 3 days</option><option value="7">Follow up in 7 days</option><option value="14">Follow up in 14 days</option></Select>
          <Button size="sm" loading={busy} disabled={!!blocked || !subject} onClick={() => record('sent')}>Record as sent</Button>
        </div>
      </div>
      <p className="text-[11px] text-zinc-500">Gmail API sending is not connected — emails are sent by you from Gmail; the CRM only records what you confirm was sent.</p>
    </div>
  )
}

export function EmailModal({ open, onClose, leadId, clientId, template, invoiceId }: { open: boolean; onClose: () => void; leadId?: string | null; clientId?: string | null; template?: string; invoiceId?: string }) {
  return <Modal open={open} onClose={onClose} wide title="Compose email"><EmailComposer leadId={leadId} clientId={clientId} initialTemplate={template} initialInvoiceId={invoiceId} onDone={onClose} /></Modal>
}
