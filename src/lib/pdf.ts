import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { Quote, Invoice } from './types'
import type { AppSettings } from './settings'
import { computeTotals, formatMoney } from './money'
import { fmtDay } from './dates'

// Customer-facing documents. Built only from the quote/invoice snapshot + business settings.
// Internal pricing data (hourly rate, costs, negotiation range, confidence, notes) is never read here.

/** The built-in PDF font can't draw some typographic characters (they silently vanish); use plain equivalents. */
export function pdfSafe(t: string): string {
  return t
    .replace(/[\u2012-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[^\t\n\r\u0020-\u007E\u00A1-\u00FF]/g, '')
}

/** A letter-size PDF whose text (including table cells) is passed through pdfSafe. */
function newDoc(): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const text = doc.text.bind(doc) as (...a: unknown[]) => jsPDF
  ;(doc as unknown as { text: unknown }).text = (t: string | string[], ...rest: unknown[]) => text(Array.isArray(t) ? t.map(pdfSafe) : pdfSafe(String(t)), ...rest)
  return doc
}

const KIND_LABEL = { one_time: 'One-time', recurring: 'Monthly', domain: 'Domain', third_party: 'Third-party' } as const

function header(doc: jsPDF, s: AppSettings, title: string, number: string) {
  const y = 48
  if (s.logo_data_url) { try { doc.addImage(s.logo_data_url, 40, 30, 48, 48); } catch { /* ignore bad logo */ } }
  const x = s.logo_data_url ? 100 : 40
  doc.setFont('helvetica', 'bold').setFontSize(15).text(s.business_name || s.owner_name, x, y)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90)
  const lines = [s.business_address, [s.business_email, s.business_phone].filter(Boolean).join('  ·  '), s.business_website].filter(Boolean) as string[]
  lines.forEach((l, i) => doc.text(l, x, y + 14 + i * 12))
  doc.setTextColor(20).setFont('helvetica', 'bold').setFontSize(20).text(title, 555, y, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(10).text(number, 555, y + 16, { align: 'right' })
  return Math.max(y + 14 + lines.length * 12, 100) + 16
}

function billTo(doc: jsPDF, y: number, r: Quote['recipient'], meta: [string, string][], label = 'PREPARED FOR') {
  doc.setFontSize(8).setTextColor(120).text(label, 40, y)
  doc.setFontSize(10).setTextColor(20).setFont('helvetica', 'bold').text(r.business_name || '', 40, y + 14)
  doc.setFont('helvetica', 'normal')
  ;[r.contact_name, r.email, r.phone, r.address].filter(Boolean).forEach((l, i) => doc.text(String(l), 40, y + 28 + i * 12))
  meta.forEach(([k, v], i) => { doc.setTextColor(120).text(k, 400, y + 14 + i * 14); doc.setTextColor(20).text(v, 555, y + 14 + i * 14, { align: 'right' }) })
  return y + 90
}

function section(doc: jsPDF, y: number, title: string, body: string | null | undefined) {
  if (!body) return y
  if (y > 700) { doc.addPage(); y = 50 }
  doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(20).text(title, 40, y)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(60)
  const lines = doc.splitTextToSize(body, 515)
  doc.text(lines, 40, y + 13)
  return y + 13 + lines.length * 11 + 12
}

export function quotePdf(q: Quote, s: AppSettings): jsPDF {
  const doc = newDoc()
  let y = header(doc, s, 'QUOTE', q.number)
  y = billTo(doc, y, q.recipient, [['Issue date', fmtDay(q.issue_date)], ['Valid until', fmtDay(q.expiry_date)], ['Currency', s.currency]])
  doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(20).text(q.title, 40, y); y += 16
  y = section(doc, y, 'Scope', q.scope)
  const t = computeTotals(q.items, q.discount_cents, q.tax_rate_bp)
  const groups: [string, Quote['items']][] = [
    ['One-time website development', q.items.filter((i) => i.kind === 'one_time')],
    ['Domain', q.items.filter((i) => i.kind === 'domain')],
    ['Third-party costs', q.items.filter((i) => i.kind === 'third_party')],
  ]
  for (const [title, items] of groups) {
    if (!items.length) continue
    autoTable(doc, {
      startY: y, head: [[title, 'Qty', 'Unit price', 'Amount']], theme: 'striped', headStyles: { fillColor: [24, 24, 27] }, styles: { fontSize: 9 },
      columnStyles: { 1: { halign: 'right', cellWidth: 40 }, 2: { halign: 'right', cellWidth: 80 }, 3: { halign: 'right', cellWidth: 80 } },
      body: items.map((i) => [i.description, String(i.qty), formatMoney(i.unit_cents, s.currency), formatMoney(Math.round(i.qty * i.unit_cents), s.currency)]),
    })
    y = (doc as any).lastAutoTable.finalY + 10
  }
  const rows: [string, string][] = [['Subtotal (due as agreed)', formatMoney(t.subtotalDueNow, s.currency)]]
  if (t.discount) rows.push(['Discount', '-' + formatMoney(t.discount, s.currency)])
  if (q.tax_rate_bp) rows.push([`${q.tax_label ?? 'Tax'} (${q.tax_rate_bp / 100}%)`, formatMoney(t.tax, s.currency)])
  rows.push(['Total one-time', formatMoney(t.totalDueNow, s.currency)])
  autoTable(doc, { startY: y, body: rows, theme: 'plain', styles: { fontSize: 10 }, margin: { left: 330 }, columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } } })
  y = (doc as any).lastAutoTable.finalY + 14
  const rec = q.items.filter((i) => i.kind === 'recurring')
  if (rec.length) {
    autoTable(doc, {
      startY: y, head: [['Monthly services (billed separately each month — not included above)', 'Per month']], theme: 'striped', headStyles: { fillColor: [63, 63, 70] }, styles: { fontSize: 9 },
      columnStyles: { 1: { halign: 'right', cellWidth: 100 } },
      body: [...rec.map((i) => [i.description, formatMoney(Math.round(i.qty * i.unit_cents), s.currency)]), ['Total monthly', formatMoney(t.recurringMonthly, s.currency)]],
    })
    y = (doc as any).lastAutoTable.finalY + 14
  }
  y = section(doc, y, 'Estimated delivery', q.delivery_estimate)
  y = section(doc, y, 'Payment terms', q.payment_terms)
  y = section(doc, y, 'Revisions', q.revision_terms)
  y = section(doc, y, 'Terms', q.terms)
  if (!q.tax_rate_bp) section(doc, y, '', 'No sales tax is charged on this quote.')
  return doc
}

export function invoicePdf(inv: Invoice, s: AppSettings, paid: number): jsPDF {
  const doc = newDoc()
  const t = computeTotals(inv.items, inv.discount_cents, inv.tax_rate_bp, true)
  const fullyPaid = inv.status !== 'void' && t.totalDueNow > 0 && paid >= t.totalDueNow
  let y = header(doc, s, inv.status === 'void' ? 'INVOICE (VOID)' : fullyPaid ? 'INVOICE — PAID' : 'INVOICE', inv.number)
  y = billTo(doc, y, inv.recipient, [['Invoice date', fmtDay(inv.issue_date)], ['Due date', fullyPaid ? 'Paid in full' : fmtDay(inv.due_date)], ['Currency', s.currency]], 'BILL TO')
  autoTable(doc, {
    startY: y, head: [['Description', 'Type', 'Qty', 'Unit price', 'Amount']], theme: 'striped', headStyles: { fillColor: [24, 24, 27] }, styles: { fontSize: 9 },
    columnStyles: { 1: { cellWidth: 70 }, 2: { halign: 'right', cellWidth: 40 }, 3: { halign: 'right', cellWidth: 80 }, 4: { halign: 'right', cellWidth: 80 } },
    body: inv.items.map((i) => [i.description, KIND_LABEL[i.kind], String(i.qty), formatMoney(i.unit_cents, s.currency), formatMoney(Math.round(i.qty * i.unit_cents), s.currency)]),
  })
  y = (doc as any).lastAutoTable.finalY + 10
  const rows: [string, string][] = [['Subtotal', formatMoney(t.subtotalDueNow, s.currency)]]
  if (t.discount) rows.push(['Discount', '-' + formatMoney(t.discount, s.currency)])
  if (inv.tax_rate_bp) rows.push([`${inv.tax_label ?? 'Tax'} (${inv.tax_rate_bp / 100}%)${s.tax.registration_number ? ' #' + s.tax.registration_number : ''}`, formatMoney(t.tax, s.currency)])
  rows.push(['Total', formatMoney(t.totalDueNow, s.currency)])
  if (paid) rows.push(['Amount paid', '-' + formatMoney(paid, s.currency)])
  rows.push(['Balance due', formatMoney(Math.max(0, t.totalDueNow - paid), s.currency)])
  autoTable(doc, { startY: y, body: rows, theme: 'plain', styles: { fontSize: 10 }, margin: { left: 330 }, columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } } })
  y = (doc as any).lastAutoTable.finalY + 16
  y = fullyPaid ? section(doc, y, 'Paid', 'This invoice has been paid in full.') : section(doc, y, 'How to pay', inv.payment_instructions)
  y = section(doc, y, 'Notes', inv.notes)
  if (inv.status === 'void') section(doc, y, 'VOID', inv.void_reason ?? 'This invoice has been voided.')
  return doc
}
