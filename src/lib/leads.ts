import type { Lead, Activity } from './types'
import type { AppSettings } from './settings'
import { CALL_OUTCOMES } from './catalog'
import { today, dayOf, daysBetween } from './dates'

// ---------- Lead scoring (internal prioritization estimate, NOT a conversion probability) ----------

export interface ScorePart { label: string; points: number; max: number; note: string; known: boolean }
export interface LeadScore { total: number; max: number; parts: ScorePart[]; overridden: boolean; knownCriteria: number }

const WEBSITE_FACTOR: Record<string, number> = { none: 1, poor: 0.9, outdated: 0.8, needs_improvement: 0.6, good: 0.2 }
const ENGAGED_STAGES: Record<string, number> = {
  'Contacted': 0.5, 'Interested': 1, 'Consultation Scheduled': 1, 'Demo In Development': 1, 'Demo Sent': 1, 'Quote Sent': 1, 'Negotiation': 1,
}

/** The fields of a logged call that scoring reads. */
export type CallLike = Pick<Activity, 'kind' | 'lead_id' | 'outcome' | 'occurred_at'>

/** Groups logged calls by lead, so list pages can score many leads cheaply. */
export function callsByLead(acts: CallLike[]): Map<string, CallLike[]> {
  const m = new Map<string, CallLike[]>()
  for (const a of acts) if (a.kind === 'call' && a.lead_id) m.set(a.lead_id, [...(m.get(a.lead_id) ?? []), a])
  return m
}

/** How far a call outcome moves the "Call response" part (0–1). Not called yet = neutral. */
const RESPONSE_FACTOR: Record<string, number> = {
  interested: 1, consultation: 1, meeting: 1, closed: 1, callback: 0.8, spoke_dm: 0.7, gatekeeper: 0.6, dm_unavailable: 0.6,
  not_interested: 0, wrong_number: 0, dnc: 0,
}
export const RESPONSE_NEUTRAL = 0.5
/** Unanswered calls in a row that take the response part to 0. */
export const RESPONSE_MAX_UNANSWERED = 3
/** After this many days an unanswered streak stops counting against the lead. */
export const RESPONSE_UNANSWERED_FADE_DAYS = 60
/** After this many days a "not interested" is treated as neutral again (matches the 3-month check-back). */
export const RESPONSE_DECLINED_FADE_DAYS = 90

const outcomeLabel = (k: string) => CALL_OUTCOMES.find((o) => o.key === k)?.label ?? k.replace('_', ' ')

/**
 * The "Call response" factor from a lead's call history: the last call where someone answered sets the level,
 * then each unanswered call since lowers it. Old no-answers and old refusals fade back to neutral.
 */
export function callResponse(calls: CallLike[], on = today()): { factor: number; note: string } {
  const sorted = calls.filter((c) => c.kind === 'call').sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))
  if (!sorted.length) return { factor: RESPONSE_NEUTRAL, note: 'not called yet (neutral)' }
  const age = (c: CallLike) => daysBetween(dayOf(c.occurred_at), on)
  let streak = 0
  while (streak < sorted.length && ['no_answer', 'voicemail'].includes(sorted[streak].outcome ?? '')) streak++
  const answered = sorted[streak]
  let factor = RESPONSE_NEUTRAL
  let note = 'no answer yet'
  if (answered) {
    const k = answered.outcome ?? ''
    factor = RESPONSE_FACTOR[k] ?? RESPONSE_NEUTRAL
    note = outcomeLabel(k)
    if (k === 'not_interested' && age(answered) > RESPONSE_DECLINED_FADE_DAYS) { factor = RESPONSE_NEUTRAL; note = 'not interested, over 3 months ago' }
  }
  if (streak && age(sorted[0]) <= RESPONSE_UNANSWERED_FADE_DAYS) {
    factor *= Math.max(0, 1 - streak / RESPONSE_MAX_UNANSWERED)
    note = answered ? `${note}, then ${streak} unanswered` : `${streak} unanswered call${streak > 1 ? 's' : ''}`
  } else if (streak && !answered) note = `no answer, last tried over ${RESPONSE_UNANSWERED_FADE_DAYS} days ago`
  return { factor, note }
}

/**
 * Internal prioritization score. `calls` are this lead's logged calls (any order; other leads' calls are ignored),
 * so the score is re-weighted after every call outcome, not only when the stage moves.
 */
export function scoreLead(l: Partial<Lead>, s: AppSettings['scoring'], calls: CallLike[] = [], on = today()): LeadScore {
  const parts: ScorePart[] = []
  const wc = l.website_condition ?? 'unknown'
  parts.push(wc in WEBSITE_FACTOR
    ? { label: 'Website condition', max: s.website, points: Math.round(s.website * WEBSITE_FACTOR[wc]), note: wc.replace('_', ' '), known: true }
    : { label: 'Website condition', max: s.website, points: 0, note: 'unknown', known: false })

  const ind = (l.industry ?? '').toLowerCase().trim()
  if (!ind) parts.push({ label: 'Industry suitability', max: s.industry, points: 0, note: 'unknown', known: false })
  else {
    const match = s.target_industries.some((t) => ind.includes(t.toLowerCase()) || t.toLowerCase().includes(ind))
    parts.push({ label: 'Industry suitability', max: s.industry, points: match ? s.industry : Math.round(s.industry / 2), note: match ? 'target industry' : 'other industry', known: true })
  }

  const r = l.google_rating, n = l.review_count
  if (r == null && n == null) parts.push({ label: 'Activity & reputation', max: s.reputation, points: 0, note: 'unknown', known: false })
  else {
    let f = 0
    if (n != null) f += n >= 25 ? 0.5 : n >= 5 ? 0.35 : 0.15
    if (r != null) f += r >= 4.3 ? 0.5 : r >= 3.5 ? 0.35 : 0.15
    parts.push({ label: 'Activity & reputation', max: s.reputation, points: Math.round(s.reputation * Math.min(1, f)), note: `${r ?? '?'}★, ${n ?? '?'} reviews`, known: true })
  }

  if (l.do_not_contact || l.unsubscribed) parts.push({ label: 'Contactability', max: s.contactability, points: 0, note: 'do not contact', known: true })
  else {
    const f = (l.phone ? 0.55 : 0) + (l.email ? 0.45 : 0)
    parts.push({ label: 'Contactability', max: s.contactability, points: Math.round(s.contactability * f), note: [l.phone && 'phone', l.email && 'email'].filter(Boolean).join(' + ') || 'no contact details', known: true })
  }

  const v = (l.estimated_value_cents ?? 0) + (l.potential_mrr_cents ?? 0) * 12
  if (!l.estimated_value_cents && !l.potential_mrr_cents) parts.push({ label: 'Potential contract value', max: s.value, points: 0, note: 'unknown', known: false })
  else parts.push({ label: 'Potential contract value', max: s.value, points: Math.round(s.value * Math.min(1, v / 100000)), note: `~$${Math.round(v / 100)} first-year`, known: true })

  const eng = ENGAGED_STAGES[l.stage ?? ''] ?? 0
  parts.push({ label: 'Previous engagement', max: s.engagement, points: Math.round(s.engagement * eng), note: l.stage ?? 'none', known: true })

  const rw = s.response ?? 0
  if (rw > 0) {
    const r = l.do_not_contact || l.unsubscribed ? { factor: 0, note: 'do not contact' } : callResponse(calls.filter((c) => !l.id || c.lead_id === l.id), on)
    parts.push({ label: 'Call response', max: rw, points: Math.round(rw * r.factor), note: r.note, known: true })
  }

  const max = parts.reduce((a, p) => a + p.max, 0)
  const computed = parts.reduce((a, p) => a + p.points, 0)
  const overridden = l.score_override != null
  return { total: overridden ? l.score_override! : computed, max, parts, overridden, knownCriteria: parts.filter((p) => p.known).length }
}

// ---------- Duplicate detection ----------

const SUFFIXES = /\b(inc|incorporated|ltd|limited|llc|corp|corporation|co|company|the)\b/g

export const norm = {
  name: (s?: string | null) => (s ?? '').toLowerCase().replace(/['’]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9\s]/g, ' ').replace(SUFFIXES, ' ').replace(/\s+/g, ' ').trim(),
  phone: (s?: string | null) => { const d = (s ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d.length >= 7 ? d : '' },
  email: (s?: string | null) => (s ?? '').trim().toLowerCase(),
  domain: (s?: string | null) => {
    const t = (s ?? '').trim().toLowerCase()
    if (!t) return ''
    try { return new URL(t.includes('://') ? t : `https://${t}`).hostname.replace(/^www\./, '') } catch { return '' }
  },
  location: (s?: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''),
}

const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'live.com', 'aol.com', 'yahoo.ca', 'hotmail.ca', 'msn.com'])

export interface DuplicateMatch { lead: Lead; reasons: string[] }

export function findDuplicates(candidate: Partial<Lead>, existing: Lead[]): DuplicateMatch[] {
  const cName = norm.name(candidate.business_name), cPhone = norm.phone(candidate.phone), cEmail = norm.email(candidate.email)
  const cDomain = norm.domain(candidate.website), cLoc = norm.location(candidate.location)
  const out: DuplicateMatch[] = []
  for (const l of existing) {
    if (candidate.id && l.id === candidate.id) continue
    const reasons: string[] = []
    if (cPhone && cPhone === norm.phone(l.phone)) reasons.push('same phone')
    if (cEmail && cEmail === norm.email(l.email)) reasons.push('same email')
    if (cDomain && !FREE_MAIL.has(cDomain) && cDomain === norm.domain(l.website)) reasons.push('same website')
    if (cName && cName === norm.name(l.business_name)) {
      const lLoc = norm.location(l.location)
      if (!cLoc || !lLoc || cLoc === lLoc) reasons.push('same business name' + (cLoc && lLoc ? ' & location' : ''))
    }
    if (reasons.length) out.push({ lead: l, reasons })
  }
  return out
}

/** Merge: fill empty fields of `target` from `source`; never overwrite existing non-empty values. */
export function mergeLeadFields(target: Lead, source: Partial<Lead>): Partial<Lead> {
  const patch: Record<string, any> = {}
  for (const [k, v] of Object.entries(source)) {
    if (['id', 'created_at', 'updated_at'].includes(k)) continue
    const cur = (target as any)[k]
    const empty = cur === null || cur === undefined || cur === '' || (Array.isArray(cur) && cur.length === 0) || (k === 'website_condition' && cur === 'unknown')
    if (empty && v !== null && v !== undefined && v !== '') patch[k] = v
  }
  if (source.notes && target.notes && !target.notes.includes(source.notes)) patch.notes = `${target.notes}\n---\n${source.notes}`
  if (source.tags?.length) patch.tags = Array.from(new Set([...(target.tags ?? []), ...source.tags]))
  return patch
}

export function blankLead(name = ''): Omit<Lead, 'id' | 'created_at' | 'updated_at'> {
  return {
    business_name: name, industry: null, description: null, location: null, address: null, contact_name: null, contact_position: null,
    phone: null, email: null, secondary_contact: null, website: null, maps_url: null, gbp_url: null, google_rating: null, review_count: null,
    social_links: null, source: null, website_condition: 'unknown', opportunities: null, seo_opportunities: null, aeo_opportunities: null,
    priority: 'medium', score_override: null, estimated_value_cents: null, potential_mrr_cents: null, stage: 'New Lead', last_contacted_at: null,
    next_follow_up: null, notes: null, tags: [], do_not_contact: false, unsubscribed: false, consent_basis: null, archived_at: null,
    client_id: null, lost_reason: null,
  }
}

export function firstName(full?: string | null): string {
  const f = (full ?? '').trim().split(/\s+/)[0]
  return f || 'there'
}
