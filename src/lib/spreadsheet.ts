import * as XLSX from 'xlsx'
import type { Lead } from './types'
import { toCents } from './money'

/** Neutralize spreadsheet formula injection (CSV/XLSX export). */
export function safeCell(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return v
  const s = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

export function exportRows(rows: Record<string, unknown>[], filename: string, format: 'csv' | 'xlsx', sheetName = 'Data') {
  const safe = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])))
  const ws = XLSX.utils.json_to_sheet(safe)
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws)
    download(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${filename}.csv`)
  } else {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31))
    XLSX.writeFile(wb, `${filename}.xlsx`)
  }
}

export function exportWorkbook(sheets: Record<string, Record<string, unknown>[]>, filename: string) {
  const wb = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) {
    const safe = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safe.length ? safe : [{ empty: '' }]), name.slice(0, 31))
  }
  XLSX.writeFile(wb, `${filename}.xlsx`)
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function readSpreadsheet(file: File): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array', cellDates: true, cellFormula: false, cellHTML: false })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: false })
  const headers = rows.length ? Object.keys(rows[0]) : []
  return { headers, rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '').trim()]))) }
}

// ---------- Column mapping ----------

export const IMPORT_FIELDS: { key: keyof Lead | 'ignore'; label: string; aliases: string[] }[] = [
  { key: 'business_name', label: 'Business name *', aliases: ['business name', 'business', 'company', 'company name', 'name', 'business_name', 'organization'] },
  { key: 'industry', label: 'Industry', aliases: ['industry', 'category', 'type', 'niche', 'sector'] },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'phone number', 'telephone', 'tel', 'mobile', 'cell', 'phone_number'] },
  { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'email address', 'mail'] },
  { key: 'website', label: 'Website', aliases: ['website', 'url', 'site', 'web', 'domain', 'website url'] },
  { key: 'location', label: 'Location / city', aliases: ['location', 'city', 'area', 'town', 'region'] },
  { key: 'address', label: 'Address', aliases: ['address', 'street', 'full address'] },
  { key: 'contact_name', label: 'Contact person', aliases: ['contact', 'contact person', 'contact name', 'owner', 'owner name', 'person'] },
  { key: 'contact_position', label: 'Contact position', aliases: ['position', 'title', 'role', 'job title'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments', 'comment', 'remarks'] },
  { key: 'stage', label: 'Status / stage', aliases: ['status', 'stage', 'lead status', 'pipeline'] },
  { key: 'website_condition', label: 'Website condition', aliases: ['website condition', 'site condition', 'website status', 'has website'] },
  { key: 'google_rating', label: 'Google rating', aliases: ['rating', 'google rating', 'stars'] },
  { key: 'review_count', label: 'Number of reviews', aliases: ['reviews', 'review count', 'number of reviews', '# reviews'] },
  { key: 'maps_url', label: 'Google Maps URL', aliases: ['maps', 'google maps', 'maps url', 'map link'] },
  { key: 'gbp_url', label: 'Google Business Profile URL', aliases: ['google business profile', 'gbp', 'gbp url', 'google profile', 'business profile', 'google business'] },
  { key: 'description', label: 'About the business', aliases: ['description', 'about', 'services', 'business description'] },
  { key: 'source', label: 'Lead source', aliases: ['source', 'lead source'] },
  { key: 'priority', label: 'Priority', aliases: ['priority'] },
  { key: 'social_links', label: 'Social media', aliases: ['social', 'facebook', 'instagram', 'social media'] },
  { key: 'estimated_value_cents', label: 'Estimated value ($)', aliases: ['value', 'estimated value', 'deal value'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'labels'] },
]

export function guessMapping(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {}
  const used = new Set<string>()
  for (const h of headers) {
    const n = h.toLowerCase().replace(/[_-]+/g, ' ').trim()
    const f = IMPORT_FIELDS.find((f) => !used.has(f.key) && f.aliases.includes(n))
      ?? IMPORT_FIELDS.find((f) => !used.has(f.key) && f.aliases.some((a) => n.includes(a) && a.length > 3))
    if (f) { map[h] = f.key; used.add(f.key) } else map[h] = 'ignore'
  }
  return map
}

const CONDITION_WORDS: [RegExp, Lead['website_condition']][] = [
  [/^(no|none|no website|n\/a|false)$/i, 'none'], [/outdated|old/i, 'outdated'], [/poor|bad/i, 'poor'],
  [/improve|ok|average/i, 'needs_improvement'], [/good|great|yes|modern/i, 'good'],
]

export function rowToLead(row: Record<string, string>, map: Record<string, string>, stages: string[]): { lead: Partial<Lead>; errors: string[] } {
  const lead: Record<string, any> = {}
  const errors: string[] = []
  for (const [col, field] of Object.entries(map)) {
    if (field === 'ignore') continue
    const v = (row[col] ?? '').trim()
    if (!v) continue
    switch (field) {
      case 'google_rating': { const n = Number(v); if (isNaN(n) || n < 0 || n > 5) errors.push(`Invalid rating "${v}"`); else lead[field] = n; break }
      case 'review_count': { const n = parseInt(v.replace(/\D/g, ''), 10); if (!isNaN(n)) lead[field] = n; break }
      case 'estimated_value_cents': { const c = toCents(v); if (c === null) errors.push(`Invalid value "${v}"`); else lead[field] = c; break }
      case 'tags': lead.tags = v.split(/[,;]/).map((t) => t.trim()).filter(Boolean); break
      case 'priority': lead.priority = /high/i.test(v) ? 'high' : /low/i.test(v) ? 'low' : 'medium'; break
      case 'stage': lead.stage = stages.find((s) => s.toLowerCase() === v.toLowerCase()) ?? 'New Lead'; if (!stages.some((s) => s.toLowerCase() === v.toLowerCase())) lead.notes = [lead.notes, `Imported status: ${v}`].filter(Boolean).join('\n'); break
      case 'website_condition': lead.website_condition = CONDITION_WORDS.find(([re]) => re.test(v))?.[1] ?? 'unknown'; break
      case 'email': if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors.push(`Invalid email "${v}"`); else lead.email = v; break
      case 'notes': lead.notes = [lead.notes, v].filter(Boolean).join('\n'); break
      default: lead[field] = v
    }
  }
  if (!lead.business_name) errors.push('Missing business name')
  if (lead.website && !lead.website_condition) lead.website_condition = 'unknown'
  if (!lead.website && !lead.website_condition) lead.website_condition = 'unknown'
  return { lead, errors }
}

export function templateRows(): Record<string, string>[] {
  return [{
    'Business Name': 'Example Plumbing Co (sample — delete this row)', Industry: 'Plumbing', Phone: '555-0100', Email: 'owner@example.com',
    Website: '', Location: 'Springfield', 'Contact Person': 'Alex Example', 'Website Condition': 'No website', Rating: '4.6', Reviews: '23', Notes: '', Status: 'New Lead',
  }]
}
