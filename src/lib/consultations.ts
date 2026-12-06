import type { Client, ConsultationData, Lead } from './types'

/** Business details copied from the linked lead or client into a consultation (only fields still empty). */
export function prefillConsultation(d: ConsultationData, lead?: Partial<Lead> | null, client?: Partial<Client> | null): ConsultationData {
  const src = lead ?? client
  if (!src) return d
  return {
    ...d,
    business_name: d.business_name || src.business_name || undefined,
    contact_name: d.contact_name || src.contact_name || undefined,
    industry: d.industry || lead?.industry || undefined,
    location: d.location || lead?.location || undefined,
    existing_website: d.existing_website || src.website || undefined,
    contact_phone: d.contact_phone || src.phone || undefined,
    contact_email: d.contact_email || src.email || undefined,
  }
}

const COPIED = new Set(['business_name', 'contact_name', 'industry', 'location', 'existing_website', 'contact_phone', 'contact_email'])

/** True when nothing has been captured beyond the details copied from the lead/client. */
export function isEmptyConsultation(d: ConsultationData): boolean {
  return Object.entries(d).every(([k, v]) => COPIED.has(k) || v == null || v === false || v === '' || v === 'unknown' || (Array.isArray(v) && v.length === 0))
}

/** The stage a lead moves to once its consultation is held: the one after "Consultation Scheduled",
 *  only if the lead has not already gone past it. Returns null when nothing should change. */
export function stageAfterConsultation(stages: string[], current: string): string | null {
  const at = stages.indexOf('Consultation Scheduled')
  if (at < 0 || at + 1 >= stages.length) return null
  const next = stages[at + 1]
  if (['Closed Won', 'Closed Lost'].includes(next)) return null
  const cur = stages.indexOf(current)
  if (['Closed Won', 'Closed Lost'].includes(current) || cur > at) return null
  return next
}
