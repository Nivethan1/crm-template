import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts'
import { Badge, Button, Card, Stat, Empty } from '@/components/ui'
import { useRows, useSettings, useLookup } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'
import { today, addDaysStr, dayOf, fmtDay, fmtTime, parseDay, isoToLocal, nowIso } from '@/lib/dates'
import { stageSinceMap, isStuck } from '@/lib/pipeline'
import { useMfaOn, setupItems } from '@/lib/setup'
import { paymentBoard, reminderTemplateFor } from '@/lib/finance'
import { EmailModal } from '@/components/EmailComposer'
import { scoreLead, callsByLead } from '@/lib/leads'
import { useFinanceSummary } from './Finances'
import { WON_STAGE, LOST_STAGE } from '@/lib/settings'
import { MODE } from '@/lib/db'
import { resetDemoData } from '@/lib/demo'
import { useQueryClient } from '@tanstack/react-query'

// Colours readable on both light and dark backgrounds.
const COLORS = ['#6366f1', '#10b981', '#3b82f6', '#f59e0b', '#ec4899']

function Row({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) {
  return <button onClick={onClick} className="flex w-full items-center gap-2 rounded px-1 py-1.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/60">{children}</button>
}

export default function Dashboard() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { settings } = useSettings()
  const { rows: leads } = useRows('leads')
  const { rows: acts } = useRows('activities')
  const { rows: tasks } = useRows('tasks')
  const { rows: demos } = useRows('demos')
  const { rows: events } = useRows('events')
  const { rows: quotes } = useRows('quotes')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const { rows: projects } = useRows('projects')
  const { rows: domains } = useRows('domains')
  const { rows: services } = useRows('client_services')
  const { rows: clients } = useRows('clients')
  const { nameOf } = useLookup()
  const fin = useFinanceSummary()
  const [remind, setRemind] = useState<{ clientId: string; invoiceId: string; template: string } | null>(null)
  const t0 = today(), wk = addDaysStr(t0, 7)
  const $ = (c: number) => formatMoney(c, settings.currency, { whole: true })
  const $d = (dollars: number) => $(Math.round(dollars * 100)) // charts hold dollars
  const mfaOn = useMfaOn()
  const todo = setupItems(settings, mfaOn).filter((x) => !x.ok)

  const k = useMemo(() => {
    const live = leads.filter((l) => !l.archived_at)
    const active = live.filter((l) => !['New Lead', WON_STAGE, LOST_STAGE].includes(l.stage) && !l.client_id && !l.do_not_contact)
    const callsToday = acts.filter((a) => a.kind === 'call' && dayOf(a.occurred_at) === t0).length
    const emailsToday = acts.filter((a) => a.kind === 'email_sent' && dayOf(a.occurred_at) === t0).length
    const open = tasks.filter((t) => t.status === 'open')
    return {
      total: live.length, active: active.length, newLeads: live.filter((l) => dayOf(l.created_at) >= addDaysStr(t0, -7)).length,
      clients: clients.filter((c) => c.status === 'active' || c.status === 'onboarding').length, callsToday, emailsToday,
      due: open.filter((t) => t.due_date === t0).length, overdue: open.filter((t) => t.due_date && t.due_date < t0).length,
      activeDemos: demos.filter((d) => d.status === 'sent').length, expiring: demos.filter((d) => d.status === 'sent' && d.expires_on && d.expires_on <= addDaysStr(t0, 3)).length,
    }
  }, [leads, acts, tasks, demos, clients, t0])

  // Due follow-ups first, then new leads with nothing booked; skip anyone already called today.
  const toCall = useMemo(() => {
    const calls = callsByLead(acts)
    const calledToday = new Set(acts.filter((a) => a.kind === 'call' && a.lead_id && dayOf(a.occurred_at) === t0).map((a) => a.lead_id))
    return leads.filter((l) => !l.archived_at && !l.do_not_contact && !l.client_id && l.phone && !calledToday.has(l.id)
      && (l.next_follow_up ? l.next_follow_up <= t0 : l.stage === 'New Lead'))
      .map((l) => ({ l, s: scoreLead(l, settings.scoring, calls.get(l.id)).total, due: !!l.next_follow_up })).sort((a, b) => Number(b.due) - Number(a.due) || b.s - a.s).slice(0, 8)
  }, [leads, acts, settings.scoring, t0])
  const since = useMemo(() => stageSinceMap(leads, acts), [leads, acts])
  const stuck = leads.filter((l) => !l.archived_at && !l.do_not_contact && !l.client_id && l.stage !== WON_STAGE && l.stage !== LOST_STAGE && isStuck(l, since.get(l.id) ?? t0, t0)).length
  const dueTasks = tasks.filter((t) => t.status === 'open' && t.due_date && t.due_date <= t0).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1)).slice(0, 10)
  const consults = events.filter((e) => ['Client consultation', 'Client meeting', 'Demo presentation'].includes(e.type) && dayOf(e.starts_at) >= t0 && dayOf(e.starts_at) <= wk).sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1))
  const monday = addDaysStr(t0, -((parseDay(t0).getDay() + 6) % 7))
  const consultWeek = events.filter((e) => e.type === 'Client consultation' && dayOf(e.starts_at) >= monday && dayOf(e.starts_at) <= addDaysStr(monday, 6)).length
  const expDemos = demos.filter((d) => d.status === 'sent' && d.expires_on && d.expires_on <= wk).sort((a, b) => (a.expires_on! < b.expires_on! ? -1 : 1))
  const openQuotes = quotes.filter((q) => q.status === 'sent')
  const deadlines = projects.filter((p) => p.deadline && p.deadline <= addDaysStr(t0, 14) && !['Published', 'Maintenance'].includes(p.stage))
  const pay = useMemo(() => paymentBoard(invoices, payments, quotes, services, t0), [invoices, payments, quotes, services, t0])
  const payEmpty = !pay.overdue.length && !pay.dueSoon.length && !pay.drafts.length && !pay.toInvoice.length && !pay.billing.length
  const renewals = domains.filter((d) => d.renewal_date && d.renewal_date <= addDaysStr(t0, settings.automation.domain_renewal_notice_days))
  const maint = tasks.filter((t) => t.status === 'open' && ['SEO maintenance', 'AEO maintenance', 'Website revision', 'Hosting renewal'].includes(t.type) && t.due_date && t.due_date <= wk)

  const funnel = settings.stages.map((s) => ({ stage: s.replace('Consultation Scheduled', 'Consult.').replace('Demo In Development', 'Demo dev'), n: leads.filter((l) => !l.archived_at && l.stage === s).length }))
  const acquisition = Array.from({ length: 8 }, (_, i) => { const end = addDaysStr(t0, -7 * i), start = addDaysStr(end, -6); return { w: fmtDay(start, 'MMM d'), n: leads.filter((l) => dayOf(l.created_at) >= start && dayOf(l.created_at) <= end).length } }).reverse()
  const pkgDist = settings.packages.map((p) => ({ name: p.name, value: services.filter((s) => s.status === 'active' && s.package_key === p.key).length })).filter((x) => x.value > 0)
  const won = leads.filter((l) => l.stage === WON_STAGE).length, lost = leads.filter((l) => l.stage === LOST_STAGE).length

  const empty = leads.length === 0 && clients.length === 0
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-xl font-semibold tracking-tight">{(() => { const h = Number(isoToLocal(nowIso()).slice(11, 13)); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}${settings.owner_name.trim() ? `, ${settings.owner_name.trim().split(' ')[0]}` : ''}` })()}</h1><p className="text-sm text-zinc-500">{fmtDay(t0, 'EEEE, MMMM d')}</p></div>
        <div className="flex gap-2"><Button variant="outline" onClick={() => nav('/outreach')}>Start calling</Button><Button onClick={() => nav('/leads')}>Leads</Button></div>
      </div>
      {empty && (
        <Empty title="Welcome to your CRM" action={<div className="flex gap-2"><Button onClick={() => nav('/leads')}>Import or add leads</Button><Button variant="outline" onClick={() => nav('/settings')}>Business settings</Button>{MODE === 'local' && <Button variant="ghost" onClick={async () => { resetDemoData(); await qc.invalidateQueries() }}>Load demo data</Button>}</div>}>
          Everything on this dashboard is calculated from your real records. Start by importing your prospect spreadsheet.
        </Empty>
      )}
      {!empty && todo.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-2.5 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <b>Finish setup:</b>{todo.map((x) => <button key={x.label} className="rounded-full bg-white px-2.5 py-0.5 text-xs hover:underline dark:bg-zinc-900" onClick={() => nav(`/settings?tab=${x.tab}`)}>{x.label.split(' (')[0]}</button>)}
        </div>
      )}
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Today</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
        <Stat label="Calls today" value={`${k.callsToday}/${settings.targets.daily_calls}`} tone={k.callsToday >= settings.targets.daily_calls ? 'green' : undefined} />
        <Stat label="Emails today" value={`${k.emailsToday}/${settings.targets.daily_emails}`} tone={settings.targets.daily_emails && k.emailsToday >= settings.targets.daily_emails ? 'green' : undefined} />
        <Stat label="Follow-ups due" value={k.due} sub={k.overdue ? `${k.overdue} overdue` : 'none overdue'} tone={k.overdue ? 'red' : undefined} />
        <Stat label="Active demos" value={k.activeDemos} sub={k.expiring ? `${k.expiring} expiring ≤3 days` : ''} />
        <button className="text-left" onClick={() => nav('/pipeline')}><Stat label="Stuck leads" value={stuck} sub={stuck ? '14+ days, no next step →' : 'none'} tone={stuck ? 'red' : undefined} /></button>
      </div>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Sales</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
        <Stat label="Total leads" value={k.total} sub={`${k.newLeads} new this week`} />
        <Stat label="Active prospects" value={k.active} />
        <Stat label="Consultations this week" value={`${consultWeek}/${settings.targets.weekly_consultations}`} tone={settings.targets.weekly_consultations && consultWeek >= settings.targets.weekly_consultations ? 'green' : undefined} sub="Mon–Sun, booked on the calendar" />
        <Stat label="Pipeline (estimate)" value={$(fin.pipeline)} sub="not revenue" />
        <Stat label="Win / loss" value={`${won} / ${lost}`} sub={won + lost ? `${Math.round((won / (won + lost)) * 100)}% closed won` : ''} />
      </div>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Money</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Active clients" value={k.clients} />
        <Stat label="MRR" value={$(fin.mrr)} />
        <Stat label="Collected this month" value={$(fin.collectedMonth)} />
        <Stat label="Outstanding invoices" value={$(fin.outstanding)} tone={fin.overdue ? 'red' : undefined} sub={fin.overdue ? `${$(fin.overdue)} overdue` : ''} />
        <Stat label="Expenses this month" value={$(fin.expensesMonth)} />
        <Stat label="Collected − expenses" value={$(fin.collectedMonth - fin.expensesMonth)} sub="this month" />
      </div>

      <Card title="Getting paid" actions={<Button size="sm" variant="ghost" onClick={() => nav('/finances?tab=invoices')}>Invoices →</Button>}>
        {payEmpty ? <p className="text-sm text-zinc-500">All caught up — nothing owed, due or waiting to be billed.</p> : (
          <div className="grid gap-4 text-sm md:grid-cols-2 xl:grid-cols-3">
            {pay.overdue.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-red-500">Overdue — {$(pay.overdue.reduce((a, x) => a + x.balance, 0))}</div>{pay.overdue.map(({ inv, balance: b, daysLate }) => (
              <div key={inv.id} className="flex items-center gap-1">
                <div className="min-w-0 flex-1"><Row onClick={() => nav(`/finances?tab=invoices&id=${inv.id}`)}><span className="flex-1 truncate">{inv.number} — {inv.recipient?.business_name}</span><span className="text-xs">{formatMoney(b)}</span><Badge color="red">{daysLate}d late</Badge></Row></div>
                <Button size="sm" variant="outline" onClick={() => setRemind({ clientId: inv.client_id ?? '', invoiceId: inv.id, template: reminderTemplateFor(daysLate) })}>Remind</Button>
              </div>))}</div>}
            {pay.dueSoon.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Due in the next 7 days</div>{pay.dueSoon.map(({ inv, balance: b }) => <Row key={inv.id} onClick={() => nav(`/finances?tab=invoices&id=${inv.id}`)}><span className="flex-1 truncate">{inv.number} — {inv.recipient?.business_name}</span><span className="text-xs">{formatMoney(b)}</span><Badge color={inv.due_date === t0 ? 'amber' : 'gray'}>{inv.due_date === t0 ? 'today' : fmtDay(inv.due_date, 'MMM d')}</Badge></Row>)}</div>}
            {pay.drafts.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-amber-600">Drafts to review & send</div>{pay.drafts.map(({ inv, total }) => <Row key={inv.id} onClick={() => nav(`/finances?tab=invoices&id=${inv.id}`)}><span className="flex-1 truncate">{inv.number} — {inv.recipient?.business_name}</span><span className="text-xs">{formatMoney(total)}</span></Row>)}</div>}
            {pay.toInvoice.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-amber-600">Accepted — not invoiced yet</div>{pay.toInvoice.map(({ quote, total }) => <Row key={quote.id} onClick={() => nav(`/finances?tab=quotes&id=${quote.id}`)}><span className="flex-1 truncate">{quote.number} — {quote.recipient?.business_name}</span><span className="text-xs">{formatMoney(total)}</span></Row>)}</div>}
            {pay.billing.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Monthly plans to bill</div>{pay.billing.map(({ service, date, amount }) => <Row key={service.id} onClick={() => nav(`/clients?id=${service.client_id}&tab=services`)}><span className="flex-1 truncate">{nameOf(null, service.client_id)} — {service.name}</span><span className="text-xs">{formatMoney(amount)}</span><Badge color={date <= t0 ? 'amber' : 'gray'}>{date <= t0 ? 'due' : fmtDay(date, 'MMM d')}</Badge></Row>)}</div>}
          </div>
        )}
        <p className="mt-3 text-[11px] text-zinc-500">The CRM creates a task on the due date and again 3, 10 and 30 days late, and closes it automatically once the payment is recorded.</p>
      </Card>
      <EmailModal open={!!remind} onClose={() => setRemind(null)} clientId={remind?.clientId} invoiceId={remind?.invoiceId} template={remind?.template} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Businesses to call" actions={<Button size="sm" variant="ghost" onClick={() => nav('/outreach')}>Queue →</Button>}>
          {toCall.length === 0 ? <p className="text-sm text-zinc-500">No calls queued.</p> : toCall.map(({ l, s }) => <Row key={l.id} onClick={() => nav(`/leads?id=${l.id}`)}><span className="flex-1 truncate">{l.business_name}</span>{l.next_follow_up && <Badge color={l.next_follow_up < t0 ? 'red' : 'amber'}>{l.next_follow_up < t0 ? 'overdue' : 'due today'}</Badge>}<Badge>{s}</Badge></Row>)}
        </Card>
        <Card title="Follow-ups & tasks due" actions={<Button size="sm" variant="ghost" onClick={() => nav('/outreach?tab=tasks')}>All →</Button>}>
          {dueTasks.length === 0 ? <p className="text-sm text-zinc-500">Nothing due today.</p> : dueTasks.map((t) => <Row key={t.id} onClick={() => nav(t.client_id ? `/clients?id=${t.client_id}` : t.lead_id ? `/leads?id=${t.lead_id}` : '/outreach?tab=tasks')}><span className="flex-1 truncate">{t.title}</span><Badge color={t.due_date! < t0 ? 'red' : 'blue'}>{t.due_date! < t0 ? 'overdue' : 'today'}</Badge></Row>)}
        </Card>
        <Card title="This week">
          <div className="space-y-3 text-sm">
            {consults.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Consultations & meetings</div>{consults.map((e) => <Row key={e.id} onClick={() => nav(`/calendar?event=${e.id}`)}><span className="flex-1 truncate">{e.title}</span><span className="text-xs text-zinc-500">{fmtDay(dayOf(e.starts_at), 'EEE')} {fmtTime(e.starts_at)}</span></Row>)}</div>}
            {expDemos.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Expiring demos</div>{expDemos.map((d) => <Row key={d.id} onClick={() => nav(`/leads?id=${d.lead_id}&tab=demo`)}><span className="flex-1 truncate">{nameOf(d.lead_id)}</span><Badge color="amber">{fmtDay(d.expires_on, 'MMM d')}</Badge></Row>)}</div>}
            {openQuotes.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Outstanding quotes</div>{openQuotes.map((q) => <Row key={q.id} onClick={() => nav(`/finances?tab=quotes&id=${q.id}`)}><span className="flex-1 truncate">{q.number} — {q.recipient?.business_name}</span></Row>)}</div>}
            {deadlines.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Project deadlines</div>{deadlines.map((p) => <Row key={p.id} onClick={() => nav(`/clients?id=${p.client_id}&tab=project`)}><span className="flex-1 truncate">{p.title}</span><Badge color={p.deadline! < t0 ? 'red' : 'gray'}>{fmtDay(p.deadline, 'MMM d')}</Badge></Row>)}</div>}
            {maint.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Maintenance</div>{maint.slice(0, 6).map((t) => <Row key={t.id} onClick={() => nav(t.client_id ? `/clients?id=${t.client_id}` : '/outreach?tab=tasks')}><span className="flex-1 truncate">{t.title}</span></Row>)}</div>}
            {renewals.length > 0 && <div><div className="mb-1 text-[11px] font-semibold uppercase text-zinc-400">Domain renewals</div>{renewals.map((d) => <Row key={d.id} onClick={() => nav(`/clients?id=${d.client_id}&tab=services`)}><span className="flex-1 truncate">{d.domain}</span><Badge color="amber">{fmtDay(d.renewal_date, 'MMM d')}</Badge></Row>)}</div>}
            {!consults.length && !expDemos.length && !openQuotes.length && !deadlines.length && !maint.length && !renewals.length && <p className="text-zinc-500">Nothing scheduled.</p>}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Monthly revenue (cash collected) vs expenses">
          <div className="h-56"><ResponsiveContainer><BarChart data={fin.months.slice(-6)}><CartesianGrid strokeDasharray="3 3" stroke="#a1a1aa" strokeOpacity={0.3} /><XAxis dataKey="m" fontSize={11} /><YAxis fontSize={11} width={60} tickFormatter={(v) => $d(Number(v))} /><Tooltip formatter={(v) => $d(Number(v))} /><Legend /><Bar dataKey="oneTime" stackId="a" name="One-time" fill="#6366f1" /><Bar dataKey="recurring" stackId="a" name="Recurring" fill="#10b981" /><Bar dataKey="expenses" name="Expenses" fill="#f59e0b" /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="Pipeline by stage">
          <div style={{ height: Math.max(224, funnel.length * 26) }}><ResponsiveContainer><BarChart data={funnel} layout="vertical" margin={{ left: 30 }}><XAxis type="number" fontSize={11} allowDecimals={false} /><YAxis type="category" dataKey="stage" fontSize={10} width={110} interval={0} /><Tooltip /><Bar dataKey="n" name="Leads" fill="#3b82f6" /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="Lead acquisition (per week)">
          <div className="h-48"><ResponsiveContainer><BarChart data={acquisition}><XAxis dataKey="w" fontSize={10} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip /><Bar dataKey="n" name="New leads" fill="#8b5cf6" /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="Monthly service packages">
          {pkgDist.length === 0 ? <p className="text-sm text-zinc-500">No active recurring services yet.</p> : (
            <div className="h-48"><ResponsiveContainer><PieChart><Pie data={pkgDist} dataKey="value" nameKey="name" innerRadius={40} outerRadius={70}>{pkgDist.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div>
          )}
        </Card>
      </div>
    </div>
  )
}
