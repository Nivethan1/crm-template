// Template-based content generators (Mode A — no language model).
import { z } from 'zod'
import type { Client, ConsultationData, Demo, Lead, Quote } from './types'
import type { AppSettings } from './settings'
import { ALL_DEFS, labelOf } from './catalog'
import { firstName } from './leads'
import { fmtDay, daysBetween, today } from './dates'
import { formatMoney, computeTotals } from './money'
import type { PricingResult } from './pricing'
import { pageCountOf } from './pricing'

/** Whole-unit amount in the currency chosen in Settings. */
const money = (c: number) => formatMoney(c, undefined, { whole: true })

// ---------------- Email templates ----------------

export interface EmailContext {
  lead?: Partial<Lead> | null
  client?: Partial<Client> | null
  demo?: Demo | null
  quote?: Quote | null
  extra?: Record<string, string>
}

const OBSERVATION: Record<string, string> = {
  none: "I couldn't find a website for {{business_name}}, and when people nearby search for what you do, they usually end up calling whoever shows up first.",
  outdated: "I had a look at your website. The information is all there, but it's a bit hard to use on a phone, which is where most people will be looking.",
  poor: 'I had a look at your website and think a few changes could make it a lot easier for customers to use, especially on their phones.',
  needs_improvement: 'Your website is a good start. A few small changes could help turn more visitors into calls.',
}

/** What to say on a cold call, matched to the lead's website condition (both versions when unknown). */
function callPitch(cond: string | null | undefined, name: string, industry?: string | null, location?: string | null): string {
  const none = `"I was looking up ${industry ? industry.toLowerCase() + ' businesses' : 'local businesses'} in ${location || 'the area'} and couldn't find a website for ${name}. A lot of people search on their phone before they call anyone, so I make simple sites that help local businesses show up there."`
  const weak = `"I had a look at your website. The info's all there, but it's a bit tricky to use on a phone, and that's where most people look. I help local businesses make their sites quicker and easier to use."`
  if (cond === 'none') return none
  if (cond === 'outdated' || cond === 'poor' || cond === 'needs_improvement') return weak
  return `• If they have no website: ${none}\n• If their website is outdated: ${weak}`
}

export function emailVars(s: AppSettings, ctx: EmailContext): Record<string, string> {
  const l = ctx.lead ?? {}, c = ctx.client ?? {}
  const name = c.business_name ?? l.business_name ?? ''
  const demo = ctx.demo
  const demoActive = demo && demo.demo_url && demo.expires_on && demo.expires_on >= today() && ['ready', 'sent', 'feedback'].includes(demo.status)
  const vars: Record<string, string> = {
    business_name: name,
    contact_first_name: firstName(c.contact_name ?? l.contact_name),
    industry: l.industry ?? 'local business',
    industry_plural: l.industry ? `${l.industry.toLowerCase()} businesses` : 'local businesses',
    location: l.location ?? 'the area',
    owner_name: s.owner_name,
    about_me: s.about_me,
    about_me_clause: s.about_me ? `, ${s.about_me}` : '',
    signature: [s.email_signature, s.business_name, s.business_phone, s.business_website].filter(Boolean).join('\n'),
    business_phone: s.business_phone || '[your phone]',
    review_line: l.google_rating != null && l.google_rating >= 4.5 && (l.review_count ?? 0) >= 10 ? `Your ${l.google_rating}-star rating from ${l.review_count} Google reviews says a lot about how you treat your customers.` : '',
    website_observation: (OBSERVATION[l.website_condition ?? ''] ?? '').replaceAll('{{business_name}}', name),
    call_greeting: (c.contact_name ?? l.contact_name)?.trim() ? `Hi, is this ${firstName(c.contact_name ?? l.contact_name)}?` : `Hi there! Is the owner around, by any chance?`,
    call_pitch: callPitch(l.website_condition, name || 'your business', l.industry, l.location),
    demo_url: demoActive ? demo!.demo_url! : '',
    demo_expiry_date: demoActive ? fmtDay(demo!.expires_on) : '',
    demo_deadline_line: demoActive ? `I'll keep it online until ${fmtDay(demo!.expires_on)} (${daysBetween(today(), demo!.expires_on!)} days from now).` : '',
    client_website: c.website || '[website address]',
    next_step: '[describe the agreed next step]',
    meeting_time: '[date and time]',
    payment_instructions: s.payment_instructions.replace('{{payment_email}}', s.payment_email || '[set your payment email in Settings]'),
    unsubscribe_line: `Not interested? Just reply "unsubscribe" and I won't email you again.\n${s.owner_name}${s.business_name ? ' — ' + s.business_name : ''}${s.business_address ? ', ' + s.business_address : ''}${s.business_email ? ' — ' + s.business_email : ''}`,
    quote_summary: ctx.quote ? quoteSummary(ctx.quote, s.currency) : '',
    invoice_number: '', invoice_balance: '', invoice_due_date: '', invoice_final_date: '',
    ...(ctx.extra ?? {}),
  }
  return vars
}

export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '').replace(/\n{3,}/g, '\n\n').trim()
}

/** Which templates are allowed in the current context (never mention demos that don't exist). */
export function templateAvailable(key: string, ctx: EmailContext): { ok: boolean; reason?: string } {
  const demoKeys = ['demo_present', 'followup_7', 'demo_final']
  if (demoKeys.includes(key)) {
    const d = ctx.demo
    if (!d || !d.demo_url) return { ok: false, reason: 'No demo URL recorded for this lead.' }
    if (!d.expires_on || d.expires_on < today()) return { ok: false, reason: 'The demo has expired or has no expiry date.' }
  }
  if (key === 'quote_present' && !ctx.quote) return { ok: false, reason: 'Select a quote first.' }
  if (key.startsWith('invoice_') && !ctx.extra?.invoice_number) return { ok: false, reason: 'Select an invoice first.' }
  return { ok: true }
}

function quoteSummary(q: Quote, currency: string): string {
  const t = computeTotals(q.items, q.discount_cents, q.tax_rate_bp)
  const lines = [`• Website development (one-time): ${formatMoney(t.oneTime - t.discount, currency)}`]
  if (t.recurringMonthly) lines.push(`• Monthly services: ${formatMoney(t.recurringMonthly, currency)}/month (billed separately)`)
  if (t.domain) lines.push(`• Domain: ${formatMoney(t.domain, currency)}`)
  return lines.join('\n')
}

export function mailtoLink(to: string, subject: string, body: string) {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
export function gmailComposeLink(to: string, subject: string, body: string) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

// ---------------- Site-builder prompt ----------------

export const READDY_HARD_LIMIT = 20000
export const READDY_TARGET = 19500

export interface ReaddyInput {
  lead?: Partial<Lead> | null
  client?: Partial<Client> | null
  consultation?: ConsultationData | null
  notes?: string
  /** 'demo' = free preview to show the owner (fill gaps with typical content); 'build' = the real site (placeholders for anything unknown). */
  purpose?: 'demo' | 'build'
}

const PH = (x: string) => `[PLACEHOLDER: ${x}]`

export function readdyPurpose(input: Pick<ReaddyInput, 'purpose' | 'consultation'>): 'demo' | 'build' {
  return input.purpose ?? (input.consultation ? 'build' : 'demo')
}

export function buildReaddyPrompt(input: ReaddyInput, s: AppSettings, level = 0): string {
  const l = input.lead ?? {}, c = input.client ?? {}, d = input.consultation ?? {}
  const demo = readdyPurpose(input) === 'demo'
  const name = d.business_name || c.business_name || l.business_name || PH('business name')
  const industry = (d.industry || l.industry)?.trim().toLowerCase() || (demo ? 'local service' : PH('industry'))
  const hasOverview = !!l.description?.trim()
  const location = d.location || l.location || (demo ? (s.business_location || 'your area') : PH('city/region'))
  const phone = d.contact_phone || c.phone || l.phone
  const email = d.contact_email || c.email || l.email
  const address = c.address || l.address
  const currentSite = c.website || l.website
  const sel = new Set([...(d.build_type ?? []), ...(d.features ?? []), ...(d.commerce ?? []), ...(d.optimization ?? [])])
  const cut = (t: string | undefined | null, n: number) => (t ? (level >= 2 && t.length > n ? t.slice(0, n).trimEnd() + '…' : t) : '')
  const goodRating = l.google_rating != null && l.google_rating >= 4.3 && (l.review_count ?? 0) >= 5

  const pages = d.pages?.length ? d.pages : demo
    ? [{ name: 'Home', qty: 1 }]
    : [{ name: 'Home', qty: 1 }, { name: 'About', qty: 1 }, { name: 'Services', qty: 1 }, { name: 'Contact', qty: 1 }]
  const featureLines = [...sel].filter((k) => ALL_DEFS.find((x) => x.key === k && x.group !== 'build' && x.group !== 'optimization')).map((k) => `- ${labelOf(k)}`)
  const bookingLine = sel.has('booking') || sel.has('reservations')
    ? `- Booking: ${d.booking_mode === 'custom' ? 'custom booking flow (date/time selection, customer details, confirmation)' : 'embed/link a third-party booking tool ' + PH('booking provider / link')}`
    : ''

  const sec: string[] = []
  sec.push(`# Role and quality bar\nYou are a senior web designer and conversion copywriter building a website for a real local business. The result must look custom-made by a top local agency: clean, modern, fast, easy to use on a phone, and obviously about THIS business — never a generic template with swapped names.`)
  sec.push(demo
    ? `# Task\nCreate a polished one-page website preview for "${name}", a ${industry} business in ${location}. It is a free demo to show the owner what their new site could look like, so it must feel finished, local and specific to them.`
    : `# Task\nCreate a complete, professional, conversion-focused website for "${name}", a ${industry} business in ${location}.`)
  sec.push(`# Source of truth (in this order)\n1. "Real details" and "Contact information" below: use exactly as written, never change them.\n2. "About the business": the owner's own information; build the copy around it.\n3. Only where nothing is given: ${demo ? 'sensible, general content typical for this kind of business' : 'a clearly marked placeholder'}.\nIf two sources disagree, the higher one wins.`)
  const ig = industryGuide(industry)
  if (ig) sec.push(`## What works for this industry\n${ig}`)

  const services = cut(d.services_offered, 800) || (hasOverview ? `use the services named above${demo ? `; if none are named, the typical core services of a ${industry} business (no prices)` : ''}` : demo ? `the typical core services of a ${industry} business, described in general terms (no prices)` : PH('list of services'))
  sec.push(`## About the business\n${cut(l.description, 800) || (demo ? `A local ${industry} business serving ${location}.` : PH('1–2 sentence description of the business'))}\nServices: ${services}\nTarget customers: ${cut(d.target_customers, 400) || `people in and around ${location} looking for ${industry} services`}`)

  const facts: string[] = []
  if (currentSite) facts.push(`- Current website: ${currentSite} — the new site replaces it. Keep its real information (services, hours, wording that works) and fix the design, mobile layout and calls to action.`)
  if (l.gbp_url) facts.push(`- Google Business Profile: ${l.gbp_url}`)
  if (goodRating) facts.push(`- Google rating: ${l.google_rating}★ from ${l.review_count} reviews. Show this real rating as a trust badge linking to the Google profile. Do not write or quote any review text.`)
  if (l.social_links) facts.push(`- Social media: ${l.social_links} (link these in the footer)`)
  if (l.maps_url) facts.push(`- Google Maps: ${l.maps_url} (add a map or "Get directions" link)`)
  if (facts.length) sec.push(`## Real details (use exactly)\n${facts.join('\n')}`)

  sec.push(`## Website goal\n${cut(d.objectives, 600) || 'Help local customers quickly understand what the business does, trust it, and get in touch (call, message or book).'}${d.challenges ? `\nProblems to solve: ${cut(d.challenges, 400)}` : ''}`)
  sec.push(`## Pages\n${pages.map((p) => `- ${p.name}${p.qty > 1 ? ` (×${p.qty})` : ''}`).join('\n')}`)
  sec.push(`## Home page layout\n- Hero: a clear headline that says what they do and where (e.g. "${industry.charAt(0).toUpperCase() + industry.slice(1)} in ${location.split(',')[0]}"), one short supporting line, and a "Call now" button${sel.has('booking') ? ' plus a "Book now" button' : ''} visible without scrolling\n- ${goodRating ? 'Trust strip with the real Google rating' : 'Short trust strip (local, friendly, easy to reach)'}\n- Services overview as simple cards\n- Short "about us" section in a warm, human voice\n- FAQ with 4–6 questions customers in this industry really ask\n- Contact section with phone, ${email ? 'email, ' : ''}area served${address ? ', address' : ''}${l.maps_url ? ' and map' : ''}\n- Sticky "Call" button on mobile`)
  sec.push(`## Design\n- Style: ${cut(d.design_preferences, 400) || s.readdy_template_notes}\n- Color palette: ${d.colors || `choose a palette that suits a ${industry} business${demo ? '' : ` (or ${PH('brand colors')})`}`}\n- Typography: modern, highly legible sans-serif\n- Fully responsive, mobile-first; most visitors are on phones${sel.has('animations') ? '\n- Subtle, tasteful animations' : ''}${sel.has('branding') ? '\n- Custom branding elements consistent across all pages' : ''}`)
  sec.push(`## Writing style\n- Friendly, confident, plain English, like the owner talking to a neighbour\n- Short headings and short paragraphs; no buzzwords or hype\n- Speak to local customers in ${location}`)
  sec.push(`## Contact information (use exactly; do not invent)\n- Phone: ${phone || PH('phone')}\n- Email: ${email || (demo ? 'leave out' : PH('email'))}\n- Address/area: ${address || location}\n- Hours: ${d.business_hours || (hasOverview ? `use the hours in "About the business" if given, otherwise ${PH('business hours')}` : PH('business hours'))}`)
  sec.push(`## Calls to action\n- Primary CTA in every section: "Call now"${sel.has('booking') ? ' and "Book an appointment"' : ', plus the main action that fits this industry (see above)'}\n- Click-to-call phone links${email ? ' and click-to-email links' : ''}\n- Contact form with name, phone, email and message`)
  if (featureLines.length || bookingLine) sec.push(`## Functionality\n${[...featureLines.filter((f) => !/booking|reservations/i.test(f)), bookingLine].filter(Boolean).join('\n')}`)
  if (sel.has('stripe') || sel.has('paypal')) sec.push(`## Payments\n${sel.has('stripe') ? '- Stripe checkout integration\n' : ''}${sel.has('paypal') ? '- PayPal payment option\n' : ''}- Do not display fake prices; use ${PH('product/service prices')}`)
  if (d.product_count) sec.push(`## Products\nApproximately ${d.product_count} products. Use ${PH('product names, photos and prices')} — do not invent products.`)
  const opt = [
    '- Semantic HTML, one H1 per page, descriptive titles and meta descriptions',
    `- Local SEO for "${industry} in ${location}"`,
    '- AEO: clear question-and-answer content (the FAQ) that answer engines can quote',
    sel.has('structured_data') || sel.has('seo_setup') || sel.has('aeo_setup') ? '- LocalBusiness and FAQPage structured data (JSON-LD) using only real business details' : '',
    '- Accessibility: WCAG AA contrast, alt text, keyboard navigation, form labels',
    '- Performance: optimized images, lazy loading, minimal scripts',
  ].filter(Boolean)
  sec.push(`## SEO, AEO, accessibility and performance\n${opt.join('\n')}`)
  if (d.custom_functionality) sec.push(`## Custom requirements\n${cut(d.custom_functionality, 1200)}`)
  if (d.notes && level < 1) sec.push(`## Additional notes\n${cut(d.notes, 1500)}`)
  if (input.notes) sec.push(`## Extra instructions\n${cut(input.notes, level >= 1 ? 1000 : 4000)}`)
  sec.push(`## Content rules\n- Never invent testimonials, review text, certifications, awards, years in business, staff names, prices or results.\n${demo
    ? '- For anything else not given, write realistic, general content typical for this kind of business so the preview looks complete. Only use [PLACEHOLDER: …] for hours and prices.'
    : `- Where information is missing, use clearly marked placeholders like ${PH('...')}.`}\n- Images: ${d.images_by === 'client' ? 'use the customer-provided images (placeholders for now)' : `realistic, high-quality photos that fit a ${industry} business in ${location}; no fake team photos or logos of other brands`}.`)

  sec.push(`## Final check before you finish\n- The business name, phone${email ? ', email' : ''} and area are exactly as given, everywhere they appear.\n- Every button and phone number works (tel: and mailto: links).\n- It reads and works perfectly on a phone screen first.\n- Nothing is invented: no reviews, awards, years, staff names, prices or guarantees that weren't provided.\n- The page clearly answers: what do you do, where, why choose you, and how do I contact you?`)

  let out = sec.join('\n\n')
  if (level >= 3) out = out.replace(/\n{2,}/g, '\n').replace(/ {2,}/g, ' ')
  return out
}

/** Short, practical design guidance for common local-business industries (matched loosely by name). */
export function industryGuide(industry: string): string {
  const i = industry.toLowerCase()
  const g: [RegExp, string][] = [
    [/barber|salon|hair|beauty|nail|spa|lash|brow/, '- Show the style and vibe: bold photography of cuts/styles and the space\n- Services list with short descriptions; booking or "Call to book" is the main action\n- Highlight walk-ins / appointments and opening hours clearly'],
    [/restaurant|cafe|café|bakery|pizza|food|catering|bar\b|grill|diner/, '- Big appetizing food photography; menu highlights near the top\n- Hours, location/map and "Call to order" or ordering link are the main actions\n- Mention dine-in / takeout / delivery options only if known'],
    [/plumb|electric|hvac|heating|roof|contractor|handyman|construct|renovat|repair/, '- Lead with trust and speed: service area, "Call now", free estimate request\n- Services as clear cards (repairs, installs, maintenance); emergency service only if confirmed\n- Before/after style imagery placeholders; licences/insurance only if given'],
    [/clean|maid|janitor|pressure wash/, '- Fresh, bright design; residential vs commercial services clearly separated\n- "Get a free quote" form is the main action; describe what\'s included in a clean\n- Trust signals: reliability, careful with your home, local'],
    [/auto|car|mechanic|tire|detail|collision/, '- Strong, clean design; services like diagnostics, brakes, oil changes as cards\n- "Call now" and "Book a service" are the main actions; show hours and location prominently\n- Emphasize honest pricing and clear communication (without inventing guarantees)'],
    [/landscap|lawn|garden|snow|tree/, '- Outdoor photography; seasonal services (spring cleanup, mowing, snow removal) as cards\n- "Get a free quote" is the main action; list the neighbourhoods/areas served'],
    [/account|bookkeep|tax|law|legal|insurance|consult|financ|real estate|realtor/, '- Professional, calm, trustworthy design with lots of white space\n- Explain who they help and how the process works in 3 simple steps\n- "Book a consultation" is the main action; no invented credentials'],
    [/dental|dentist|clinic|physio|chiro|massage|health|medical|optom/, '- Calm, clean, reassuring design; services and new-patient info\n- "Book an appointment" and phone are the main actions; accessibility and location matter\n- No medical claims or results that weren\'t provided'],
    [/gym|fitness|yoga|martial|dance|training/, '- Energetic imagery; classes/programs as cards with who they\'re for\n- "Try a free class" or "Join" only if offered; otherwise "Contact us"'],
    [/retail|shop|store|boutique/, '- Show the products and the shop; what makes it worth visiting\n- Hours, location and directions are key; online shop only if requested'],
  ]
  return g.find(([re]) => re.test(i))?.[1] ?? ''
}

/** Build and condense until below the target length. Guarantees < 20,000 characters. */
export function buildReaddyPromptWithinLimit(input: ReaddyInput, s: AppSettings): { text: string; condensed: number } {
  for (let level = 0; level <= 3; level++) {
    const t = buildReaddyPrompt(input, s, level)
    if (t.length <= READDY_TARGET) return { text: t, condensed: level }
  }
  const t = buildReaddyPrompt(input, s, 3)
  return { text: t.slice(0, READDY_TARGET - 40) + '\n[Truncated to fit the limit]', condensed: 4 }
}

// ---------------- Mode B: external Claude / ChatGPT prompt ----------------

export function buildExternalPricingPrompt(d: ConsultationData, s: AppSettings, r: PricingResult): string {
  const bm = s.benchmarks.map((b) => `- ${b.label}: ${b.low_cents == null ? 'flexible' : `${money(b.low_cents)}–${money(b.high_cents!)}`} (${b.description})`).join('\n')
  const pk = s.packages.filter((p) => p.active).map((p) => `- ${p.name}: ${p.monthly_cents == null ? 'custom price' : `${money(p.monthly_cents)}/month`} — ${p.inclusions.join(', ')}`).join('\n')
  const comps = r.comparables.map((c) => `- ${c.category}, ${c.outcome}, final ${c.final_price_cents != null ? money(c.final_price_cents) : 'n/a'}, proposed ${c.proposed_price_cents != null ? money(c.proposed_price_cents) : 'n/a'}`).join('\n') || '- none yet'
  const req = [
    `Build type: ${(d.build_type ?? []).map(labelOf).join(', ') || 'not specified'}`,
    `Pages (${pageCountOf(d) ?? 'unknown'}): ${(d.pages ?? []).map((p) => `${p.name}×${p.qty}`).join(', ') || 'unknown'}`,
    `Features: ${(d.features ?? []).map(labelOf).join(', ') || 'none'}`,
    `Commerce: ${(d.commerce ?? []).map(labelOf).join(', ') || 'none'}${d.product_count ? ` (${d.product_count} products)` : ''}`,
    `Booking mode: ${d.booking_mode ?? 'n/a'}`,
    `Optimization: ${(d.optimization ?? []).map(labelOf).join(', ') || 'none'}`,
    `Content by: ${d.content_by ?? 'unknown'}; images by: ${d.images_by ?? 'unknown'}; revisions: ${d.revisions ?? 'unknown'}`,
    `Custom functionality: ${d.custom_functionality || 'none'}`,
    `Third-party subscriptions / paid integrations: ${[d.third_party_subscriptions, d.paid_integrations].filter(Boolean).join('; ') || 'none noted'}`,
    `Customer budget: ${d.budget_cents != null ? money(d.budget_cents) : 'not disclosed'}`,
    `Interest in monthly services: ${d.wants_monthly ?? 'unknown'}`,
    `My estimated hours: ${d.estimated_hours ?? 'not entered'}; direct expenses: ${d.direct_expenses_cents != null ? money(d.direct_expenses_cents) : 'none entered'}`,
  ].join('\n')
  return `You are my private pricing consultant for my small website development business${s.business_location ? ` in ${s.business_location}` : ''}. I build websites efficiently with AI-assisted tools (mainly ${s.site_builder_name}), so my overhead is low. I want cheap, fair, competitive development prices and I prioritize long-term monthly recurring revenue over maximizing each development fee.

## Rules
- No fixed packages, no mandatory minimum, no automatic discount, no mandatory margin.
- Do not invent local market rates. If unsure, say so.
- Distinguish third-party integrations from custom backend development. Don't double-count features.
- Potential first-year revenue = development price + expected paid months × monthly fee (assumption, not guaranteed).
- All prices in ${s.currency}.

## My internal benchmarks (private reference points, not public prices)
${bm}

## Monthly service packages (billed separately from development)
${pk}

## Internal hourly rate (private estimation tool): ${money(s.hourly_rate_cents)}/hour

## Customer
Business: ${d.business_name ?? '[unknown]'}; Industry: ${d.industry ?? '[unknown]'}; Location: ${d.location ?? '[unknown]'}
Objectives: ${d.objectives ?? '-'}
Challenges: ${d.challenges ?? '-'}

## Requirements
${req}

## My rule-based estimate (for reference)
Category: ${r.categoryLabel}; hours ${r.hours[0]}–${r.hours[1]}; competitive ${money(r.competitive)}, recommended ${money(r.recommended)}, upper ${money(r.upper)}.

## Comparable past quotes
${comps}

## Output
First, list any questions that materially change the price (max 5). Then reply with ONLY this JSON (no markdown fences):
{"category": string, "complexity": "low"|"moderate"|"high"|"very high", "hours_low": number, "hours_high": number, "competitive_price": number, "recommended_price": number, "upper_price": number, "suggested_package": string, "explanation": string, "risks": string[], "missing_information": string[], "confidence": "high"|"medium"|"low"}`
}

export const ExternalAIResponse = z.object({
  category: z.string().min(1).max(100),
  complexity: z.enum(['low', 'moderate', 'high', 'very high']),
  hours_low: z.number().min(0).max(2000),
  hours_high: z.number().min(0).max(2000),
  competitive_price: z.number().min(0).max(1_000_000),
  recommended_price: z.number().min(0).max(1_000_000),
  upper_price: z.number().min(0).max(1_000_000),
  suggested_package: z.string().max(100).optional().default(''),
  explanation: z.string().max(5000).optional().default(''),
  risks: z.array(z.string().max(1000)).max(20).optional().default([]),
  missing_information: z.array(z.string().max(1000)).max(20).optional().default([]),
  confidence: z.enum(['high', 'medium', 'low']).optional().default('medium'),
}).refine((r) => r.competitive_price <= r.recommended_price && r.recommended_price <= r.upper_price, { message: 'Prices must satisfy competitive ≤ recommended ≤ upper' })
  .refine((r) => r.hours_low <= r.hours_high, { message: 'hours_low must be ≤ hours_high' })

export type ExternalAI = z.infer<typeof ExternalAIResponse>

/** Extract and validate the JSON object from a pasted AI reply. */
export function parseExternalAI(text: string): { ok: true; data: ExternalAI } | { ok: false; error: string } {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return { ok: false, error: 'No JSON object found in the pasted text.' }
  let raw: unknown
  try { raw = JSON.parse(text.slice(start, end + 1)) } catch (e) { return { ok: false, error: 'JSON could not be parsed: ' + (e as Error).message } }
  const r = ExternalAIResponse.safeParse(raw)
  if (!r.success) return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || 'response'}: ${i.message}`).join('; ') }
  return { ok: true, data: r.data }
}
