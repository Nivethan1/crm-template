import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts'
import { Badge, Button, Card, Empty, Input, PageHeader, Select, Stat, Table, Tabs, th, td } from '@/components/ui'
import { ExpenseForm } from '@/components/forms'
import { QuoteEditor, InvoiceEditor } from '@/components/DocEditors'
import { useMut, useRows, useSettings, useLookup } from '@/lib/hooks'
import { computeTotals, formatMoney } from '@/lib/money'
import { computeMRR, invoiceStatus, balance, invoiceTotal, duePeriods, FREQ_MONTHS, taxThresholdTracker } from '@/lib/finance'
import { fmtDay, today, addDaysStr, daysBetween } from '@/lib/dates'
import { recurringInvoice, paymentInstructions } from '@/lib/workflows'
import { exportWorkbook, exportRows } from '@/lib/spreadsheet'
import { signedFileUrl } from '@/lib/db'
import { EXPENSE_CATEGORIES } from '@/lib/catalog'
import type { Expense } from '@/lib/types'
import { WON_STAGE, LOST_STAGE } from '@/lib/settings'

export default function Finances() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'overview'
  return (
    <div>
      <PageHeader title="Finances" sub="Lightweight business tracker — not an accounting or tax system." />
      <Tabs className="mb-4" value={tab} onChange={(t) => setParams({ tab: t })} tabs={['overview', 'quotes', 'invoices', 'payments', 'expenses', 'recurring'].map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1) }))} />
      {tab === 'overview' && <Overview />}
      {tab === 'quotes' && <Quotes />}
      {tab === 'invoices' && <Invoices />}
      {tab === 'payments' && <Payments />}
      {tab === 'expenses' && <Expenses />}
      {tab === 'recurring' && <Recurring />}
    </div>
  )
}

export function useFinanceSummary() {
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const { rows: expenses } = useRows('expenses')
  const { rows: services } = useRows('client_services')
  const { rows: quotes } = useRows('quotes')
  const { rows: leads } = useRows('leads')
  return useMemo(() => {
    const t0 = today(), month = t0.slice(0, 7), year = t0.slice(0, 4)
    const invById = new Map(invoices.map((i) => [i.id, i]))
    const isRecurring = (invId: string) => { const i = invById.get(invId); return !!i && (!!i.client_service_id || i.items.every((x) => x.kind === 'recurring')) }
    const collected = (pfx: string) => payments.filter((p) => p.paid_on.startsWith(pfx)).reduce((a, p) => a + p.amount_cents, 0)
    const collectedRec = (pfx: string) => payments.filter((p) => p.paid_on.startsWith(pfx) && isRecurring(p.invoice_id)).reduce((a, p) => a + p.amount_cents, 0)
    const open = invoices.filter((i) => ['sent', 'partially_paid', 'overdue'].includes(invoiceStatus(i, payments)))
    const outstanding = open.reduce((a, i) => a + balance(i, payments), 0)
    const overdue = open.filter((i) => invoiceStatus(i, payments) === 'overdue').reduce((a, i) => a + balance(i, payments), 0)
    const upcoming = open.filter((i) => i.due_date && i.due_date >= t0 && i.due_date <= addDaysStr(t0, 30)).reduce((a, i) => a + balance(i, payments), 0)
    const mrr = computeMRR(services)
    const acceptedNotInvoiced = quotes.filter((q) => q.status === 'accepted' && !invoices.some((i) => i.quote_id === q.id && i.status !== 'void')).reduce((a, q) => { const t = computeTotals(q.items, q.discount_cents, q.tax_rate_bp); return a + t.totalDueNow }, 0)
    const pipeline = leads.filter((l) => !l.archived_at && !l.do_not_contact && !l.client_id && l.stage !== WON_STAGE && l.stage !== LOST_STAGE).reduce((a, l) => a + (l.estimated_value_cents ?? 0), 0)
    const exp = (pfx: string) => expenses.filter((e) => e.date.startsWith(pfx)).reduce((a, e) => a + e.amount_cents, 0)
    const months: { m: string; revenue: number; oneTime: number; recurring: number; expenses: number }[] = []
    const d = new Date(t0 + 'T12:00:00'); d.setDate(1)
    for (let i = 11; i >= 0; i--) {
      const x = new Date(d); x.setMonth(d.getMonth() - i)
      const k = x.toISOString().slice(0, 7)
      const rev = collected(k), rec = collectedRec(k)
      months.push({ m: k, revenue: rev / 100, oneTime: (rev - rec) / 100, recurring: rec / 100, expenses: exp(k) / 100 })
    }
    return {
      collectedMonth: collected(month), collectedYear: collected(year), recurringMonth: collectedRec(month), oneTimeMonth: collected(month) - collectedRec(month),
      outstanding, overdue, upcoming, mrr, arr: mrr * 12, acceptedNotInvoiced, pipeline, expensesMonth: exp(month), expensesYear: exp(year), months,
    }
  }, [invoices, payments, expenses, services, quotes, leads])
}

function Overview() {
  const s = useFinanceSummary()
  const { settings } = useSettings()
  const { rows: expenses } = useRows('expenses')
  const { rows: projects } = useRows('projects')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const all = { leads: useRows('leads').rows, clients: useRows('clients').rows, quotes: useRows('quotes').rows, services: useRows('client_services').rows }
  const { client } = useLookup()
  const $ = (c: number) => formatMoney(c, settings.currency)
  const year = today().slice(0, 4)
  const years = [...new Set([year, ...invoices.map((i) => i.issue_date.slice(0, 4)), ...payments.map((p) => p.paid_on.slice(0, 4)), ...expenses.map((e) => e.date.slice(0, 4))])].sort().reverse()
  const [taxYear, setTaxYear] = useState(year)
  const taxT = useMemo(() => taxThresholdTracker(invoices, undefined, settings.tax.registration_threshold_cents), [invoices, settings.tax.registration_threshold_cents])
  const exportYear = () => {
    const y = taxYear
    const inv = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void' && i.issue_date.startsWith(y))
    const tot = inv.map((i) => computeTotals(i.items, i.discount_cents, i.tax_rate_bp, true))
    const pays = payments.filter((p) => p.paid_on.startsWith(y))
    const exps = expenses.filter((e) => e.date.startsWith(y))
    const billed = tot.reduce((a, t) => a + t.totalDueNow - t.tax, 0), taxCharged = tot.reduce((a, t) => a + t.tax, 0)
    const received = pays.reduce((a, p) => a + p.amount_cents, 0), spent = exps.reduce((a, e) => a + e.amount_cents, 0)
    exportWorkbook({
      Summary: [
        { Item: `Invoiced in ${y} (before tax)`, Amount: billed / 100 },
        { Item: 'Sales tax charged', Amount: taxCharged / 100 },
        { Item: `Payments received in ${y}`, Amount: received / 100 },
        { Item: `Expenses in ${y}`, Amount: spent / 100 },
        { Item: 'Received less expenses', Amount: (received - spent) / 100 },
        { Item: 'Note', Amount: 'A record-keeping summary, not a tax return. Check with your tax authority or an accountant.' },
      ],
      'Expenses by category': EXPENSE_CATEGORIES.map((c) => ({ Category: c, Amount: exps.filter((e) => e.category === c).reduce((a, e) => a + e.amount_cents, 0) / 100, 'Tax paid': exps.filter((e) => e.category === c).reduce((a, e) => a + (e.tax_cents ?? 0), 0) / 100 })).filter((x) => x.Amount > 0),
      Invoices: inv.map((i, k) => ({ Number: i.number, Client: i.recipient?.business_name, Date: i.issue_date, 'Before tax': (tot[k].totalDueNow - tot[k].tax) / 100, Tax: tot[k].tax / 100, Total: tot[k].totalDueNow / 100, Status: invoiceStatus(i, payments) })),
      Payments: pays.map((p) => ({ Date: p.paid_on, Invoice: invoices.find((i) => i.id === p.invoice_id)?.number, Method: p.method, Amount: p.amount_cents / 100, Reference: p.reference })),
      Expenses: exps.map((e) => ({ Date: e.date, Vendor: e.vendor, Category: e.category, Description: e.description, Amount: e.amount_cents / 100, Tax: (e.tax_cents ?? 0) / 100, Receipt: e.receipt_path ? 'yes' : '' })),
    }, `year-end-${y}`)
  }
  const byCat = EXPENSE_CATEGORIES.map((c) => ({ c, v: expenses.filter((e) => e.category === c && e.date.startsWith(year)).reduce((a, e) => a + e.amount_cents, 0) })).filter((x) => x.v > 0)
  const exportAll = () => exportWorkbook({
    Invoices: invoices.map((i) => ({ Number: i.number, Client: i.recipient?.business_name, Date: i.issue_date, Due: i.due_date, Status: invoiceStatus(i, payments), Total: invoiceTotal(i) / 100, Balance: balance(i, payments) / 100 })),
    Payments: payments.map((p) => ({ Date: p.paid_on, Invoice: invoices.find((i) => i.id === p.invoice_id)?.number, Method: p.method, Amount: p.amount_cents / 100, Reference: p.reference })),
    Expenses: expenses.map((e) => ({ Date: e.date, Vendor: e.vendor, Category: e.category, Description: e.description, Amount: e.amount_cents / 100, Tax: (e.tax_cents ?? 0) / 100, Recurring: e.recurring ? 'yes' : '' })),
    Quotes: all.quotes.map((q) => { const t = computeTotals(q.items, q.discount_cents, q.tax_rate_bp); return { Number: q.number, For: q.recipient?.business_name, Date: q.issue_date, Status: q.status, 'One-time': t.totalDueNow / 100, Monthly: t.recurringMonthly / 100 } }),
    Services: all.services.map((x) => ({ Client: client(x.client_id)?.business_name, Service: x.name, 'Monthly price': x.monthly_price_cents / 100, Billing: x.billing_frequency, Status: x.status, Start: x.start_date, 'Next billing': x.next_billing_date })),
  }, `finances-${today()}`)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2"><Select className="w-24" value={taxYear} onChange={(e) => setTaxYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</Select><Button variant="outline" onClick={exportYear}>Year-end summary (XLSX)</Button><Button variant="outline" onClick={exportAll}>Export everything (XLSX)</Button><Button variant="outline" onClick={() => exportRows(s.months.map((x) => ({ Month: x.m, Collected: x.revenue, 'One-time': x.oneTime, Recurring: x.recurring, Expenses: x.expenses, 'Collected less expenses': x.revenue - x.expenses })), `monthly-summary-${today()}`, 'csv')}>Monthly summary (CSV)</Button></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collected this month" value={$(s.collectedMonth)} sub={`${$(s.oneTimeMonth)} one-time · ${$(s.recurringMonth)} recurring`} />
        <Stat label="Collected this year" value={$(s.collectedYear)} />
        <Stat label="Monthly recurring revenue" value={$(s.mrr)} sub="active agreements, normalized monthly" />
        <Stat label="Annualized run-rate (MRR × 12)" value={$(s.arr)} sub="not guaranteed annual cash" />
        <Stat label="Outstanding receivables" value={$(s.outstanding)} />
        <Stat label="Overdue" value={$(s.overdue)} tone={s.overdue ? 'red' : undefined} />
        <Stat label="Expected next 30 days" value={$(s.upcoming)} sub="open invoices due" />
        <Stat label="Expenses this month" value={$(s.expensesMonth)} sub={`Collected less expenses: ${$(s.collectedMonth - s.expensesMonth)}`} />
      </div>
      {taxT.threshold > 0 && <Card title="Tax registration threshold">
        {(() => {
          const pct = Math.min(100, Math.round((Math.max(taxT.total, taxT.maxQuarter) / taxT.threshold) * 100))
          const over = taxT.total > taxT.threshold || taxT.maxQuarter > taxT.threshold
          const tone = over ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
          return (
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2"><span><b>{$(taxT.total)}</b> billed over the last four calendar quarters (before tax)</span><span className="text-xs text-zinc-500">limit {$(taxT.threshold)}</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"><div className={`h-full ${tone}`} style={{ width: `${pct}%` }} /></div>
              <div className="flex flex-wrap gap-3 text-xs text-zinc-500">{taxT.quarters.map((x) => <span key={x.label}>{x.label}: {$(x.cents)}</span>)}</div>
              {over ? <p className="rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">You've passed {$(taxT.threshold)}. You may need to register for sales tax. Confirm with your tax authority or an accountant, then turn on tax in Settings.</p>
                : pct >= 80 ? <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">You're at {pct}% of your {$(taxT.threshold)} threshold. Plan ahead for sales-tax registration.</p>
                : <p className="text-[11px] text-zinc-500">Tracks what you billed against the threshold set in Settings → Payments & tax (checked per calendar quarter and over the last four quarters). Rules differ by country; confirm them with your tax authority or an accountant.</p>}
            </div>
          )
        })()}
      </Card>}
      <Card title="Revenue stages (kept separate to avoid double-counting)">
        <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
          <div><div className="text-xs text-zinc-500">Estimated pipeline</div><div className="font-semibold">{$(s.pipeline)}</div><div className="text-[11px] text-zinc-500">open leads, estimates</div></div>
          <div><div className="text-xs text-zinc-500">Accepted quotes not invoiced</div><div className="font-semibold">{$(s.acceptedNotInvoiced)}</div></div>
          <div><div className="text-xs text-zinc-500">Issued, unpaid invoices</div><div className="font-semibold">{$(s.outstanding)}</div></div>
          <div><div className="text-xs text-zinc-500">Cash collected (year)</div><div className="font-semibold">{$(s.collectedYear)}</div></div>
          <div><div className="text-xs text-zinc-500">Contracted recurring</div><div className="font-semibold">{$(s.mrr)}/mo</div></div>
        </div>
      </Card>
      <Card title="Last 12 months — cash collected vs recorded expenses">
        <div className="h-64"><ResponsiveContainer><BarChart data={s.months}><CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" /><XAxis dataKey="m" fontSize={11} /><YAxis fontSize={11} /><Tooltip formatter={(v) => `$${Number(v).toFixed(2)}`} /><Legend /><Bar dataKey="oneTime" stackId="r" name="One-time" fill="#18181b" /><Bar dataKey="recurring" stackId="r" name="Recurring" fill="#10b981" /><Bar dataKey="expenses" name="Expenses" fill="#f59e0b" /></BarChart></ResponsiveContainer></div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Expenses by category (${year})`}>{byCat.length === 0 ? <p className="text-sm text-zinc-500">No expenses recorded.</p> : <ul className="space-y-1 text-sm">{byCat.map((x) => <li key={x.c} className="flex justify-between"><span>{x.c}</span><span>{$(x.v)}</span></li>)}</ul>}</Card>
        <Card title="Project contribution (estimate)">
          {projects.length === 0 ? <p className="text-sm text-zinc-500">No projects yet.</p> : (
            <Table><thead><tr>{['Project', 'Price', 'Expenses', 'Time cost', 'Contribution'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{projects.map((p) => { const exp = (p.expenses_cents ?? 0) + expenses.filter((e) => e.project_id === p.id).reduce((a, e) => a + e.amount_cents, 0); const tc = Math.round((p.actual_hours ?? 0) * settings.hourly_rate_cents); return <tr key={p.id}><td className={td}>{p.title}</td><td className={td}>{$(p.price_cents ?? 0)}</td><td className={td}>{$(exp)}</td><td className={td}>{p.actual_hours != null ? $(tc) : '—'}</td><td className={td}>{p.price_cents != null ? $(p.price_cents - exp - tc) : '—'}</td></tr> })}</tbody>
            </Table>
          )}
          <p className="mt-2 text-[11px] text-zinc-500">Contribution = price − direct expenses − (actual hours × internal rate). An economic estimate, not accounting profit. Expenses typed on the project and expenses linked to it on the Expenses page are added together, so record each cost in only one place.</p>
        </Card>
      </div>
    </div>
  )
}

function Quotes() {
  const [params, setParams] = useSearchParams()
  const { rows: quotes } = useRows('quotes')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const id = params.get('id')
  const isNew = params.get('new') === '1'
  const close = () => setParams({ tab: 'quotes' })
  const list = quotes.filter((x) => (!status || x.status === status) && (!q || `${x.number} ${x.title} ${x.recipient?.business_name}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><Input className="w-64" placeholder="Search quotes…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['draft', 'sent', 'accepted', 'declined', 'expired'].map((s) => <option key={s}>{s}</option>)}</Select><Button className="ml-auto" onClick={() => setParams({ tab: 'quotes', new: '1' })}>New quote</Button></div>
      {list.length === 0 ? <Empty title="No quotes" /> : (
        <Table><thead><tr>{['Number', 'For', 'Title', 'Date', 'Valid until', 'One-time', 'Monthly', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.map((x) => { const t = computeTotals(x.items, x.discount_cents, x.tax_rate_bp); return (
            <tr key={x.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setParams({ tab: 'quotes', id: x.id })}>
              <td className={td + ' font-medium'}>{x.number}</td><td className={td}>{x.recipient?.business_name}</td><td className={td}>{x.title}</td><td className={td}>{fmtDay(x.issue_date)}</td><td className={td}>{fmtDay(x.expiry_date)}</td>
              <td className={td}>{formatMoney(t.totalDueNow)}</td><td className={td}>{t.recurringMonthly ? `${formatMoney(t.recurringMonthly)}/mo` : '—'}</td>
              <td className={td}><Badge color={x.status === 'accepted' ? 'green' : x.status === 'sent' ? 'blue' : x.status === 'declined' || x.status === 'expired' ? 'red' : 'gray'}>{x.status}</Badge></td>
            </tr>) })}</tbody>
        </Table>
      )}
      {(id || isNew) && <QuoteEditor key={id ?? 'new'} quote={quotes.find((x) => x.id === id) ?? null} init={{ lead: params.get('lead'), client: params.get('client'), consultation: params.get('consultation'), pricing: params.get('pricing') }} onClose={close} />}
    </div>
  )
}

function Invoices() {
  const [params, setParams] = useSearchParams()
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const id = params.get('id')
  const isNew = params.get('new') === '1'
  const t0 = today()
  const list = invoices.map((i) => ({ i, st: invoiceStatus(i, payments), late: i.due_date && invoiceStatus(i, payments) === 'overdue' ? daysBetween(i.due_date, t0) : 0 }))
    .filter(({ i, st }) => (!status || st === status) && (!q || `${i.number} ${i.recipient?.business_name}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.late - a.late || (a.i.created_at < b.i.created_at ? 1 : -1))
  const shownTotal = list.filter((x) => x.st !== 'void').reduce((a, x) => a + invoiceTotal(x.i), 0)
  const shownOwing = list.filter((x) => ['sent', 'partially_paid', 'overdue'].includes(x.st)).reduce((a, x) => a + balance(x.i, payments), 0)
  const dup = useMut()
  const { settings } = useSettings()
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><Input className="w-64" placeholder="Search invoices…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['draft', 'sent', 'partially_paid', 'paid', 'overdue', 'void'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</Select><Button className="ml-auto" onClick={() => setParams({ tab: 'invoices', new: '1' })}>New invoice</Button></div>
      {list.length === 0 ? <Empty title="No invoices" /> : (
        <Table><thead><tr>{['Number', 'Client', 'Date', 'Due', 'Total', 'Balance', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.map(({ i, st, late }) => (
            <tr key={i.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setParams({ tab: 'invoices', id: i.id })}>
              <td className={td + ' font-medium'}>{i.number}{i.client_service_id && <Badge className="ml-1" color="green">recurring</Badge>}</td><td className={td}>{i.recipient?.business_name}</td><td className={td}>{fmtDay(i.issue_date)}</td><td className={td}>{fmtDay(i.due_date)}{late > 0 && <div className="text-xs text-red-600">{late} days late</div>}</td>
              <td className={td}>{formatMoney(invoiceTotal(i))}</td><td className={td}>{formatMoney(balance(i, payments))}</td>
              <td className={td}><Badge color={st === 'paid' ? 'green' : st === 'overdue' ? 'red' : st === 'partially_paid' ? 'amber' : st === 'sent' ? 'blue' : 'gray'}>{st.replace('_', ' ')}</Badge></td>
              <td className={td}><Button size="sm" variant="ghost" onClick={async (e) => { e.stopPropagation(); const { id: _x, created_at: _y, updated_at: _z, ...rest } = i; void _x; void _y; void _z; const { nextNumber } = await import('@/lib/finance'); await dup.insert('invoices', { ...rest, number: nextNumber(i.number.replace(/\d{4}-\d+$/, ''), invoices.map((v) => v.number)), status: 'draft', issue_date: today(), due_date: addDaysStr(today(), settings.invoice_defaults.due_days), quote_id: null, client_service_id: null, period_start: null, void_reason: null, payment_instructions: paymentInstructions(settings) }, 'Duplicated as draft') }}>Duplicate</Button></td>
            </tr>))}</tbody>
        </Table>
      )}
      {list.length > 0 && <p className="text-right text-xs text-zinc-500">{list.length} invoice(s) shown · total {formatMoney(shownTotal)} · still owing <b className={shownOwing ? 'text-amber-600' : ''}>{formatMoney(shownOwing)}</b></p>}
      {(id || isNew) && <InvoiceEditor key={id ?? 'new'} invoice={invoices.find((x) => x.id === id) ?? null} init={{ client: params.get('client') }} onClose={() => setParams({ tab: 'invoices' })} />}
    </div>
  )
}

function Payments() {
  const { rows: payments } = useRows('payments')
  const { rows: invoices } = useRows('invoices')
  const years = [...new Set(payments.map((p) => p.paid_on.slice(0, 4)))].sort().reverse()
  const [year, setYear] = useState('')
  const list = payments.filter((p) => !year || p.paid_on.startsWith(year)).sort((a, b) => (a.paid_on < b.paid_on ? 1 : -1))
  if (payments.length === 0) return <Empty title="No payments recorded">Record payments from an invoice.</Empty>
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2"><Select className="w-36" value={year} onChange={(e) => setYear(e.target.value)}><option value="">All years</option>{years.map((y) => <option key={y}>{y}</option>)}</Select><span className="ml-auto text-sm">{list.length} payment(s) · <b>{formatMoney(list.reduce((a, p) => a + p.amount_cents, 0))}</b> received</span></div>
      <Table><thead><tr>{['Date', 'Invoice', 'Client', 'Method', 'Reference', 'Amount'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{list.map((p) => { const i = invoices.find((x) => x.id === p.invoice_id); return <tr key={p.id}><td className={td}>{fmtDay(p.paid_on)}</td><td className={td}>{i?.number}</td><td className={td}>{i?.recipient?.business_name}</td><td className={td}>{p.method}</td><td className={td}>{p.reference}</td><td className={td + ' font-medium'}>{formatMoney(p.amount_cents)}</td></tr> })}</tbody>
      </Table>
    </div>
  )
}

function Expenses() {
  const { rows } = useRows('expenses')
  const m = useMut()
  const [edit, setEdit] = useState<Expense | null | 'new'>(null)
  const [cat, setCat] = useState('')
  const list = rows.filter((e) => !cat || e.category === cat).sort((a, b) => (a.date < b.date ? 1 : -1))
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><Select className="w-64" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select>
        <Button variant="outline" onClick={() => exportRows(list.map((e) => ({ Date: e.date, Vendor: e.vendor, Category: e.category, Description: e.description, Amount: e.amount_cents / 100, Tax: (e.tax_cents ?? 0) / 100, Method: e.method, Recurring: e.recurring ? 'yes' : '', Notes: e.notes })), `expenses-${today()}`, 'xlsx', 'Expenses')}>Export</Button>
        <Button className="ml-auto" onClick={() => setEdit('new')}>New expense</Button></div>
      {list.length === 0 ? <Empty title="No expenses recorded" /> : (
        <Table><thead><tr>{['Date', 'Vendor', 'Category', 'Description', 'Amount', 'Receipt', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.map((e) => <tr key={e.id}><td className={td}>{fmtDay(e.date)}</td><td className={td}>{e.vendor}</td><td className={td}>{e.category}{e.recurring && <Badge className="ml-1">recurring</Badge>}</td><td className={td}>{e.description}</td><td className={td + ' font-medium'}>{formatMoney(e.amount_cents)}</td>
            <td className={td}>{e.receipt_path ? <Button size="sm" variant="ghost" onClick={async () => { try { window.open(await signedFileUrl(e.receipt_path!), '_blank', 'noopener') } catch (err) { m.toast((err as Error).message, 'err') } }}>View</Button> : '—'}</td>
            <td className={td + ' whitespace-nowrap'}><Button size="sm" variant="ghost" onClick={() => setEdit(e)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => confirm('Delete this expense?') && m.remove('expenses', e.id, 'Deleted')}>Delete</Button></td></tr>)}</tbody>
        </Table>
      )}
      {edit && <ExpenseForm open expense={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function Recurring() {
  const { rows: services } = useRows('client_services')
  const { rows: invoices } = useRows('invoices')
  const { rows: clients } = useRows('clients')
  const { settings } = useSettings()
  const m = useMut()
  const [busy, setBusy] = useState(false)
  const active = services.filter((s) => s.status === 'active')
  const due = active.flatMap((s) => duePeriods(s, invoices).map((p) => ({ s, p })))
  const dist = settings.packages.map((p) => ({ name: p.name, n: active.filter((s) => s.package_key === p.key).length, mrr: computeMRR(active.filter((s) => s.package_key === p.key)) }))
  const genAll = async () => {
    setBusy(true)
    let n = 0
    try {
      for (const { s, p } of due) { const c = clients.find((x) => x.id === s.client_id); if (c && (await recurringInvoice(settings, s, c, p))) n++ }
      await m.invalidate('invoices', 'client_services'); m.toast(`${n} draft invoice(s) created. Review and send them from Invoices.`)
    } catch (e) { m.toast((e as Error).message, 'err') } finally { setBusy(false) }
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="MRR" value={formatMoney(computeMRR(services))} />
        <Stat label="Active services" value={active.length} />
        <Stat label="Billing periods due" value={due.length} />
        <Stat label="Paused / cancelled" value={`${services.filter((s) => s.status === 'paused').length} / ${services.filter((s) => s.status === 'cancelled').length}`} />
      </div>
      <Card title="Package distribution"><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{dist.map((d) => <div key={d.name} className="text-sm"><div className="font-medium">{d.name}</div><div className="text-zinc-500">{d.n} clients · {formatMoney(d.mrr)}/mo</div></div>)}</div></Card>
      <Card title="Billing periods due (no invoice yet)" actions={<Button size="sm" disabled={!due.length} loading={busy} onClick={genAll}>Create {due.length} draft invoice(s)</Button>}>
        {due.length === 0 ? <p className="text-sm text-zinc-500">Nothing due. Drafts are idempotent: one invoice per service per period, enforced by the database.</p> : (
          <ul className="text-sm">{due.map(({ s, p }) => <li key={s.id + p}>{clients.find((c) => c.id === s.client_id)?.business_name} — {s.name} — period from {fmtDay(p)} — {formatMoney(s.monthly_price_cents * FREQ_MONTHS[s.billing_frequency])}</li>)}</ul>
        )}
      </Card>
      {services.length === 0 ? <Empty title="No recurring services yet">Assign packages from a client's Services tab.</Empty> : (
        <Table><thead><tr>{['Client', 'Service', 'Price/mo', 'Billing', 'Next billing', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{services.map((s) => <tr key={s.id}><td className={td}>{clients.find((c) => c.id === s.client_id)?.business_name}</td><td className={td}>{s.name}</td><td className={td}>{formatMoney(s.monthly_price_cents)}</td><td className={td}>{s.billing_frequency}</td><td className={td}>{fmtDay(s.next_billing_date)}</td><td className={td}><Badge color={s.status === 'active' ? 'green' : s.status === 'paused' ? 'amber' : 'red'}>{s.status}</Badge></td></tr>)}</tbody>
        </Table>
      )}
    </div>
  )
}
