// Checks a "Full JSON export" file before it is restored. Pure: no I/O.
export interface BackupFile { format: 'website-crm-backup'; version: number; exported_at?: string; tables: Record<string, unknown[]> }

const LABELS: Record<string, string> = {
  leads: 'Leads', clients: 'Clients', activities: 'Activity notes', tasks: 'Tasks', events: 'Calendar events',
  demos: 'Demos', consultations: 'Consultations', pricing_records: 'Pricing records', projects: 'Projects',
  client_services: 'Monthly plans', domains: 'Domains', quotes: 'Quotes', invoices: 'Invoices', payments: 'Payments',
  expenses: 'Expenses', generated_content: 'Saved drafts',
}

/** Plain-language list of what a backup holds (settings are not counted as records). */
export function backupSummary(counts: Record<string, number>): { total: number; items: { label: string; n: number }[] } {
  const items = Object.entries(counts)
    .filter(([t, n]) => t !== 'settings' && n > 0)
    .map(([t, n]) => ({ label: LABELS[t] ?? t, n }))
  return { total: items.reduce((a, i) => a + i.n, 0), items }
}

export function parseBackup(text: string, tables: readonly string[]): { backup: BackupFile; counts: Record<string, number> } {
  let j: unknown
  try { j = JSON.parse(text) } catch { throw new Error('This file is not valid JSON.') }
  const b = j as Partial<BackupFile> | null
  if (!b || b.format !== 'website-crm-backup' || typeof b.tables !== 'object' || b.tables === null || Array.isArray(b.tables)) {
    throw new Error('Not a Website CRM backup file.')
  }
  const counts: Record<string, number> = {}
  for (const t of tables) {
    const rows = b.tables[t]
    if (rows == null) { counts[t] = 0; continue }
    if (!Array.isArray(rows)) throw new Error(`Backup table "${t}" is not a list.`)
    if (rows.some((r) => !r || typeof r !== 'object' || typeof (r as { id?: unknown }).id !== 'string' || !(r as { id: string }).id)) {
      throw new Error(`Backup table "${t}" has a row without an id.`)
    }
    counts[t] = rows.length
  }
  return { backup: b as BackupFile, counts }
}
