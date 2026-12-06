// Consultation option catalogue. `hours` = extra internal effort range when the feature is NOT
// already included in the identified category's baseline (prevents double-counting).
// `backend` = needs custom server/database work (vs. an external third-party integration).

export interface FeatureDef {
  key: string
  label: string
  group: 'build' | 'feature' | 'commerce' | 'optimization'
  hours: [number, number]
  backend?: boolean
  thirdParty?: string // likely third-party cost/subscription note
  includedIn?: string[] // benchmark keys that already include it
}

const ALL_SITES = ['landing', 'standard', 'advanced', 'booking', 'redesign', 'ecommerce', 'marketplace', 'webapp', 'other']
const MULTI = ['standard', 'advanced', 'booking', 'redesign', 'ecommerce', 'marketplace', 'webapp']

export const BUILD_TYPES: FeatureDef[] = [
  { key: 'custom_dev', label: 'Custom website development', group: 'build', hours: [0, 0] },
  { key: 'landing', label: 'Landing page', group: 'build', hours: [0, 0] },
  { key: 'one_page', label: 'One-page professional website', group: 'build', hours: [0, 0] },
  { key: 'multi_page', label: 'Multi-page professional website', group: 'build', hours: [0, 0] },
  { key: 'redesign', label: 'Existing website redesign', group: 'build', hours: [0, 0] },
  { key: 'mobile', label: 'Mobile optimization', group: 'build', hours: [0, 0], includedIn: ALL_SITES },
  { key: 'responsive', label: 'Responsive design', group: 'build', hours: [0, 0], includedIn: ALL_SITES },
  { key: 'branding', label: 'Custom branding', group: 'build', hours: [2, 4] },
  { key: 'custom_visual', label: 'Custom visual design', group: 'build', hours: [2, 5], includedIn: ['advanced'] },
  { key: 'animations', label: 'Custom animations', group: 'build', hours: [1, 3], includedIn: ['advanced'] },
]

export const PAGE_OPTIONS = [
  'Home', 'About', 'Services', 'Individual service pages', 'Contact', 'Gallery', 'Portfolio', 'Testimonials', 'FAQ',
  'Blog', 'Pricing', 'Team', 'Careers', 'Privacy policy', 'Terms and conditions',
]

export const FEATURES: FeatureDef[] = [
  { key: 'contact_form', label: 'Contact forms', group: 'feature', hours: [0.5, 1], includedIn: ALL_SITES },
  { key: 'lead_form', label: 'Lead capture forms', group: 'feature', hours: [0.5, 1.5], includedIn: ['advanced'] },
  { key: 'click_call', label: 'Click-to-call', group: 'feature', hours: [0, 0.25], includedIn: ALL_SITES },
  { key: 'click_email', label: 'Click-to-email', group: 'feature', hours: [0, 0.25], includedIn: ALL_SITES },
  { key: 'maps', label: 'Google Maps', group: 'feature', hours: [0.25, 0.5], includedIn: MULTI },
  { key: 'social', label: 'Social media integration', group: 'feature', hours: [0.25, 1], includedIn: MULTI },
  { key: 'reviews', label: 'Customer reviews', group: 'feature', hours: [0.5, 1.5], includedIn: ['standard', 'advanced'] },
  { key: 'booking', label: 'Appointment booking', group: 'feature', hours: [2, 4], includedIn: ['booking'], thirdParty: 'Booking tool subscription may apply (e.g. Calendly/Square — verify current pricing)' },
  { key: 'reservations', label: 'Online reservations', group: 'feature', hours: [2, 4], includedIn: ['booking'], thirdParty: 'Reservation platform fees may apply' },
  { key: 'quote_form', label: 'Quote request forms', group: 'feature', hours: [0.5, 1.5], includedIn: ['advanced'] },
  { key: 'newsletter', label: 'Newsletter signup', group: 'feature', hours: [0.5, 1.5], thirdParty: 'Email marketing tool (free tiers exist)' },
  { key: 'accounts', label: 'Customer accounts', group: 'feature', hours: [8, 20], backend: true, includedIn: ['webapp', 'marketplace'] },
  { key: 'auth', label: 'Authentication', group: 'feature', hours: [4, 10], backend: true, includedIn: ['webapp', 'marketplace'] },
  { key: 'customer_dash', label: 'Customer dashboards', group: 'feature', hours: [8, 20], backend: true, includedIn: ['webapp'] },
  { key: 'admin_dash', label: 'Administrative dashboards', group: 'feature', hours: [8, 20], backend: true, includedIn: ['webapp', 'marketplace'] },
  { key: 'database', label: 'Database functionality', group: 'feature', hours: [6, 16], backend: true, includedIn: ['webapp', 'marketplace'] },
  { key: 'uploads', label: 'File uploads', group: 'feature', hours: [2, 6], backend: true },
  { key: 'multilingual', label: 'Multilingual support', group: 'feature', hours: [3, 8] },
  { key: 'chatbot', label: 'AI chatbot', group: 'feature', hours: [2, 5], thirdParty: 'AI chatbot service/API usage may be billed monthly' },
  { key: 'integrations', label: 'Custom integrations', group: 'feature', hours: [4, 12], backend: true },
]

export const COMMERCE: FeatureDef[] = [
  { key: 'store_3p', label: 'Online store (third-party integration, e.g. Shopify/Square buy buttons)', group: 'commerce', hours: [3, 8], thirdParty: 'Store platform subscription/fees' },
  { key: 'catalogue', label: 'Product catalogue', group: 'commerce', hours: [2, 6], includedIn: ['ecommerce', 'marketplace'] },
  { key: 'product_mgmt', label: 'Product management', group: 'commerce', hours: [4, 10], backend: true, includedIn: ['ecommerce', 'marketplace'] },
  { key: 'cart', label: 'Shopping cart', group: 'commerce', hours: [4, 10], backend: true, includedIn: ['ecommerce', 'marketplace'] },
  { key: 'checkout', label: 'Checkout', group: 'commerce', hours: [4, 10], backend: true, includedIn: ['ecommerce', 'marketplace'] },
  { key: 'stripe', label: 'Stripe payments', group: 'commerce', hours: [3, 8], thirdParty: 'Stripe per-transaction fees (paid by the customer business)' },
  { key: 'paypal', label: 'PayPal payments', group: 'commerce', hours: [2, 6], thirdParty: 'PayPal per-transaction fees' },
  { key: 'inventory', label: 'Inventory management', group: 'commerce', hours: [6, 14], backend: true },
  { key: 'orders', label: 'Order management', group: 'commerce', hours: [6, 14], backend: true },
  { key: 'shipping', label: 'Shipping functionality', group: 'commerce', hours: [3, 10] },
  { key: 'digital', label: 'Digital products', group: 'commerce', hours: [3, 8] },
  { key: 'listings', label: 'Marketplace listings', group: 'commerce', hours: [8, 20], backend: true, includedIn: ['marketplace'] },
  { key: 'buyer_accounts', label: 'Buyer accounts', group: 'commerce', hours: [6, 14], backend: true, includedIn: ['marketplace'] },
  { key: 'seller_accounts', label: 'Seller accounts', group: 'commerce', hours: [8, 20], backend: true, includedIn: ['marketplace'] },
  { key: 'vendor_mgmt', label: 'Vendor management', group: 'commerce', hours: [8, 20], backend: true, includedIn: ['marketplace'] },
  { key: 'c2c', label: 'Customer-to-customer transactions', group: 'commerce', hours: [15, 40], backend: true, includedIn: ['marketplace'] },
  { key: 'custom_payments', label: 'Custom payment requirements', group: 'commerce', hours: [6, 20], backend: true },
]

export const OPTIMIZATION: FeatureDef[] = [
  { key: 'seo_setup', label: 'Initial SEO setup', group: 'optimization', hours: [1, 2] },
  { key: 'aeo_setup', label: 'Initial AEO setup', group: 'optimization', hours: [1, 2] },
  { key: 'metadata', label: 'Metadata optimization', group: 'optimization', hours: [0.5, 1] },
  { key: 'performance', label: 'Website performance optimization', group: 'optimization', hours: [1, 2] },
  { key: 'structured_data', label: 'Structured data', group: 'optimization', hours: [0.5, 1.5] },
  { key: 'indexing', label: 'Search engine indexing configuration', group: 'optimization', hours: [0.5, 1] },
  { key: 'analytics', label: 'Google Analytics', group: 'optimization', hours: [0.25, 0.75] },
  { key: 'search_console', label: 'Google Search Console', group: 'optimization', hours: [0.25, 0.75] },
  { key: 'gbp', label: 'Google Business Profile optimization', group: 'optimization', hours: [1, 2] },
  { key: 'a11y', label: 'Accessibility improvements', group: 'optimization', hours: [1, 3] },
]

export const ALL_DEFS: FeatureDef[] = [...BUILD_TYPES, ...FEATURES, ...COMMERCE, ...OPTIMIZATION]
export const defByKey = (k: string) => ALL_DEFS.find((d) => d.key === k)
export const labelOf = (k: string) => defByKey(k)?.label ?? k

export const CALL_OUTCOMES = [
  { key: 'no_answer', label: 'No answer', reached: false },
  { key: 'voicemail', label: 'Voicemail left', reached: false },
  { key: 'wrong_number', label: 'Wrong number', reached: false },
  { key: 'gatekeeper', label: 'Receptionist or gatekeeper', reached: true },
  { key: 'dm_unavailable', label: 'Decision-maker unavailable', reached: true },
  { key: 'spoke_dm', label: 'Spoke to decision-maker', reached: true, dm: true },
  { key: 'interested', label: 'Interested', reached: true, dm: true, interested: true },
  { key: 'not_interested', label: 'Not interested', reached: true, dm: true },
  { key: 'callback', label: 'Callback requested', reached: true },
  { key: 'consultation', label: 'Consultation scheduled', reached: true, dm: true, interested: true, meeting: true },
  { key: 'meeting', label: 'Meeting booked', reached: true, dm: true, interested: true, meeting: true },
  { key: 'dnc', label: 'Do not contact', reached: true },
  { key: 'closed', label: 'Deal closed', reached: true, dm: true, interested: true, meeting: true, won: true },
] as const

export const WEBSITE_CONDITIONS = [
  { key: 'none', label: 'No website' },
  { key: 'outdated', label: 'Outdated website' },
  { key: 'poor', label: 'Poor website' },
  { key: 'needs_improvement', label: 'Needs improvement' },
  { key: 'good', label: 'Good website' },
  { key: 'unknown', label: 'Unknown' },
] as const

export const TASK_TYPES = [
  'Cold call', 'Email', 'Follow-up', 'Consultation', 'Website demonstration', 'Client meeting', 'Website development',
  'Website revision', 'Invoice reminder', 'Domain renewal', 'Hosting renewal', 'SEO maintenance', 'AEO maintenance', 'General task',
]

export const EVENT_TYPES = [
  'Cold call', 'Follow-up', 'Client consultation', 'Client meeting', 'Demo presentation', 'Project deadline', 'Invoice due date',
  'Domain renewal', 'Website maintenance', 'SEO review', 'AEO review', 'General event',
]

export const EXPENSE_CATEGORIES = [
  'Website builder and development tools', 'AI subscriptions', 'Hosting', 'Domains', 'Software', 'Advertising', 'Marketing',
  'Transportation', 'Office expenses', 'Professional services', 'Third-party integrations', 'Other',
]

export const REVENUE_CATEGORIES = [
  'Website development', 'Website hosting', 'SEO', 'AEO', 'Website maintenance', 'Domain registration', 'Domain management',
  'Digital marketing', 'Custom development', 'Other revenue',
]

export const DEMO_STATUSES = [
  { key: 'not_required', label: 'Not required' }, { key: 'planned', label: 'Planned' }, { key: 'in_development', label: 'In development' },
  { key: 'ready', label: 'Ready' }, { key: 'sent', label: 'Sent' }, { key: 'feedback', label: 'Feedback received' },
  { key: 'accepted', label: 'Accepted' }, { key: 'declined', label: 'Declined' }, { key: 'expired', label: 'Expired' },
] as const

/** Anti-spam contact basis for a lead, modelled on CASL (adapt the wording to your jurisdiction) (stored in leads.consent_basis). `phone_only` means no commercial email. */
export const CONSENT_BASES = [
  { key: 'express', short: 'Express consent', label: 'Express consent obtained' },
  { key: 'implied_published', short: 'Implied — published address', label: 'Implied — conspicuously published address, relevant to their business, no "no solicitation" notice' },
  { key: 'implied_inquiry', short: 'Implied — recent inquiry', label: 'Implied — inquiry/application in last 6 months' },
  { key: 'implied_business', short: 'Implied — existing customer', label: 'Implied — existing business relationship (2 years)' },
  { key: 'referral', short: 'Referral', label: 'Referral (one message, referrer named)' },
  { key: 'phone_only', short: 'Phone only', label: 'Phone only — no commercial email' },
] as const
