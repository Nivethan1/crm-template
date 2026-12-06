import { describe, it, expect } from 'vitest'
import { parseBackup, backupSummary } from './backup'

const T = ['settings', 'leads', 'clients'] as const
const file = (tables: unknown) => JSON.stringify({ format: 'website-crm-backup', version: 1, exported_at: '2026-12-06T12:00:00Z', tables })

describe('backup file validation', () => {
  it('accepts an export and counts rows; missing tables count as 0', () => {
    const r = parseBackup(file({ settings: [{ id: 's1', data: {} }], leads: [{ id: 'l1' }, { id: 'l2' }] }), T)
    expect(r.counts).toEqual({ settings: 1, leads: 2, clients: 0 })
  })
  it('summarises in plain words, skipping settings and empty tables', () => {
    expect(backupSummary({ settings: 1, leads: 2, clients: 0, client_services: 1 })).toEqual({
      total: 3, items: [{ label: 'Leads', n: 2 }, { label: 'Monthly plans', n: 1 }],
    })
  })
  it('rejects other files, bad JSON, non-list tables and rows without an id', () => {
    expect(() => parseBackup('not json', T)).toThrow(/not valid JSON/)
    expect(() => parseBackup(JSON.stringify({ tables: {} }), T)).toThrow(/Not a Website CRM backup/)
    expect(() => parseBackup(file([]), T)).toThrow(/Not a Website CRM backup/)
    expect(() => parseBackup(file({ leads: { id: 'x' } }), T)).toThrow(/not a list/)
    expect(() => parseBackup(file({ leads: [{ business_name: 'Example' }] }), T)).toThrow(/without an id/)
    expect(() => parseBackup(file({ leads: [null] }), T)).toThrow(/without an id/)
  })
})
