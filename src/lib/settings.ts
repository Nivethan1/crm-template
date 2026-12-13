// Default, editable business settings. Stored as one JSON document per owner in the `settings` table.
// Changing these never rewrites existing quotes, invoices or client services: those keep snapshots.

export interface ServicePackage {
  key: string
  name: string
  monthly_cents: number | null // null = individually negotiated
  inclusions: string[]
  active: boolean
}

export interface Benchmark {
  key: string
  label: string
  low_cents: number | null // null = flexible / evaluate individually
  high_cents: number | null
  base_hours: [number, number]
  description: string
}

export interface EmailTemplate {
  key: string
  name: string
  subject: string
  body: string
}

export interface AppSettings {
  owner_name: string
  business_name: string
  business_email: string
  business_phone: string
  business_address: string
  business_website: string
  /** Where you work, e.g. "Springfield". Used in prompts; leave blank to omit. */
  business_location: string
  logo_data_url: string
  about_me: string
  email_signature: string
  payment_email: string
  payment_instructions: string
  /** ISO 4217 code, e.g. USD, EUR, GBP, CAD. */
  currency: string
  /** BCP 47 locale for number formatting, e.g. en-US, en-GB, fr-FR. */
  locale: string
  timezone: string
  date_format: string
  tax: { enabled: boolean; label: string; rate_bp: number; registration_number: string; confirmed: boolean; /** Optional revenue threshold to watch (e.g. a small-business registration limit). 0 = hidden. */ registration_threshold_cents: number }
  packages: ServicePackage[]
  benchmarks: Benchmark[]
  hourly_rate_cents: number
  expected_paid_months: number
  scoring: { website: number; industry: number; reputation: number; contactability: number; value: number; engagement: number; response: number; target_industries: string[] }
  stages: string[]
  call_scripts: { key: string; name: string; body: string }[]
  email_templates: EmailTemplate[]
  /** The AI website builder you paste generated prompts into (no API integration). */
  site_builder_name: string
  readdy_template_notes: string
  automation: {
    initial_outreach_task: boolean
    no_answer_retry_business_days: number
    /** Unanswered calls in a row before switching to email (0 = keep calling). */
    max_call_attempts: number
    demo_expiry_days: number
    demo_followup_days: number
    quote_followup_days: number
    domain_renewal_notice_days: number
    service_task_days_before: number
    overdue_invoice_tasks: boolean
    auto_recurring_drafts: boolean
  }
  targets: { daily_calls: number; daily_emails: number; weekly_consultations: number }
  quote_defaults: { validity_days: number; payment_terms: string; revision_terms: string; terms: string }
  invoice_defaults: { due_days: number; notes: string }
  numbering: { quote_prefix: string; invoice_prefix: string }
  theme: 'light' | 'dark' | 'system'
  ai: { provider: 'none' | 'claude' | 'openai'; enabled: boolean }
}

export const DEFAULT_STAGES = [
  'New Lead', 'Contact Attempted', 'Contacted', 'Interested', 'Consultation Scheduled',
  'Demo In Development', 'Demo Sent', 'Quote Sent', 'Negotiation', 'Closed Won', 'Closed Lost',
]
export const WON_STAGE = 'Closed Won'
/** Fired when the theme is chosen in Settings, so the top-bar quick toggle's override is dropped. */
export const THEME_EVENT = 'wcrm:theme-reset'
export const LOST_STAGE = 'Closed Lost'

export const DEFAULT_PACKAGES: ServicePackage[] = [
  { key: 'hosting', name: 'Hosting Only', monthly_cents: 1500, inclusions: ['Website hosting'], active: true },
  {
    key: 'essential', name: 'Essential', monthly_cents: 4900, active: true,
    inclusions: ['Website hosting', 'Basic SEO optimization', 'Basic AEO optimization', 'Monthly SEO optimization and updates', 'Monthly AEO optimization and updates'],
  },
  {
    key: 'growth', name: 'Growth', monthly_cents: 12900, active: true,
    inclusions: ['Everything in Essential', 'Advanced SEO optimization', 'Advanced AEO optimization', 'Monthly performance reporting', 'Website maintenance', 'Priority support'],
  },
  { key: 'custom', name: 'Custom', monthly_cents: null, inclusions: [], active: true },
]

export const DEFAULT_BENCHMARKS: Benchmark[] = [
  { key: 'landing', label: 'Basic landing page', low_cents: 40000, high_cents: 75000, base_hours: [4, 8], description: 'Typically one page: business info, services, contact details/form, mobile optimized.' },
  { key: 'standard', label: 'Standard business website', low_cents: 120000, high_cents: 200000, base_hours: [10, 18], description: 'Typically 3–5 pages: Home, About, Services, Contact, testimonials/gallery when available.' },
  { key: 'advanced', label: 'Advanced business website', low_cents: 280000, high_cents: 450000, base_hours: [24, 40], description: 'Multiple service pages, advanced design, custom functionality, integrations.' },
  { key: 'booking', label: 'Booking website', low_cents: 90000, high_cents: 150000, base_hours: [9, 15], description: 'Business website with appointment scheduling / booking integration.' },
  { key: 'redesign', label: 'Existing website redesign', low_cents: 90000, high_cents: 150000, base_hours: [8, 14], description: 'Modernize an existing site, improve mobile and structure, keep relevant functionality.' },
  { key: 'ecommerce', label: 'E-commerce website', low_cents: null, high_cents: null, base_hours: [20, 45], description: 'Flexible — evaluate individually. Third-party store integration ≠ custom store.' },
  { key: 'marketplace', label: 'Marketplace website', low_cents: null, high_cents: null, base_hours: [60, 150], description: 'Flexible — accounts, multiple sellers, transactions, admin, security.' },
  { key: 'webapp', label: 'Custom web application', low_cents: null, high_cents: null, base_hours: [40, 120], description: 'Flexible — evaluate individually.' },
  { key: 'other', label: 'Other custom website', low_cents: null, high_cents: null, base_hours: [10, 24], description: 'Flexible — evaluate individually.' },
]

const T = (key: string, name: string, subject: string, body: string): EmailTemplate => ({ key, name, subject, body })

export const DEFAULT_EMAIL_TEMPLATES: EmailTemplate[] = [
  T('cold_intro', 'Initial cold outreach', 'Quick idea for {{business_name}}',
    `Hi {{contact_first_name}},\n\nI'm {{owner_name}}{{about_me_clause}}. I was looking up {{industry_plural}} in {{location}} and came across {{business_name}}. {{review_line}}\n\n{{website_observation}}\n\nI make simple, mobile-friendly sites that help people find you on Google, see what you offer and call or book in one tap. If you're curious, I'd be happy to put together a free preview of what a site for {{business_name}} could look like. No cost and no pressure.\n\nWould that be worth a look?\n\n{{signature}}\n\n{{unsubscribe_line}}`),
  T('demo_present', 'Free demonstration presentation', 'I made a website preview for {{business_name}}',
    `Hi {{contact_first_name}},\n\nI put together a quick website preview for {{business_name}} to show what a new site could look like:\n\n{{demo_url}}\n\nIt's a first draft, so if you like the direction I can swap in your own photos, services and colours. And if it's not for you, no worries at all. I'd still love to hear what you think.\n\n{{demo_deadline_line}}\n\n{{signature}}\n\n{{unsubscribe_line}}`),
  T('followup_7', 'Seven-day follow-up', 'Did you get a chance to look?',
    `Hi {{contact_first_name}},\n\nJust following up on the website preview I made for {{business_name}}:\n\n{{demo_url}}\n\nI know things get busy. If anything feels off (colours, wording, layout), tell me and I'll change it.\n\n{{demo_deadline_line}}\n\n{{signature}}\n\n{{unsubscribe_line}}`),
  T('demo_final', 'Final demo reminder', 'Your website preview comes down {{demo_expiry_date}}',
    `Hi {{contact_first_name}},\n\nQuick heads-up: the preview I made for {{business_name}} comes down on {{demo_expiry_date}}.\n\n{{demo_url}}\n\nIf you'd like to keep it and make it your real website, just reply and we'll figure out the details together. If not, no hard feelings, and thanks for taking a look.\n\n{{signature}}\n\n{{unsubscribe_line}}`),
  T('post_call', 'Post-call follow-up', 'Thanks for the chat, {{contact_first_name}}',
    `Hi {{contact_first_name}},\n\nThanks for taking the time to talk today. It was great hearing about {{business_name}}.\n\nAs we discussed, {{next_step}}.\n\nIf anything comes up before then, just reply here or give me a call.\n\n{{signature}}`),
  T('consult_confirm', 'Consultation confirmation', 'Our website chat on {{meeting_time}}',
    `Hi {{contact_first_name}},\n\nLooking forward to our chat on {{meeting_time}} about a website for {{business_name}}.\n\nIf you get a minute beforehand, it helps to think about:\n- what you want customers to do on the site (call, book, visit, order)\n- any pages you know you want\n- your logo and a few photos, if you have them\n\nNothing formal needed. A rough idea is plenty.\n\n{{signature}}`),
  T('meeting_confirm', 'Meeting confirmation', 'See you {{meeting_time}}',
    `Hi {{contact_first_name}},\n\nJust confirming we're meeting on {{meeting_time}}. If anything changes, let me know.\n\nSee you then!\n\n{{signature}}`),
  T('quote_present', 'Quote presentation', 'Your website proposal for {{business_name}}',
    `Hi {{contact_first_name}},\n\nThanks again for chatting with me. Here's the proposal for {{business_name}}'s website, based on what we talked about:\n\n{{quote_summary}}\n\nThe one-time website price and the optional monthly plan are listed separately, so you can choose what makes sense for you. Happy to go through it on a quick call or change anything that doesn't fit.\n\n{{signature}}`),
  T('negotiation', 'Negotiation follow-up', 'Re: your website proposal',
    `Hi {{contact_first_name}},\n\nThanks for getting back to me about the proposal. {{next_step}}\n\nLet me know what works for you. I want this to make sense for {{business_name}}.\n\n{{signature}}`),
  T('onboarding', 'Client onboarding', 'Excited to get started, {{contact_first_name}}!',
    `Hi {{contact_first_name}},\n\nThank you for choosing me to build {{business_name}}'s new website. I'm really excited to get started.\n\nHere's what happens next:\n1. Send me your logo, any photos you'd like to use and a few lines about your services. Rough notes are fine, I'll help with the wording.\n2. I'll put together a first version for you to look at.\n3. We'll tweak it together until you're happy, then launch.\n\n{{signature}}`),
  T('completion', 'Website completion', "{{business_name}}'s new website is live!",
    `Hi {{contact_first_name}},\n\nIt's officially live: {{client_website}}\n\nThanks so much for trusting me with this. It's been great working with you. Have a look on your phone too, and if anything needs a tweak, just let me know.\n\nOne small favour: if you're happy with it, a quick Google review or passing my name along to another business owner would mean a lot.\n\n{{signature}}`),
  T('invoice_send', 'Invoice', 'Invoice {{invoice_number}} from {{owner_name}}',
    `Hi {{contact_first_name}},\n\nI've attached invoice {{invoice_number}} for {{invoice_balance}}, due {{invoice_due_date}}.\n\n{{payment_instructions}}\n\nIf you have any questions about it, just reply here. Thanks again for working with me!\n\n{{signature}}`),
  T('invoice_reminder', 'Invoice reminder', 'Quick reminder: invoice {{invoice_number}}',
    `Hi {{contact_first_name}},\n\nJust a friendly reminder that invoice {{invoice_number}} for {{invoice_balance}} was due on {{invoice_due_date}}.\n\n{{payment_instructions}}\n\nIf you've already sent it, thank you, and please ignore this. If anything on the invoice doesn't look right, just let me know.\n\n{{signature}}`),
  T('invoice_reminder_2', 'Payment reminder (second)', 'Following up: invoice {{invoice_number}}',
    `Hi {{contact_first_name}},\n\nI'm following up on invoice {{invoice_number}} for {{invoice_balance}}, which was due on {{invoice_due_date}}. I haven't seen the payment come through yet.\n\n{{payment_instructions}}\n\nCould you let me know when you're able to send it? If something has come up, or you'd like to split it into a couple of payments, just tell me and we'll work something out.\n\n{{signature}}`),
  T('invoice_final', 'Final payment notice', 'Final notice: invoice {{invoice_number}}',
    `Hi {{contact_first_name}},\n\nI've reached out a few times about invoice {{invoice_number}} for {{invoice_balance}}, which was due on {{invoice_due_date}}, and I haven't been able to reach you.\n\nPlease send the payment by {{invoice_final_date}}. If I don't hear from you by then, I'll have to pause any ongoing work and monthly services for {{business_name}} until it's settled.\n\n{{payment_instructions}}\n\nI'd much rather sort this out together, so if there's a problem with the invoice or the timing, please reply or give me a call.\n\n{{signature}}`),
  T('general', 'General correspondence', '',
    `Hi {{contact_first_name}},\n\n\n\n{{signature}}`),
]

export const DEFAULT_SETTINGS: AppSettings = {
  owner_name: '',
  business_name: '',
  business_email: '',
  business_phone: '',
  business_address: '',
  business_website: '',
  business_location: '',
  logo_data_url: '',
  about_me: 'a freelance web developer who builds websites for local businesses',
  email_signature: 'Thanks!',
  payment_email: '',
  payment_instructions: 'Payment by bank transfer to {{payment_email}}. Please include the invoice number as the reference.',
  currency: 'USD',
  locale: 'en-US',
  timezone: 'UTC',
  date_format: 'MMM d, yyyy',
  tax: { enabled: false, label: 'Sales tax', rate_bp: 0, registration_number: '', confirmed: false, registration_threshold_cents: 0 },
  packages: DEFAULT_PACKAGES,
  benchmarks: DEFAULT_BENCHMARKS,
  hourly_rate_cents: 6000,
  expected_paid_months: 12,
  scoring: {
    website: 30, industry: 20, reputation: 10, contactability: 10, value: 10, engagement: 10, response: 10,
    target_industries: ['automotive', 'accounting', 'cleaning', 'handyman', 'landscaping', 'contractor', 'plumbing', 'electrical', 'restaurant', 'barber', 'professional services', 'retail', 'local services'],
  },
  stages: DEFAULT_STAGES,
  call_scripts: [
    { key: 'opener', name: 'Cold call opener', body: `{{call_greeting}} My name's {{owner_name}}, I'm {{about_me}}. I'll be quick, I promise.\n\n{{review_line}}\n\n{{call_pitch}}\n\nThe ask: "Would you be open to me putting together a free preview of a new site for you? No cost and no commitment. If you don't like it, no hard feelings."\n\n• If yes: "Awesome! What's the best email to send it to? And what do you most want customers to see: your services, prices, booking?" → log the call as Interested and plan a demo.\n• If "not right now": "No problem at all. Would it be okay if I sent you a quick email so you have my info?" → log the outcome and the email they gave you.\n\nTips: smile while you talk (it comes through), slow down, and pause after the question. Let them answer.` },
    { key: 'voicemail', name: 'Voicemail', body: `Hi {{contact_first_name}}, this is {{owner_name}}. I'm {{about_me}}.\n\nI had a quick idea for {{business_name}} and wanted to run it by you. No pressure at all.\n\nYou can reach me at {{business_phone}}. Again, that's {{business_phone}}.\n\nThanks, and have a great day!\n\nTips: keep it under 30 seconds, say your number slowly, and send a short email the same day so they can put a name to the voice.` },
    { key: 'gatekeeper', name: 'Gatekeeper', body: `Hi! My name's {{owner_name}}, I'm {{about_me}}. Who would be the best person to talk to about {{business_name}}'s website?\n\n• If they're busy or out: "No worries! When's usually a good time to catch them? And could I get their name?" → log as Callback with that time and add the name to the lead.\n• If "what's it about?": "I make free website previews for local businesses, and I just wanted to see if they'd like one. It only takes a couple of minutes."\n• If "send an email": "Sure! What's the best address to use?"\n\nBe friendly with whoever answers. They often decide whether the owner hears about you.` },
    { key: 'objections', name: 'Common objections', body: `"Not interested."\n→ "Totally fair. Can I ask, is it because you're happy with how customers find you now, or is it just not the right time?" If it's timing: "Would it be okay if I checked back in a couple of months?"\n\n"How much does it cost?"\n→ "It really depends on what you need, so I don't want to throw out a random number. The preview is free, and before anything starts you'll get a clear price, no surprises."\n\n"We already have a website."\n→ "Nice! How's it working for you? Do you get calls or bookings from it?" If they're unsure: "I'd be happy to take a quick look and send you a couple of free ideas."\n\n"Word of mouth / Facebook is enough for us."\n→ "That's great, it means people like what you do. A simple site just helps the people who hear about you find your number, hours and reviews quickly, especially on their phone."\n\n"Just send me an email."\n→ "Sure! What's the best email? I'll keep it short." → add the email to the lead and note that they asked for it.\n\n"I'm busy right now."\n→ "No problem! When's a better time, later today or tomorrow?" → log as Callback.\n\n"Take me off your list."\n→ "Of course, sorry to bother you. Have a great day." → mark the lead Do not contact right away.` },
  ],
  email_templates: DEFAULT_EMAIL_TEMPLATES,
  site_builder_name: 'your AI website builder',
  readdy_template_notes: 'Modern, clean, trustworthy design. Mobile-first. Fast loading. Clear calls to action.',
  automation: {
    initial_outreach_task: true,
    no_answer_retry_business_days: 2,
    max_call_attempts: 3,
    demo_expiry_days: 14,
    demo_followup_days: 7,
    quote_followup_days: 4,
    domain_renewal_notice_days: 30,
    service_task_days_before: 3,
    overdue_invoice_tasks: true,
    auto_recurring_drafts: true,
  },
  targets: { daily_calls: 20, daily_emails: 10, weekly_consultations: 2 },
  quote_defaults: {
    validity_days: 14,
    payment_terms: 'Payment terms as agreed.',
    revision_terms: 'Revisions as agreed.',
    terms: 'Monthly services are billed separately from website development and can be changed or cancelled as agreed. Third-party costs (if any) are listed separately. No specific search ranking or traffic results are guaranteed.',
  },
  invoice_defaults: { due_days: 14, notes: 'Thank you for your business!' },
  numbering: { quote_prefix: 'Q-', invoice_prefix: 'INV-' },
  theme: 'system',
  ai: { provider: 'none', enabled: false },
}

/** Merge stored settings with defaults so newly added settings keys always exist. */
export function withDefaults(stored: Partial<AppSettings> | null | undefined): AppSettings {
  const s = stored ?? {}
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    tax: { ...DEFAULT_SETTINGS.tax, ...(s.tax ?? {}) },
    scoring: { ...DEFAULT_SETTINGS.scoring, ...(s.scoring ?? {}) },
    automation: { ...DEFAULT_SETTINGS.automation, ...(s.automation ?? {}) },
    targets: { ...DEFAULT_SETTINGS.targets, ...(s.targets ?? {}) },
    quote_defaults: { ...DEFAULT_SETTINGS.quote_defaults, ...(s.quote_defaults ?? {}) },
    invoice_defaults: { ...DEFAULT_SETTINGS.invoice_defaults, ...(s.invoice_defaults ?? {}) },
    numbering: { ...DEFAULT_SETTINGS.numbering, ...(s.numbering ?? {}) },
    ai: { ...DEFAULT_SETTINGS.ai, ...(s.ai ?? {}) },
    // Keep the owner's edited scripts/templates, and add any new default ones they don't have yet.
    call_scripts: withMissing(s.call_scripts, DEFAULT_SETTINGS.call_scripts),
    email_templates: withMissing(s.email_templates, DEFAULT_SETTINGS.email_templates),
  }
}

function withMissing<T extends { key: string }>(stored: T[] | undefined, defaults: T[]): T[] {
  if (!stored) return defaults
  const have = new Set(stored.map((x) => x.key))
  return [...stored, ...defaults.filter((d) => !have.has(d.key))]
}

export function packageByKey(s: AppSettings, key: string | null | undefined) {
  return s.packages.find((p) => p.key === key) ?? null
}
