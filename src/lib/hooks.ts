import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { db, type NewRow } from './db'
import type { RowMap, TableName, Activity, Lead } from './types'
import { withDefaults, type AppSettings } from './settings'
import { useToast } from '@/components/ui'
import { nowIso } from './dates'

export function useRows<T extends TableName>(t: T) {
  const q = useQuery({ queryKey: ['t', t], queryFn: () => db.list(t) })
  return { rows: (q.data ?? []) as RowMap[T][], loading: q.isLoading, error: q.error as Error | null }
}

export function useMut() {
  const qc = useQueryClient()
  const toast = useToast()
  const inv = (t: TableName) => qc.invalidateQueries({ queryKey: ['t', t] })
  const wrap = async <R,>(fn: () => Promise<R>, tables: TableName[], ok?: string): Promise<R> => {
    try {
      const r = await fn()
      await Promise.all(tables.map(inv))
      if (ok) toast(ok)
      return r
    } catch (e) {
      toast((e as Error).message, 'err')
      throw e
    }
  }
  return {
    insert: <T extends TableName>(t: T, row: NewRow<T>, ok?: string) => wrap(() => db.insert(t, row), [t], ok),
    insertMany: <T extends TableName>(t: T, rows: NewRow<T>[], ok?: string) => wrap(() => db.insertMany(t, rows), [t], ok),
    update: <T extends TableName>(t: T, id: string, patch: Partial<RowMap[T]>, ok?: string) => wrap(() => db.update(t, id, patch), [t], ok),
    remove: (t: TableName, id: string, ok?: string) => wrap(() => db.remove(t, id), [t, 'activities', 'tasks', 'demos'], ok),
    invalidate: (...t: TableName[]) => Promise.all(t.map(inv)),
    toast,
    /** Log an activity and update the lead's last-contacted timestamp where relevant. */
    logActivity: async (a: NewRow<'activities'> & { kind: Activity['kind'] }, lead?: Lead | null) => {
      const row = await wrap(() => db.insert('activities', { occurred_at: nowIso(), ...a }), ['activities'])
      if (lead && ['call', 'email_sent', 'meeting'].includes(a.kind)) await wrap(() => db.update('leads', lead.id, { last_contacted_at: row.occurred_at }), ['leads'])
      return row
    },
  }
}

export function useSettings(): { settings: AppSettings; row: RowMap['settings'] | null; loading: boolean; save: (patch: Partial<AppSettings>) => Promise<void> } {
  const { rows, loading } = useRows('settings')
  const m = useMut()
  const row = rows[0] ?? null
  const settings = useMemo(() => withDefaults(row?.data), [row])
  const save = async (patch: Partial<AppSettings>) => {
    const data = { ...settings, ...patch }
    if (row) await m.update('settings', row.id, { data }, 'Settings saved')
    else await m.insert('settings', { data }, 'Settings saved')
  }
  return { settings, row, loading, save }
}

export function useLookup() {
  const { rows: leads } = useRows('leads')
  const { rows: clients } = useRows('clients')
  return useMemo(() => {
    const l = new Map(leads.map((x) => [x.id, x]))
    const c = new Map(clients.map((x) => [x.id, x]))
    return {
      lead: (id?: string | null) => (id ? l.get(id) : undefined),
      client: (id?: string | null) => (id ? c.get(id) : undefined),
      nameOf: (lead_id?: string | null, client_id?: string | null) => (client_id && c.get(client_id)?.business_name) || (lead_id && l.get(lead_id)?.business_name) || '',
      leads, clients,
    }
  }, [leads, clients])
}
