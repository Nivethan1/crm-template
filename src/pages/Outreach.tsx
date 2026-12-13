import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Phone, ExternalLink } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'
import { Badge, Button, Card, Empty, PageHeader, Select, Stat, Tabs, Table, th, td, Textarea, Input, Field, CopyButton } from '@/components/ui'
import { CallLogForm, TaskForm } from '@/components/forms'
import { LeadDetail, ScoreBadge, condLabel, TaskList } from '@/components/LeadDetail'
import { EmailComposer } from '@/components/EmailComposer'
import { useRows, useSettings, useLookup } from '@/lib/hooks'
import { canEmailLead } from '@/lib/automation'
import { scoreLead, callsByLead } from '@/lib/leads'
import { CALL_OUTCOMES } from '@/lib/catalog'
import { today, addDaysStr, dayOf, fmtDateTime, fmtDay } from '@/lib/dates'
import { emailVars, renderTemplate } from '@/lib/generators'
import type { Lead, Task, Activity } from '@/lib/types'
import { WON_STAGE, LOST_STAGE, DEFAULT_SETTINGS } from '@/lib/settings'

export default function Outreach() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'calls'
  return (
    <div>
      <PageHeader title="Outreach" />
      <Tabs className="mb-4" value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { key: 'calls', label: 'Call queue' }, { key: 'email', label: 'Email' }, { key: 'tasks', label: 'Follow-ups & tasks' }, { key: 'scripts', label: 'Scripts' }, { key: 'metrics', label: 'Metrics' }, { key: 'log', label: 'History' },
      ]} />
      {tab === 'calls' && <CallQueue />}
      {tab === 'email' && <EmailTab />}
      {tab === 'tasks' && <Tasks />}
      {tab === 'scripts' && <Scripts />}
      {tab === 'metrics' && <Metrics />}
      {tab === 'log' && <History />}
    </div>
  )
}

function recommendedAction(l: Lead): string {
  if (l.next_follow_up && l.next_follow_up <= today()) return 'Follow-up due'
  switch (l.stage) {
    case 'New Lead': return 'First call'
    case 'Contact Attempted': return 'Try again'
    case 'Contacted': return 'Qualify interest'
    case 'Interested': return 'Book consultation'
    case 'Demo Sent': return 'Ask for demo feedback'
    case 'Quote Sent': return 'Follow up on quote'
    case 'Negotiation': return 'Close the deal'
    default: return 'Check in'
  }
}

function CallQueue() {
  const { rows: leads } = useRows('leads')
  const { rows: demos } = useRows('demos')
  const { rows: acts } = useRows('activities')
  const { settings } = useSettings()
  const [session, setSession] = useState<{ ids: string[]; i: number } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [filter, setFilter] = useState<'due' | 'new' | 'all'>('due')
  const t0 = today()
  const calledToday = new Set(acts.filter((a) => a.kind === 'call' && dayOf(a.occurred_at) === t0).map((a) => a.lead_id))
  const calls = useMemo(() => callsByLead(acts), [acts])
  const queue = useMemo(() => leads
    .filter((l) => !l.archived_at && !l.do_not_contact && !l.client_id && l.phone && l.stage !== WON_STAGE && l.stage !== LOST_STAGE)
    .filter((l) => filter === 'all' || (filter === 'new' ? l.stage === 'New Lead' : (l.next_follow_up ? l.next_follow_up <= t0 : ['New Lead', 'Contact Attempted', 'Interested'].includes(l.stage))))
    .map((l) => ({ l, s: scoreLead(l, settings.scoring, calls.get(l.id)).total, due: !!l.next_follow_up && l.next_follow_up <= t0, p: l.priority === 'high' ? 2 : l.priority === 'medium' ? 1 : 0 }))
    .sort((a, b) => Number(calledToday.has(a.l.id)) - Number(calledToday.has(b.l.id)) || Number(b.due) - Number(a.due) || b.p - a.p || b.s - a.s), [leads, settings.scoring, filter, t0, calls])
  const lastNote = (id: string) => acts.filter((a) => a.lead_id === id && (a.body || a.subject)).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))[0]
  const todayCount = acts.filter((a) => a.kind === 'call' && dayOf(a.occurred_at) === t0).length

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select className="w-56" value={filter} onChange={(e) => setFilter(e.target.value as any)}><option value="due">Due now & uncontacted</option><option value="new">New leads only</option><option value="all">All callable leads</option></Select>
        <span className="text-sm text-zinc-500">{queue.length} in queue · <b>{todayCount}</b> / {settings.targets.daily_calls} calls today</span>
        <div className="h-1.5 w-40 rounded bg-zinc-200 dark:bg-zinc-800"><div className="h-1.5 rounded bg-emerald-500" style={{ width: `${Math.min(100, (todayCount / Math.max(1, settings.targets.daily_calls)) * 100)}%` }} /></div>
        <Button className="ml-auto" disabled={!queue.some((x) => !calledToday.has(x.l.id))} onClick={() => setSession({ ids: queue.filter((x) => !calledToday.has(x.l.id)).map((x) => x.l.id), i: 0 })}><Phone className="h-4 w-4" />Start calling</Button>
      </div>
      {queue.length === 0 ? <Empty title="Call queue is empty">Leads need a phone number and must not be do-not-contact, closed or archived.</Empty> : (
        <Table>
          <thead><tr>{['Business', 'Phone', 'Contact', 'Website', 'Priority', 'Score', 'Last note', 'Next action', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {queue.slice(0, 200).map(({ l, due }) => {
              const d = demos.find((x) => x.lead_id === l.id && x.demo_url)
              const n = lastNote(l.id)
              return (
                <tr key={l.id} className={calledToday.has(l.id) ? 'opacity-50' : ''}>
                  <td className={td}><button className="font-medium hover:underline" onClick={() => setOpen(l.id)}>{l.business_name}</button><div className="text-xs text-zinc-500">{l.industry} {l.location && `· ${l.location}`}</div></td>
                  <td className={td}><a href={`tel:${l.phone}`} className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-blue-600 hover:underline"><Phone className="h-3.5 w-3.5" />{l.phone}</a></td>
                  <td className={td}>{l.contact_name ?? '—'}</td>
                  <td className={td}>{condLabel(l.website_condition)}{l.website && <a href={l.website.startsWith('http') ? l.website : `https://${l.website}`} target="_blank" rel="noreferrer" className="ml-1 inline-block text-zinc-400"><ExternalLink className="h-3 w-3" /></a>}{d && <a href={d.demo_url!} target="_blank" rel="noreferrer" className="ml-1"><Badge color="violet">demo</Badge></a>}</td>
                  <td className={td}><Badge color={l.priority === 'high' ? 'red' : l.priority === 'low' ? 'gray' : 'amber'}>{l.priority}</Badge></td>
                  <td className={td}><ScoreBadge lead={l} /></td>
                  <td className={td + ' max-w-56 text-xs text-zinc-600 dark:text-zinc-400'}><div className="line-clamp-2">{n ? `${n.subject ?? ''} ${n.body ?? ''}` : l.notes ?? '—'}</div></td>
                  <td className={td}><Badge color={due ? 'red' : 'blue'}>{recommendedAction(l)}</Badge></td>
                  <td className={td}><Button size="sm" onClick={() => { const ids = queue.map((x) => x.l.id); setSession({ ids, i: ids.indexOf(l.id) }) }}>Call</Button></td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      )}
      {session && (() => {
        const l = leads.find((x) => x.id === session.ids[session.i])
        if (!l) return null
        const next = () => { if (session.i + 1 < session.ids.length) setSession({ ...session, i: session.i + 1 }); else setSession(null) }
        return <CallLogForm key={l.id} open lead={l} onClose={() => setSession(null)} onNext={next} side={<CallPanel lead={l} acts={acts} pos={`${session.i + 1} of ${session.ids.length}`} />} />
      })()}
      {open && <LeadDetail leadId={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

const httpUrl = (u?: string | null) => (u && /^https?:\/\//i.test(u) ? u : u && !/^[a-z]+:/i.test(u) ? `https://${u}` : null)

/** Everything you need on screen while on the phone with a lead. */
function CallPanel({ lead, acts, pos }: { lead: Lead; acts: Activity[]; pos: string }) {
  const { settings } = useSettings()
  const [key, setKey] = useState('opener')
  const script = settings.call_scripts.find((x) => x.key === key) ?? settings.call_scripts[0]
  const vars = emailVars(settings, { lead })
  const notes = acts.filter((a) => a.lead_id === lead.id && (a.subject || a.body)).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1)).slice(0, 3)
  const site = httpUrl(lead.website), gbp = httpUrl(lead.gbp_url)
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1 text-lg font-semibold text-blue-600 hover:underline"><Phone className="h-4 w-4" />{lead.phone}</a>
        <span className="ml-auto text-xs text-zinc-500">{pos}</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
        {lead.contact_name && <span>Ask for <b>{lead.contact_name}</b></span>}
        {lead.industry && <span>{lead.industry}{lead.location ? ` · ${lead.location}` : ''}</span>}
        {lead.google_rating != null && <span>{lead.google_rating}★ ({lead.review_count ?? 0} reviews)</span>}
        <span>Website: {condLabel(lead.website_condition)}</span>
        {site && <a className="text-blue-600 hover:underline" href={site} target="_blank" rel="noreferrer">open site</a>}
        {gbp && <a className="text-blue-600 hover:underline" href={gbp} target="_blank" rel="noreferrer">Google profile</a>}
      </div>
      {notes.length > 0 && <div className="rounded-md bg-zinc-50 p-2 text-xs dark:bg-zinc-800/60">{notes.map((n) => <div key={n.id}><span className="text-zinc-500">{fmtDay(dayOf(n.occurred_at), 'MMM d')}:</span> {n.subject} {n.body}</div>)}</div>}
      <div className="flex flex-wrap gap-1">{settings.call_scripts.map((x) => <button key={x.key} onClick={() => setKey(x.key)} className={`rounded-full px-2.5 py-1 text-xs ${x.key === script?.key ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'}`}>{x.name}</button>)}</div>
      {script && <p className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-md border border-zinc-200 p-3 leading-relaxed dark:border-zinc-700">{renderTemplate(script.body, vars)}</p>}
    </div>
  )
}

/** Who to email today, next to the composer. */
function EmailTab() {
  const { rows: leads } = useRows('leads')
  const { rows: acts } = useRows('activities')
  const { rows: tasks } = useRows('tasks')
  const { settings } = useSettings()
  const [sel, setSel] = useState<{ id: string; tpl?: string } | null>(null)
  const t0 = today()
  const calls = callsByLead(acts)
  const emailed = new Set(acts.filter((a) => a.kind === 'email_sent').map((a) => a.lead_id))
  const ok = (l: Lead) => !l.archived_at && !l.client_id && !!l.email && !l.do_not_contact && !l.unsubscribed && l.stage !== WON_STAGE && l.stage !== LOST_STAGE
  const due = tasks.filter((t) => t.status === 'open' && t.type === 'Email' && t.lead_id && t.due_date && t.due_date <= t0)
    .map((t) => ({ t, l: leads.find((l) => l.id === t.lead_id) })).filter((x): x is { t: Task; l: Lead } => !!x.l && ok(x.l))
  const fresh = leads.filter((l) => ok(l) && !emailed.has(l.id) && ['New Lead', 'Contact Attempted'].includes(l.stage) && !due.some((d) => d.l.id === l.id))
    .map((l) => ({ l, s: scoreLead(l, settings.scoring, calls.get(l.id)).total })).sort((a, b) => Number(!b.l.phone) - Number(!a.l.phone) || b.s - a.s) // leads you can't call come first.slice(0, 30)
  const row = (l: Lead, label: ReactNode, tpl?: string) => (
    <li key={l.id + (tpl ?? '')} className="flex items-center gap-2 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate">{l.business_name} <span className="text-xs text-zinc-500">{label}</span></span>
      {!canEmailLead(l) && <Badge color="amber">no consent basis</Badge>}
      <Button size="sm" variant={sel?.id === l.id ? undefined : 'outline'} onClick={() => setSel({ id: l.id, tpl })}>Compose</Button>
    </li>
  )
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <div className="space-y-4">
        <Card title={<span>Email tasks due <span className="font-normal text-zinc-500">({due.length})</span></span>}>
          {due.length === 0 ? <p className="text-sm text-zinc-500">None due.</p> : <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{due.map(({ t, l }) => row(l, t.title.split(' — ')[0]))}</ul>}
        </Card>
        <Card title={<span>Not emailed yet <span className="font-normal text-zinc-500">({fresh.length})</span></span>}>
          {fresh.length === 0 ? <p className="text-sm text-zinc-500">Everyone with an email address has been contacted.</p> : <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{fresh.map(({ l }) => row(l, l.phone ? '' : '· no phone', 'cold_intro'))}</ul>}
          <p className="mt-2 text-[11px] text-zinc-500">Unsubscribed and do-not-contact leads are left out. "No consent basis" means you haven't recorded why you're allowed to email them (anti-spam law) — add it on the lead first.</p>
        </Card>
      </div>
      <Card>{sel ? <EmailComposer key={sel.id + (sel.tpl ?? '')} leadId={sel.id} initialTemplate={sel.tpl} onDone={() => setSel(null)} /> : <EmailComposer />}</Card>
    </div>
  )
}

/** Where a task's "Open" button goes: the invoice, quote or project it's about, else its client or lead. */
export function taskLink(t: Pick<Task, 'dedupe_key' | 'lead_id' | 'client_id'>): string | null {
  const [kind, id] = (t.dedupe_key ?? '').split(':')
  if (['pay-chase', 'invoice-send', 'invoice-overdue'].includes(kind) && id) return `/finances?tab=invoices&id=${id}`
  if (['quote-followup', 'quote-invoice', 'quote-expiry'].includes(kind) && id) return `/finances?tab=quotes&id=${id}`
  if (kind.startsWith('project-') && t.client_id) return `/clients?id=${t.client_id}&tab=project`
  if (kind.startsWith('expense-')) return '/finances?tab=expenses'
  if (t.client_id) return `/clients?id=${t.client_id}`
  if (t.lead_id) return `/leads?id=${t.lead_id}`
  return null
}

function Tasks() {
  const { rows: tasks } = useRows('tasks')
  const { nameOf } = useLookup()
  const nav = useNavigate()
  const [edit, setEdit] = useState<Task | null | 'new'>(null)
  const [show, setShow] = useState<'open' | 'done' | 'closed'>('open')
  const t0 = today()
  const list = tasks.filter((t) => (show === 'open' ? t.status === 'open' : show === 'done' ? t.status === 'done' : t.status === 'dismissed' || t.status === 'cancelled'))
    .sort((a, b) => ((a.due_date ?? '9999') < (b.due_date ?? '9999') ? -1 : 1))
  const groups: [string, Task[]][] = show === 'open' ? [
    ['Overdue', list.filter((t) => t.due_date && t.due_date < t0)], ['Today', list.filter((t) => t.due_date === t0)],
    ['Next 7 days', list.filter((t) => t.due_date && t.due_date > t0 && t.due_date <= addDaysStr(t0, 7))], ['Later', list.filter((t) => t.due_date && t.due_date > addDaysStr(t0, 7))], ['No date', list.filter((t) => !t.due_date)],
  ] : [[show === 'done' ? 'Completed' : 'Dismissed / cancelled', list.slice(-200).reverse()]]
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Select className="w-44" value={show} onChange={(e) => setShow(e.target.value as any)}><option value="open">Open</option><option value="done">Completed</option><option value="closed">Dismissed / cancelled</option></Select><Button className="ml-auto" onClick={() => setEdit('new')}>New task</Button></div>
      {list.length === 0 && <Empty title="Nothing here" />}
      {groups.filter(([, ts]) => ts.length).map(([g, ts]) => (
        <Card key={g} title={<span>{g} <span className="font-normal text-zinc-500">({ts.length})</span></span>}>
          <TaskList tasks={ts.map((t) => ({ ...t, title: `${t.title}${!t.title.includes(nameOf(t.lead_id, t.client_id)) && nameOf(t.lead_id, t.client_id) ? ` — ${nameOf(t.lead_id, t.client_id)}` : ''}` }))} onEdit={(t) => setEdit(tasks.find((x) => x.id === t.id) ?? null)} onOpen={(t) => { const to = taskLink(t); if (to) nav(to) }} />
        </Card>
      ))}
      {edit && <TaskForm open task={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function Scripts() {
  const { settings, save } = useSettings()
  const { leads } = useLookup()
  const [leadId, setLeadId] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [text, setText] = useState('')
  const lead = leads.find((l) => l.id === leadId)
  const vars = emailVars(settings, { lead })
  return (
    <div className="space-y-3">
      <Field label="Personalize for lead" className="max-w-sm"><Select value={leadId} onChange={(e) => setLeadId(e.target.value)}><option value="">— generic —</option>{leads.filter((l) => !l.archived_at).map((l) => <option key={l.id} value={l.id}>{l.business_name}</option>)}</Select></Field>
      <div className="grid gap-3 lg:grid-cols-2">
        {settings.call_scripts.map((s) => (
          <Card key={s.key} title={s.name} actions={<><CopyButton text={renderTemplate(s.body, vars)} /><Button size="sm" variant="ghost" onClick={() => { setEditing(s.key); setText(s.body) }}>Edit</Button>{DEFAULT_SETTINGS.call_scripts.some((d) => d.key === s.key && d.body !== s.body) && <Button size="sm" variant="ghost" onClick={async () => { const d = DEFAULT_SETTINGS.call_scripts.find((x) => x.key === s.key); if (d && confirm('Reset this script to the default wording?')) await save({ call_scripts: settings.call_scripts.map((x) => (x.key === s.key ? d : x)) }) }}>Reset</Button>}</>}>
            {editing === s.key ? (
              <div className="space-y-2"><Textarea className="min-h-60" value={text} onChange={(e) => setText(e.target.value)} />
                <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button size="sm" onClick={async () => { await save({ call_scripts: settings.call_scripts.map((x) => (x.key === s.key ? { ...x, body: text } : x)) }); setEditing(null) }}>Save</Button></div></div>
            ) : <p className="whitespace-pre-wrap text-sm">{renderTemplate(s.body, vars)}</p>}
          </Card>
        ))}
      </div>
    </div>
  )
}

function Metrics() {
  const { rows: acts } = useRows('activities')
  const [days, setDays] = useState('30')
  const from = days === 'all' ? '0000' : addDaysStr(today(), -Number(days) + 1)
  const calls = acts.filter((a) => a.kind === 'call' && dayOf(a.occurred_at) >= from)
  const o = (k: string) => CALL_OUTCOMES.find((x) => x.key === k) as any
  const reached = calls.filter((c) => o(c.outcome ?? '')?.reached).length
  const dm = calls.filter((c) => o(c.outcome ?? '')?.dm).length
  const interested = calls.filter((c) => o(c.outcome ?? '')?.interested).length
  const meetings = calls.filter((c) => o(c.outcome ?? '')?.meeting).length
  const contactedLeads = new Set(calls.map((c) => c.lead_id)).size
  // Won = moved to Closed Won during the period (from the stage-change history, not the last edit date)
  const won = new Set(acts.filter((a) => a.kind === 'stage_change' && a.subject?.endsWith(`→ ${WON_STAGE}`) && dayOf(a.occurred_at) >= from).map((a) => a.lead_id)).size
  const { settings } = useSettings()
  const chartDays = days === '1' ? 7 : days === 'all' ? 90 : Math.min(90, Number(days))
  const perDay = Array.from({ length: chartDays }, (_, k) => { const d = addDaysStr(today(), k - chartDays + 1); return { d: fmtDay(d, 'MMM d'), calls: acts.filter((a) => a.kind === 'call' && dayOf(a.occurred_at) === d).length } })
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
  const emails = acts.filter((a) => a.kind === 'email_sent' && dayOf(a.occurred_at) >= from).length
  return (
    <div className="space-y-4">
      <Select className="w-40" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All time</option></Select>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
        <Stat label="Calls completed" value={calls.length} />
        <Stat label="Emails recorded sent" value={emails} />
        <Stat label="Contact rate" value={pct(reached, calls.length)} sub={`${reached} reached a person`} />
        <Stat label="Decision-maker rate" value={pct(dm, calls.length)} sub={`${dm} DM conversations`} />
        <Stat label="Interest rate" value={pct(interested, dm)} sub="of DM conversations" />
        <Stat label="Meeting booking rate" value={pct(meetings, calls.length)} sub={`${meetings} meetings/consultations`} />
        <Stat label="Lead conversion" value={pct(won, contactedLeads)} sub={`${won} won / ${contactedLeads} leads called`} />
      </div>
      <Card title={`Calls per day (last ${chartDays} days)`}>
        <div className="h-48"><ResponsiveContainer><BarChart data={perDay}><XAxis dataKey="d" fontSize={10} interval="preserveStartEnd" /><YAxis fontSize={11} allowDecimals={false} /><Tooltip /><ReferenceLine y={settings.targets.daily_calls} stroke="#10b981" strokeDasharray="4 4" label={{ value: 'target', fontSize: 10, fill: '#10b981', position: 'insideTopRight' }} /><Bar dataKey="calls" name="Calls" fill="#3b82f6" /></BarChart></ResponsiveContainer></div>
      </Card>
      <Card title="Metric definitions">
        <ul className="list-disc space-y-1 pl-5 text-xs text-zinc-600 dark:text-zinc-400">
          <li><b>Contact rate</b> = calls where a person answered (any outcome except no answer, voicemail, wrong number) ÷ calls.</li>
          <li><b>Decision-maker rate</b> = calls with outcome Spoke to decision-maker, Interested, Not interested, Consultation, Meeting or Deal closed ÷ calls.</li>
          <li><b>Interest rate</b> = calls with outcome Interested, Consultation, Meeting or Deal closed ÷ decision-maker calls.</li>
          <li><b>Meeting booking rate</b> = calls with outcome Consultation scheduled, Meeting booked or Deal closed ÷ calls.</li>
          <li><b>Lead conversion</b> = leads moved to Closed Won in the period ÷ distinct leads called in the period (approximation).</li>
        </ul>
      </Card>
    </div>
  )
}

function History() {
  const { rows: acts } = useRows('activities')
  const { nameOf } = useLookup()
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const list = acts.filter((a) => (!kind || a.kind === kind) && (!q || `${a.subject} ${a.body} ${nameOf(a.lead_id, a.client_id)}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1)).slice(0, 300)
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><Input className="w-64" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="w-44" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All activity</option><option value="call">Calls</option><option value="email_sent">Emails sent</option><option value="email_received">Emails received</option><option value="note">Notes</option><option value="stage_change">Stage changes</option></Select></div>
      {list.length === 0 ? <Empty title="No activity yet" /> : (
        <Table><thead><tr>{['When', 'Who', 'Type', 'Summary'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.map((a) => <tr key={a.id}><td className={td + ' whitespace-nowrap text-xs'}>{fmtDateTime(a.occurred_at)}</td><td className={td}>{nameOf(a.lead_id, a.client_id)}</td><td className={td}><Badge>{a.kind.replace('_', ' ')}</Badge></td><td className={td + ' text-xs'}><b>{a.subject}</b> {a.body?.slice(0, 200)}</td></tr>)}</tbody>
        </Table>
      )}
      <p className="text-[11px] text-zinc-500">Showing latest 300. {fmtDay(today())}</p>
    </div>
  )
}
