import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { LayoutDashboard, Users, KanbanSquare, Briefcase, PhoneCall, CalendarDays, Wallet, Sparkles, Settings as Cog, Search, Plus, Bell, Moon, Sun, LogOut, PanelLeftClose, PanelLeft, Menu } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { useRows, useSettings, useMut, useLookup } from '@/lib/hooks'
import { cn, Button, Badge } from './ui'
import { LeadForm, TaskForm, EventForm, ExpenseForm, CallLogForm, ClientForm } from './forms'
import { reconcile } from '@/lib/automation'
import { prepareRecurringDrafts } from '@/lib/workflows'
import { setTimeZone, today, fmtDay, addDaysStr, nowIso, setDateFormat } from '@/lib/dates'
import { confirmLeave } from '@/lib/leave'
import { THEME_EVENT } from '@/lib/settings'
import { MODE, db } from '@/lib/db'
import { setMoneyFormat } from '@/lib/money'
import { resetDemoData } from '@/lib/demo'
import { useQueryClient } from '@tanstack/react-query'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/leads', label: 'Leads', icon: Users },
  { to: '/pipeline', label: 'Sales Pipeline', icon: KanbanSquare },
  { to: '/clients', label: 'Clients', icon: Briefcase },
  { to: '/outreach', label: 'Outreach', icon: PhoneCall },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/finances', label: 'Finances', icon: Wallet },
  { to: '/ai', label: 'Consultations', icon: Sparkles },
  { to: '/settings', label: 'Settings', icon: Cog },
]

function useTheme(pref: 'light' | 'dark' | 'system') {
  const [local, setLocal] = useState<'light' | 'dark' | null>(() => (localStorage.getItem('wcrm:theme') as any) ?? null)
  // Choosing a theme in Settings clears the quick toggle's override so the choice applies straight away.
  useEffect(() => { const h = () => setLocal(null); addEventListener(THEME_EVENT, h); return () => removeEventListener(THEME_EVENT, h) }, [])
  const effective = local ?? (pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref)
  useEffect(() => { document.documentElement.classList.toggle('dark', effective === 'dark') }, [effective])
  return { theme: effective, toggle: () => { const n = effective === 'dark' ? 'light' : 'dark'; localStorage.setItem('wcrm:theme', n); setLocal(n) } }
}

let reconciling = false
function AutomationRunner() {
  const { settings, loading: sl } = useSettings()
  const d = {
    leads: useRows('leads'), clients: useRows('clients'), tasks: useRows('tasks'), demos: useRows('demos'), domains: useRows('domains'),
    invoices: useRows('invoices'), payments: useRows('payments'), services: useRows('client_services'), quotes: useRows('quotes'), projects: useRows('projects'), expenses: useRows('expenses'),
  }
  const m = useMut()
  const loading = sl || Object.values(d).some((x) => x.loading)
  // Re-run when rows are added/removed or edited (status changes keep the count the same).
  const sig = Object.values(d).map((x) => x.rows.length + '/' + x.rows.reduce((mx, r: any) => (r.updated_at > mx ? r.updated_at : mx), '')).join(',') + JSON.stringify(settings.automation)
  const last = useRef('')
  useEffect(() => {
    if (loading || reconciling || last.current === sig + today()) return
    last.current = sig + today()
    reconciling = true
    ;(async () => {
      const out = reconcile({ settings, leads: d.leads.rows, clients: d.clients.rows, tasks: d.tasks.rows, demos: d.demos.rows, domains: d.domains.rows, invoices: d.invoices.rows, payments: d.payments.rows, services: d.services.rows, quotes: d.quotes.rows, projects: d.projects.rows, expenses: d.expenses.rows })
      for (const t of out.create) await db.insert('tasks', t).catch(() => {}) // unique dedupe_key makes this idempotent
      for (const id of out.cancel) await db.update('tasks', id, { status: 'cancelled' }).catch(() => {})
      for (const id of out.complete) await db.update('tasks', id, { status: 'done', completed_at: nowIso() }).catch(() => {})
      for (const id of out.expireDemos) await db.update('demos', id, { status: 'expired' }).catch(() => {})
      for (const id of out.expireQuotes) await db.update('quotes', id, { status: 'expired' }).catch(() => {})
      // Prepare monthly-plan invoices as drafts a few days before each period (never sent automatically).
      const drafted = settings.automation.auto_recurring_drafts
        ? await prepareRecurringDrafts(settings, d.services.rows, d.clients.rows, d.invoices.rows, settings.automation.service_task_days_before).catch(() => 0)
        : 0
      if (drafted) { await m.invalidate('invoices', 'client_services'); m.toast(`${drafted} monthly invoice draft${drafted > 1 ? 's' : ''} prepared — review and send from Finances`) }
      if (out.create.length || out.cancel.length || out.complete.length || out.expireDemos.length || out.expireQuotes.length) await m.invalidate('tasks', 'demos', 'quotes')
    })().finally(() => { reconciling = false })
  }, [loading, sig])
  return null
}

function GlobalSearch() {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const { leads, clients } = useLookup()
  const { rows: quotes } = useRows('quotes')
  const { rows: invoices } = useRows('invoices')
  const nav = useNavigate()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus() } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  const results = useMemo((): { k: string; label: string; sub?: string; to: string }[] => {
    const s = q.trim().toLowerCase()
    if (s.length < 2) return []
    const hit = (...v: (string | null | undefined)[]) => v.some((x) => x?.toLowerCase().includes(s))
    return [
      ...clients.filter((c) => hit(c.business_name, c.contact_name, c.email, c.phone, c.website)).slice(0, 5).map((c) => ({ k: 'Client', label: c.business_name, to: `/clients?id=${c.id}` })),
      ...leads.filter((l) => hit(l.business_name, l.contact_name, l.email, l.phone, l.website, l.industry, l.location)).slice(0, 8).map((l) => ({ k: 'Lead', label: l.business_name, sub: l.location ?? '', to: `/leads?id=${l.id}` })),
      ...quotes.filter((x) => hit(x.number, x.title, x.recipient?.business_name)).slice(0, 4).map((x) => ({ k: 'Quote', label: `${x.number} — ${x.recipient?.business_name ?? ''}`, to: `/finances?tab=quotes&id=${x.id}` })),
      ...invoices.filter((x) => hit(x.number, x.recipient?.business_name)).slice(0, 4).map((x) => ({ k: 'Invoice', label: `${x.number} — ${x.recipient?.business_name ?? ''}`, to: `/finances?tab=invoices&id=${x.id}` })),
    ]
  }, [q, leads, clients, quotes, invoices])
  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
      <input ref={ref} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search leads, clients, quotes…  Ctrl K" className="h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-sm focus:border-blue-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900" />
      {open && results.length > 0 && (
        <div className="absolute left-0 right-0 top-10 z-50 max-h-96 overflow-y-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          {results.map((r, i) => (
            <button key={i} onMouseDown={() => { nav(r.to); setQ(''); setOpen(false) }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <Badge>{r.k}</Badge><span className="truncate">{r.label}</span>{r.sub && <span className="ml-auto text-xs text-zinc-400">{r.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Notifications() {
  const [open, setOpen] = useState(false)
  const { rows: tasks } = useRows('tasks')
  const { rows: demos } = useRows('demos')
  const { nameOf } = useLookup()
  const nav = useNavigate()
  const t = today()
  const due = tasks.filter((x) => x.status === 'open' && x.due_date && x.due_date <= t).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1))
  const expiring = demos.filter((d) => d.status === 'sent' && d.expires_on && d.expires_on >= t && d.expires_on <= addDaysStr(t, 3))
  const count = due.length + expiring.length
  return (
    <div className="relative">
      <Button variant="ghost" size="icon" aria-label="Notifications" onClick={() => setOpen(!open)}>
        <Bell className="h-4 w-4" />
        {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{count > 99 ? '99+' : count}</span>}
      </Button>
      {open && (
        <div className="absolute right-0 top-10 z-50 w-80 rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900" onMouseLeave={() => setOpen(false)}>
          <div className="border-b border-zinc-100 px-3 py-2 text-xs text-zinc-500 dark:border-zinc-800">In-app reminders (calculated when the app is open — not push notifications)</div>
          <div className="max-h-96 overflow-y-auto py-1">
            {count === 0 && <p className="px-3 py-4 text-center text-sm text-zinc-500">You're all caught up.</p>}
            {expiring.map((d) => <button key={d.id} onClick={() => { nav(`/leads?id=${d.lead_id}&tab=demo`); setOpen(false) }} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"><Badge color="amber">Demo</Badge> {nameOf(d.lead_id)} expires {fmtDay(d.expires_on, 'MMM d')}</button>)}
            {due.slice(0, 30).map((x) => <button key={x.id} onClick={() => { nav('/outreach?tab=tasks'); setOpen(false) }} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"><Badge color={x.due_date! < t ? 'red' : 'blue'}>{x.due_date! < t ? 'Overdue' : 'Today'}</Badge> {x.title}</button>)}
          </div>
        </div>
      )}
    </div>
  )
}

type QA = 'lead' | 'client' | 'call' | 'task' | 'event' | 'expense' | null
function QuickAdd() {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<QA>(null)
  const nav = useNavigate()
  const items: [string, () => void][] = [
    ['New lead', () => setForm('lead')], ['New client', () => setForm('client')], ['Call record', () => setForm('call')],
    ['Follow-up task', () => setForm('task')], ['Consultation', () => nav('/ai?tab=consult&new=1')], ['Quote', () => nav('/finances?tab=quotes&new=1')],
    ['Invoice', () => nav('/finances?tab=invoices&new=1')], ['Expense', () => setForm('expense')], ['Calendar event', () => setForm('event')],
  ]
  return (
    <div className="relative">
      <Button size="sm" onClick={() => setOpen(!open)} className="h-8"><Plus className="h-4 w-4" /><span className="hidden sm:inline">Quick add</span></Button>
      {open && (
        <div className="absolute right-0 top-10 z-50 w-48 rounded-lg border border-zinc-200 bg-white py-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900" onMouseLeave={() => setOpen(false)}>
          {items.map(([l, f]) => <button key={l} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800" onClick={() => { setOpen(false); f() }}>{l}</button>)}
        </div>
      )}
      {form === 'lead' && <LeadForm open onClose={() => setForm(null)} />}
      {form === 'client' && <ClientForm open onClose={() => setForm(null)} />}
      {form === 'call' && <CallLogForm open onClose={() => setForm(null)} />}
      {form === 'task' && <TaskForm open onClose={() => setForm(null)} />}
      {form === 'event' && <EventForm open onClose={() => setForm(null)} />}
      {form === 'expense' && <ExpenseForm open onClose={() => setForm(null)} />}
    </div>
  )
}

/** Always visible in Demo Mode, so nobody mistakes the sample data for real records. */
function DemoBanner() {
  const qc = useQueryClient()
  const m = useMut()
  const reset = async () => {
    if (!confirm('Reset the demo? Your changes in this browser are replaced with fresh sample data.')) return
    resetDemoData(); await qc.invalidateQueries(); m.toast('Demo data reset')
  }
  return (
    <div role="status" className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span><b>Demo Mode</b> — Sample data is fictional. Changes are stored locally in your browser.</span>
      <button onClick={reset} className="rounded font-medium underline underline-offset-2 hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">Reset demo data</button>
    </div>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  // Set before the pages render, so every date on screen uses the owner's time zone and format.
  setTimeZone(settings.timezone); setDateFormat(settings.date_format); setMoneyFormat(settings.currency, settings.locale)
  const { theme, toggle } = useTheme(settings.theme)
  const { signOut, session } = useAuth()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('wcrm:collapsed') === '1')
  const [mobileNav, setMobileNav] = useState(false)
  useEffect(() => { localStorage.setItem('wcrm:collapsed', collapsed ? '1' : '0') }, [collapsed])

  const nav = (
    <nav className="flex flex-col gap-0.5 p-2">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === '/'} onClick={(e) => { if (!confirmLeave()) { e.preventDefault(); return } setMobileNav(false) }} title={collapsed ? label : undefined}
          className={({ isActive }) => cn('flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors', isActive ? 'bg-zinc-200/70 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-white' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100')}>
          <Icon className="h-4 w-4 shrink-0" />{!collapsed && <span>{label}</span>}
        </NavLink>
      ))}
    </nav>
  )

  return (
    <div className="flex h-full">
      <AutomationRunner />
      <aside className={cn('no-print hidden shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 md:flex', collapsed ? 'w-14' : 'w-56')}>
        <div className="flex h-12 items-center gap-2 px-3">
          <img src="/favicon.svg" className="h-6 w-6" alt="" />
          {!collapsed && <span className="truncate text-sm font-semibold">{settings.business_name || 'CRM Template'}</span>}
        </div>
        {nav}
        <div className="mt-auto p-2">
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeft className="h-4 w-4" /> : <><PanelLeftClose className="h-4 w-4" />Collapse</>}</Button>
        </div>
      </aside>
      {mobileNav && <div className="fixed inset-0 z-40 bg-black/30 md:hidden" onClick={() => setMobileNav(false)}><div className="h-full w-60 bg-zinc-50 dark:bg-zinc-950" onClick={(e) => e.stopPropagation()}><div className="px-4 py-3 text-sm font-semibold">CRM Template</div>{nav}</div></div>}
      <div className="flex min-w-0 flex-1 flex-col">
        {MODE === 'local' && <DemoBanner />}
        <header className="no-print flex h-12 shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-3 dark:border-zinc-800 dark:bg-zinc-950">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileNav(true)} aria-label="Menu"><Menu className="h-4 w-4" /></Button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1">
            <QuickAdd />
            <Notifications />
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Toggle theme">{theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>
            {session && <Button variant="ghost" size="icon" onClick={signOut} aria-label="Sign out" title={`Sign out ${session.user.email ?? ''}`}><LogOut className="h-4 w-4" /></Button>}
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6">{children}</main>
      </div>
    </div>
  )
}
