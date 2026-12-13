import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Phone, Mail, Globe, MapPin, ExternalLink, Pencil, Archive, Trash2, RotateCcw, UserPlus } from 'lucide-react'
import { Badge, Button, Card, Drawer, Field, Input, Modal, Select, Tabs, Textarea, MoneyInput, Checkbox, Empty, CopyButton } from './ui'
import { LeadForm, CallLogForm, TaskForm } from './forms'
import { EmailModal } from './EmailComposer'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import type { Activity, Demo, Lead, Task } from '@/lib/types'
import { scoreLead } from '@/lib/leads'
import { CALL_OUTCOMES, DEMO_STATUSES, WEBSITE_CONDITIONS, CONSENT_BASES } from '@/lib/catalog'
import { formatMoney } from '@/lib/money'
import { fmtDay, fmtDateTime, today, addDaysStr, daysBetween, nowIso } from '@/lib/dates'
import { convertLead, type WonOptions } from '@/lib/workflows'
import { LOST_STAGE, WON_STAGE } from '@/lib/settings'

export const priorityColor = (p: string) => (p === 'high' ? 'red' : p === 'low' ? 'gray' : 'amber') as any
export const condLabel = (k: string) => WEBSITE_CONDITIONS.find((c) => c.key === k)?.label ?? k
/** Only open http(s) links; add https:// when a pasted link has no scheme. */
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : /^[a-z][a-z0-9+.-]*:/i.test(u) ? undefined : `https://${u}`)

export function ScoreBadge({ lead }: { lead: Lead }) {
  const { settings } = useSettings()
  const { rows: activities } = useRows('activities')
  const s = scoreLead(lead, settings.scoring, activities)
  const color = s.total >= 70 ? 'green' : s.total >= 45 ? 'amber' : 'gray'
  return <Badge color={color as any}>{s.total}{s.overridden ? '*' : ''}</Badge>
}

export function ActivityTimeline({ items }: { items: Activity[] }) {
  if (!items.length) return <Empty title="No activity yet">Calls, emails and stage changes will appear here.</Empty>
  return (
    <ol className="space-y-3">
      {items.map((a) => (
        <li key={a.id} className="flex gap-3 text-sm">
          <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-600" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge color={a.kind === 'call' ? 'blue' : a.kind.startsWith('email') ? 'violet' : a.kind === 'stage_change' ? 'amber' : 'gray'}>{a.kind.replace('_', ' ')}</Badge>
              <span className="font-medium">{a.subject ?? (a.outcome ? CALL_OUTCOMES.find((o) => o.key === a.outcome)?.label : '')}</span>
              {a.duration_min != null && <span className="text-xs text-zinc-500">{a.duration_min} min</span>}
              <span className="ml-auto text-xs text-zinc-400">{fmtDateTime(a.occurred_at)}</span>
            </div>
            {a.body && <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">{a.body}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function TaskList({ tasks, onEdit, onOpen }: { tasks: Task[]; onEdit?: (t: Task) => void; onOpen?: (t: Task) => void }) {
  const m = useMut()
  if (!tasks.length) return <Empty title="No open tasks" />
  const t0 = today()
  return (
    <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
      {tasks.map((t) => (
        <li key={t.id} className="flex items-center gap-2 py-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-zinc-900" checked={t.status === 'done'} onChange={() => m.update('tasks', t.id, t.status === 'done' ? { status: 'open', completed_at: null } : { status: 'done', completed_at: nowIso() })} aria-label="Complete" />
          <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onEdit?.(t)}>{t.title}</button>
          <Badge color={t.due_date && t.due_date < t0 ? 'red' : t.due_date === t0 ? 'blue' : 'gray'}>{t.due_date ? fmtDay(t.due_date, 'MMM d') : 'No date'}</Badge>
          {onOpen && (t.lead_id || t.client_id || t.dedupe_key) && <Button size="sm" variant="ghost" onClick={() => onOpen(t)}>Open</Button>}
          <Button size="sm" variant="ghost" title="Snooze 1 day" onClick={() => m.update('tasks', t.id, { due_date: addDaysStr(t.due_date && t.due_date > t0 ? t.due_date : t0, 1) })}>+1d</Button>
          <Button size="sm" variant="ghost" title="Dismiss" onClick={() => m.update('tasks', t.id, { status: 'dismissed' })}>✕</Button>
        </li>
      ))}
    </ul>
  )
}

// ---------------- Demo tracker ----------------
export function DemoTracker({ lead }: { lead: Lead }) {
  const { settings } = useSettings()
  const { rows: demos } = useRows('demos')
  const m = useMut()
  const [email, setEmail] = useState<string | null>(null)
  const [convert, setConvert] = useState(false)
  const demo = demos.filter((d) => d.lead_id === lead.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  const [f, setF] = useState<Partial<Demo>>(demo ?? {})
  const set = (k: keyof Demo, v: any) => setF((x) => ({ ...x, [k]: v === '' ? null : v }))

  if (!demo)
    return <Empty title="No website demonstration" action={<div className="flex gap-2"><Button size="sm" onClick={() => m.insert('demos', { lead_id: lead.id, status: 'planned', created_on: today() }, 'Demo planned')}>Plan a demo</Button><Button size="sm" variant="outline" onClick={() => m.insert('demos', { lead_id: lead.id, status: 'not_required' })}>Not required</Button></div>}>Track a free personalized demo (default {settings.automation.demo_expiry_days}-day availability).</Empty>

  const save = async (patch: Partial<Demo> = {}) => {
    const next = { ...f, ...patch }
    await m.update('demos', demo.id, next, 'Demo updated')
    setF(next)
  }
  const markSent = async () => {
    const sent = today()
    await save({ status: 'sent', sent_on: sent, expires_on: f.expires_on && f.sent_on ? f.expires_on : addDaysStr(sent, settings.automation.demo_expiry_days) })
    const stages = settings.stages
    if (stages.indexOf('Demo Sent') > stages.indexOf(lead.stage)) { await m.update('leads', lead.id, { stage: 'Demo Sent' }); await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → Demo Sent` }) }
  }
  const remaining = demo.expires_on ? daysBetween(today(), demo.expires_on) : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge color={demo.status === 'sent' ? 'blue' : demo.status === 'accepted' ? 'green' : demo.status === 'expired' || demo.status === 'declined' ? 'red' : 'gray'}>{DEMO_STATUSES.find((s) => s.key === demo.status)?.label}</Badge>
        {remaining != null && demo.status === 'sent' && <Badge color={remaining <= 3 ? 'red' : 'amber'}>{remaining >= 0 ? `${remaining} days remaining` : 'expired'}</Badge>}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {demo.demo_url && <a href={demo.demo_url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline"><ExternalLink className="h-3.5 w-3.5" />Open demo</Button></a>}
          {demo.demo_url && <CopyButton text={demo.demo_url} label="Copy URL" />}
          {demo.status !== 'sent' && <Button size="sm" onClick={markSent} disabled={!f.demo_url}>Mark as sent</Button>}
          <Button size="sm" variant="outline" onClick={() => setEmail('demo_present')}>Outreach email</Button>
          <Button size="sm" variant="outline" onClick={() => setEmail('followup_7')}>Follow-up email</Button>
          {demo.expires_on && <Button size="sm" variant="outline" onClick={() => save({ expires_on: addDaysStr(demo.expires_on! < today() ? today() : demo.expires_on!, 7), status: demo.status === 'expired' ? 'sent' : demo.status })}>Extend 7 days</Button>}
          <Button size="sm" variant="outline" onClick={async () => { await save({ status: 'accepted' }); if (!lead.client_id && confirm(`${lead.business_name} accepted the demo. Convert them to a client now?`)) setConvert(true) }}>Mark accepted</Button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Status"><Select value={f.status} onChange={(e) => set('status', e.target.value)}>{DEMO_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select></Field>
        <Field label="Proposed monthly package"><Select value={f.proposed_package ?? ''} onChange={(e) => set('proposed_package', e.target.value)}><option value="">—</option>{settings.packages.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select></Field>
        <Field label="Site-builder project URL"><Input value={f.readdy_url ?? ''} onChange={(e) => set('readdy_url', e.target.value)} /></Field>
        <Field label="Published demo URL"><Input value={f.demo_url ?? ''} onChange={(e) => set('demo_url', e.target.value)} /></Field>
        <Field label="Created"><Input type="date" value={f.created_on ?? ''} onChange={(e) => set('created_on', e.target.value)} /></Field>
        <Field label="Sent"><Input type="date" value={f.sent_on ?? ''} onChange={(e) => set('sent_on', e.target.value)} /></Field>
        <Field label="Expires" hint={`default sent + ${settings.automation.demo_expiry_days} days`}><Input type="date" value={f.expires_on ?? ''} onChange={(e) => set('expires_on', e.target.value)} /></Field>
        <Field label="Proposed development price"><MoneyInput value={f.proposed_price_cents} onChange={(v) => set('proposed_price_cents', v)} /></Field>
        <Field label="Customer feedback" className="sm:col-span-2"><Textarea value={f.feedback ?? ''} onChange={(e) => set('feedback', e.target.value)} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
      <div className="flex justify-between">
        <p className="text-[11px] text-zinc-500">Expiry is tracked here only — the CRM does not take the external demo site offline.</p>
        <Button size="sm" onClick={() => save(f.feedback && demo.status === 'sent' ? { status: 'feedback' } : {})}>Save demo</Button>
      </div>
      {email && <EmailModal open onClose={() => setEmail(null)} leadId={lead.id} template={email} />}
      {convert && <ClosedWonDialog lead={lead} onClose={() => setConvert(false)} />}
    </div>
  )
}

// ---------------- Closed won / lost ----------------
export function ClosedWonDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { settings } = useSettings()
  const { rows: pricing } = useRows('pricing_records')
  const { rows: demos } = useRows('demos')
  const m = useMut()
  const nav = useNavigate()
  const rec = pricing.filter((p) => p.lead_id === lead.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  const demo = demos.find((d) => d.lead_id === lead.id)
  const pkgKey = rec?.package_key ?? demo?.proposed_package ?? ''
  const [o, setO] = useState<WonOptions>({
    createProject: true, projectTitle: `${lead.business_name} website`,
    agreedPrice: rec?.final_price_cents ?? rec?.proposed_price_cents ?? demo?.proposed_price_cents ?? lead.estimated_value_cents ?? null,
    packageKey: pkgKey || null, monthlyPrice: settings.packages.find((p) => p.key === pkgKey)?.monthly_cents ?? null,
    billingFrequency: 'monthly', serviceStart: today(), serviceAtLaunch: true, onboardingTasks: true, createInvoice: false,
  })
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (o.packageKey && o.monthlyPrice == null) return m.toast('Enter the agreed monthly price', 'err')
    setBusy(true)
    try {
      const c = await convertLead(lead, settings, { ...o, serviceAtLaunch: o.createProject && o.serviceAtLaunch })
      if (rec && rec.outcome === 'pending') await m.update('pricing_records', rec.id, { outcome: 'accepted', final_price_cents: o.agreedPrice, package_key: o.packageKey })
      await m.invalidate('leads', 'clients', 'projects', 'client_services', 'tasks', 'invoices', 'consultations', 'quotes', 'pricing_records', 'activities')
      m.toast(`${lead.business_name} is now a client`)
      onClose(); nav(`/clients?id=${c.id}`)
    } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Closed Won — ${lead.business_name}`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>Convert to client</Button></>}>
      <div className="space-y-3">
        <p className="text-xs text-zinc-500">Creates (or reuses) the client record, transfers business details, consultations, pricing history and quotes, and cancels prospecting reminders.</p>
        <Checkbox checked={o.createProject} onChange={(v) => setO({ ...o, createProject: v })} label="Create website project" />
        {o.createProject && <div className="grid grid-cols-2 gap-3 pl-6"><Field label="Project title"><Input value={o.projectTitle} onChange={(e) => setO({ ...o, projectTitle: e.target.value })} /></Field><Field label="Agreed development price"><MoneyInput value={o.agreedPrice} onChange={(v) => setO({ ...o, agreedPrice: v })} /></Field></div>}
        <Field label="Recurring service package">
          <Select value={o.packageKey ?? ''} onChange={(e) => { const p = settings.packages.find((x) => x.key === e.target.value); setO({ ...o, packageKey: e.target.value || null, monthlyPrice: p?.monthly_cents ?? null }) }}>
            <option value="">No recurring package</option>{settings.packages.filter((p) => p.active).map((p) => <option key={p.key} value={p.key}>{p.name}{p.monthly_cents != null ? ` — ${formatMoney(p.monthly_cents)}/mo` : ' — custom'}</option>)}
          </Select>
        </Field>
        {o.packageKey && <div className="grid grid-cols-3 gap-3 pl-6">
          <Field label="Agreed monthly price"><MoneyInput value={o.monthlyPrice} onChange={(v) => setO({ ...o, monthlyPrice: v })} /></Field>
          <Field label="Billing"><Select value={o.billingFrequency} onChange={(e) => setO({ ...o, billingFrequency: e.target.value as any })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annual">Annual</option></Select></Field>
          {!(o.createProject && o.serviceAtLaunch) && <Field label="First billing date"><Input type="date" value={o.serviceStart} onChange={(e) => setO({ ...o, serviceStart: e.target.value })} /></Field>}
        </div>}
        {o.packageKey && o.createProject && <div className="pl-6"><Checkbox checked={!!o.serviceAtLaunch} onChange={(v) => setO({ ...o, serviceAtLaunch: v })} label="Start billing when the website goes live (when you mark the project Published)" /></div>}
        <Checkbox checked={o.onboardingTasks} onChange={(v) => setO({ ...o, onboardingTasks: v })} label="Create onboarding tasks" />
        <Checkbox checked={o.createInvoice} onChange={(v) => setO({ ...o, createInvoice: v })} label="Create a draft development invoice (you can edit it before sending — e.g. for a deposit)" />
      </div>
    </Modal>
  )
}

export function ClosedLostDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { rows: pricing } = useRows('pricing_records')
  const { rows: quotes } = useRows('quotes')
  const { rows: tasks } = useRows('tasks')
  const m = useMut()
  const rec = pricing.filter((p) => p.lead_id === lead.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  const [reason, setReason] = useState('')
  const [feedback, setFeedback] = useState('')
  const [finalOffer, setFinalOffer] = useState<number | null>(rec?.proposed_price_cents ?? null)
  const [followUp, setFollowUp] = useState('')
  const [archive, setArchive] = useState(false)
  const go = async () => {
    await m.update('leads', lead.id, { stage: LOST_STAGE, lost_reason: reason || null, next_follow_up: followUp || null, archived_at: archive ? nowIso() : null })
    await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → ${LOST_STAGE}`, body: [reason && `Reason: ${reason}`, feedback && `Feedback: ${feedback}`, finalOffer != null && `Final offer: ${formatMoney(finalOffer)}`].filter(Boolean).join('\n') || null })
    if (rec && rec.outcome === 'pending') await m.update('pricing_records', rec.id, { outcome: 'rejected', reason: reason || feedback || null, proposed_price_cents: finalOffer ?? rec.proposed_price_cents })
    for (const q of quotes.filter((q) => q.lead_id === lead.id && (q.status === 'sent' || q.status === 'draft'))) await m.update('quotes', q.id, { status: 'declined' })
    for (const t of tasks.filter((t) => t.lead_id === lead.id && t.status === 'open')) await m.update('tasks', t.id, { status: 'cancelled' })
    if (followUp) await m.insert('tasks', { type: 'Follow-up', title: `Re-engage ${lead.business_name}`, lead_id: lead.id, due_date: followUp, priority: 'low', status: 'open', dedupe_key: `reengage:${lead.id}:${followUp}` }).catch(() => {})
    m.toast('Marked Closed Lost'); onClose()
  }
  return (
    <Modal open onClose={onClose} title={`Closed Lost — ${lead.business_name}`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={go}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Reason lost"><Select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">—</option>{['Price too high', 'No budget', 'Not the right time', 'Chose a competitor', 'Built it themselves', 'No response', 'Not interested', 'Other'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
        <Field label="Customer feedback"><Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} /></Field>
        <Field label="Final offered price"><MoneyInput value={finalOffer} onChange={setFinalOffer} /></Field>
        <Field label="Future follow-up (optional)"><Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} /></Field>
        <Checkbox checked={archive} onChange={setArchive} label="Archive lead" />
        <p className="text-[11px] text-zinc-500">Open quotes are marked declined, open tasks cancelled, and the pricing record kept for future analysis.</p>
      </div>
    </Modal>
  )
}

// ---------------- Lead drawer ----------------
export function LeadDetail({ leadId, onClose, initialTab = 'overview', initialModal = null }: { leadId: string; onClose: () => void; initialTab?: string; initialModal?: 'won' | 'lost' | null }) {
  const { rows: leads } = useRows('leads')
  const { rows: activities } = useRows('activities')
  const { rows: tasks } = useRows('tasks')
  const { rows: consultations } = useRows('consultations')
  const { rows: quotes } = useRows('quotes')
  const { settings } = useSettings()
  const m = useMut()
  const nav = useNavigate()
  const lead = leads.find((l) => l.id === leadId)
  const [tab, setTab] = useState(initialTab)
  const [modal, setModal] = useState<null | 'edit' | 'call' | 'task' | 'email' | 'won' | 'lost'>(initialModal)
  const [editTask, setEditTask] = useState<Task | null>(null)
  const [note, setNote] = useState('')
  const acts = useMemo(() => activities.filter((a) => a.lead_id === leadId).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1)), [activities, leadId])
  if (!lead) return null
  const score = scoreLead(lead, settings.scoring, acts)
  const openTasks = tasks.filter((t) => t.lead_id === lead.id && t.status === 'open').sort((a, b) => ((a.due_date ?? '9') < (b.due_date ?? '9') ? -1 : 1))
  const cons = consultations.filter((c) => c.lead_id === lead.id)
  const qs = quotes.filter((q) => q.lead_id === lead.id)

  const setStage = async (stage: string) => {
    if (stage === WON_STAGE) return setModal('won')
    if (stage === LOST_STAGE) return setModal('lost')
    await m.update('leads', lead.id, { stage })
    await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → ${stage}` })
  }

  return (
    <Drawer open onClose={onClose}
      title={<div className="flex items-center gap-2"><span className="truncate">{lead.business_name}</span><ScoreBadge lead={lead} />{lead.archived_at && <Badge>Archived</Badge>}{lead.do_not_contact && <Badge color="red">DNC</Badge>}{lead.client_id && <Badge color="green">Client</Badge>}</div>}
      actions={<Button variant="ghost" size="icon" onClick={() => setModal('edit')} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>}>
      <div className="border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          {lead.phone && <a href={`tel:${lead.phone}`} className="flex items-center gap-1 hover:text-zinc-900 dark:hover:text-white"><Phone className="h-3.5 w-3.5" />{lead.phone}</a>}
          {lead.email && <span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{lead.email}</span>}
          {lead.website && <a href={lead.website.startsWith('http') ? lead.website : `https://${lead.website}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:underline"><Globe className="h-3.5 w-3.5" />{lead.website}</a>}
          {lead.location && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{lead.location}</span>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Select className="h-7 w-48 text-xs" value={lead.stage} onChange={(e) => setStage(e.target.value)}>{settings.stages.map((s) => <option key={s}>{s}</option>)}</Select>
          <Button size="sm" onClick={() => setModal('call')}><Phone className="h-3.5 w-3.5" />Log call</Button>
          <Button size="sm" variant="outline" onClick={() => setModal('email')}><Mail className="h-3.5 w-3.5" />Email</Button>
          <Button size="sm" variant="outline" onClick={() => setModal('task')}>Follow-up</Button>
          <Button size="sm" variant="outline" onClick={() => nav(`/ai?tab=consult&new=1&lead=${lead.id}`)}>Consultation</Button>
          <Button size="sm" variant="outline" onClick={() => nav(`/ai?tab=readdy&lead=${lead.id}`)}>Site-builder prompt</Button>
          <Button size="sm" variant="outline" onClick={() => nav(`/finances?tab=quotes&new=1&lead=${lead.id}`)}>Quote</Button>
          {!lead.client_id && <Button size="sm" variant="outline" onClick={() => setModal('won')}><UserPlus className="h-3.5 w-3.5" />Convert</Button>}
        </div>
      </div>
      <Tabs className="px-3" value={tab} onChange={setTab} tabs={[
        { key: 'overview', label: 'Overview' }, { key: 'activity', label: `Activity (${acts.length})` }, { key: 'demo', label: 'Demo' },
        { key: 'tasks', label: `Tasks (${openTasks.length})` }, { key: 'sales', label: `Consultations & quotes (${cons.length + qs.length})` },
      ]} />
      <div className="p-5">
        {tab === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              {([['Industry', lead.industry], ['Contact', [lead.contact_name, lead.contact_position].filter(Boolean).join(', ')], ['Website condition', condLabel(lead.website_condition)],
                ['Priority', lead.priority], ['Source', lead.source], ['Google', lead.google_rating != null ? `${lead.google_rating}★ (${lead.review_count ?? '?'})` : null],
                ['Est. development', formatMoney(lead.estimated_value_cents, settings.currency, { whole: true })], ['Potential MRR', formatMoney(lead.potential_mrr_cents, settings.currency)],
                ['Last contacted', fmtDateTime(lead.last_contacted_at)], ['Next follow-up', fmtDay(lead.next_follow_up)], ['Added', fmtDay(lead.created_at)], ['Contact basis', CONSENT_BASES.find((c) => c.key === lead.consent_basis)?.short ?? lead.consent_basis ?? 'not recorded'],
              ] as [string, any][]).map(([k, v]) => <div key={k}><div className="text-[11px] uppercase tracking-wide text-zinc-400">{k}</div><div className="truncate">{v || '—'}</div></div>)}
            </div>
            {!lead.consent_basis && !lead.do_not_contact && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <span>No contact basis recorded — needed before sales emails (anti-spam law).</span>
                <Select className="h-7 w-64 text-xs text-zinc-900" value="" onChange={(e) => e.target.value && m.update('leads', lead.id, { consent_basis: e.target.value }, 'Contact basis saved')}><option value="">Set contact basis…</option>{CONSENT_BASES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
              </div>
            )}
            {(lead.gbp_url || lead.maps_url) && <div className="flex gap-4">{lead.gbp_url && <a className="text-xs text-blue-600 hover:underline" href={safeUrl(lead.gbp_url)} target="_blank" rel="noreferrer">Open Google Business Profile</a>}{lead.maps_url && <a className="text-xs text-blue-600 hover:underline" href={safeUrl(lead.maps_url)} target="_blank" rel="noreferrer">Open in Google Maps</a>}</div>}
            {[['Website opportunities', lead.opportunities], ['SEO opportunities', lead.seo_opportunities], ['AEO opportunities', lead.aeo_opportunities], ['Description', lead.description], ['Notes', lead.notes], ['Lost reason', lead.lost_reason]]
              .filter(([, v]) => v).map(([k, v]) => <div key={k as string}><div className="text-[11px] uppercase tracking-wide text-zinc-400">{k}</div><p className="whitespace-pre-wrap text-sm">{v}</p></div>)}
            {lead.tags.length > 0 && <div className="flex flex-wrap gap-1">{lead.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
            <Card title={`Lead score: ${score.total} / ${score.max}${score.overridden ? ' (manual override)' : ''}`}>
              <div className="space-y-1.5">
                {score.parts.map((p) => (
                  <div key={p.label} className="flex items-center gap-2 text-xs">
                    <span className="w-40 shrink-0">{p.label}</span>
                    <div className="h-1.5 flex-1 rounded bg-zinc-100 dark:bg-zinc-800"><div className="h-1.5 rounded bg-zinc-800 dark:bg-zinc-200" style={{ width: `${(p.points / p.max) * 100}%` }} /></div>
                    <span className="w-12 text-right tabular-nums">{p.points}/{p.max}</span>
                    <span className={`w-36 truncate ${p.known ? 'text-zinc-500' : 'italic text-zinc-400'}`}>{p.note}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-zinc-500">Internal prioritization estimate from known information ({score.knownCriteria}/{score.parts.length} criteria known) — not a conversion probability.</p>
            </Card>
            <div className="flex flex-wrap gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
              {lead.archived_at
                ? <Button size="sm" variant="outline" onClick={() => m.update('leads', lead.id, { archived_at: null }, 'Lead restored')}><RotateCcw className="h-3.5 w-3.5" />Restore</Button>
                : <Button size="sm" variant="outline" onClick={() => m.update('leads', lead.id, { archived_at: nowIso() }, 'Lead archived')}><Archive className="h-3.5 w-3.5" />Archive</Button>}
              <Button size="sm" variant="ghost" className="text-red-600" onClick={async () => { if (confirm(`Permanently delete ${lead.business_name} and its calls, tasks and demo? This cannot be undone. (Archive keeps history.)`)) { await m.remove('leads', lead.id, 'Lead deleted'); onClose() } }}><Trash2 className="h-3.5 w-3.5" />Delete</Button>
            </div>
          </div>
        )}
        {tab === 'activity' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Input placeholder="Add a note, or record a received email…" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" variant="outline" className="h-9" disabled={!note.trim()} onClick={async () => { await m.logActivity({ kind: 'note', lead_id: lead.id, body: note.trim() }); setNote('') }}>Note</Button>
              <Button size="sm" variant="outline" className="h-9" disabled={!note.trim()} onClick={async () => { await m.logActivity({ kind: 'email_received', lead_id: lead.id, subject: 'Email received', body: note.trim() }); setNote('') }}>Received email</Button>
            </div>
            <ActivityTimeline items={acts} />
          </div>
        )}
        {tab === 'demo' && <DemoTracker lead={lead} />}
        {tab === 'tasks' && <div><div className="mb-2 flex justify-end"><Button size="sm" onClick={() => setModal('task')}>Add task</Button></div><TaskList tasks={openTasks} onEdit={setEditTask} /></div>}
        {tab === 'sales' && (
          <div className="space-y-4">
            <Card title="Consultations" actions={<Button size="sm" variant="outline" onClick={() => nav(`/ai?tab=consult&new=1&lead=${lead.id}`)}>New</Button>}>
              {cons.length ? <ul className="space-y-1 text-sm">{cons.map((c) => <li key={c.id}><button className="hover:underline" onClick={() => nav(`/ai?tab=consult&id=${c.id}`)}>{fmtDay(c.created_at)} — {c.status}</button></li>)}</ul> : <p className="text-sm text-zinc-500">None yet.</p>}
            </Card>
            <Card title="Quotes">
              {qs.length ? <ul className="space-y-1 text-sm">{qs.map((q) => <li key={q.id}><button className="hover:underline" onClick={() => nav(`/finances?tab=quotes&id=${q.id}`)}>{q.number} — {q.title} <Badge>{q.status}</Badge></button></li>)}</ul> : <p className="text-sm text-zinc-500">None yet.</p>}
            </Card>
          </div>
        )}
      </div>
      {modal === 'edit' && <LeadForm open lead={lead} onClose={() => setModal(null)} />}
      {modal === 'call' && <CallLogForm open lead={lead} onClose={() => setModal(null)} />}
      {modal === 'task' && <TaskForm open defaults={{ lead_id: lead.id, title: `Follow up — ${lead.business_name}` }} onClose={() => setModal(null)} />}
      {editTask && <TaskForm open task={editTask} onClose={() => setEditTask(null)} />}
      {modal === 'email' && <EmailModal open leadId={lead.id} onClose={() => setModal(null)} />}
      {modal === 'won' && <ClosedWonDialog lead={lead} onClose={() => setModal(null)} />}
      {modal === 'lost' && <ClosedLostDialog lead={lead} onClose={() => setModal(null)} />}
    </Drawer>
  )
}
