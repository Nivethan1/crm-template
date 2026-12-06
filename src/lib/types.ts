import type { LineItem } from './money'

export interface Base {
  id: string
  created_at: string
  updated_at: string
}

export type WebsiteCondition = 'none' | 'outdated' | 'poor' | 'needs_improvement' | 'good' | 'unknown'
export type Priority = 'low' | 'medium' | 'high'

export interface Lead extends Base {
  business_name: string
  industry: string | null
  description: string | null
  location: string | null
  address: string | null
  contact_name: string | null
  contact_position: string | null
  phone: string | null
  email: string | null
  secondary_contact: string | null
  website: string | null
  maps_url: string | null
  gbp_url: string | null
  google_rating: number | null
  review_count: number | null
  social_links: string | null
  source: string | null
  website_condition: WebsiteCondition
  opportunities: string | null
  seo_opportunities: string | null
  aeo_opportunities: string | null
  priority: Priority
  score_override: number | null
  estimated_value_cents: number | null
  potential_mrr_cents: number | null
  stage: string
  last_contacted_at: string | null
  next_follow_up: string | null
  notes: string | null
  tags: string[]
  do_not_contact: boolean
  unsubscribed: boolean
  consent_basis: string | null
  archived_at: string | null
  client_id: string | null
  lost_reason: string | null
}

export type ClientStatus = 'onboarding' | 'active' | 'paused' | 'completed' | 'inactive' | 'cancelled'
export interface Client extends Base {
  lead_id: string | null
  business_name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  website: string | null
  acquired_on: string | null
  status: ClientStatus
  payment_terms: string | null
  contract_notes: string | null
  hosting_notes: string | null
  notes: string | null
  archived_at: string | null
}

export type ActivityKind = 'call' | 'email_sent' | 'email_received' | 'note' | 'stage_change' | 'meeting' | 'system'
export interface Activity extends Base {
  lead_id: string | null
  client_id: string | null
  kind: ActivityKind
  outcome: string | null
  duration_min: number | null
  subject: string | null
  body: string | null
  occurred_at: string
}

export type TaskStatus = 'open' | 'done' | 'dismissed' | 'cancelled'
export interface Task extends Base {
  lead_id: string | null
  client_id: string | null
  type: string
  title: string
  due_date: string | null
  due_time: string | null
  priority: Priority
  status: TaskStatus
  notes: string | null
  completed_at: string | null
  dedupe_key: string | null
}

export interface CalEvent extends Base {
  title: string
  type: string
  starts_at: string
  ends_at: string | null
  all_day: boolean
  lead_id: string | null
  client_id: string | null
  location: string | null
  notes: string | null
  google_event_id: string | null
}

export type DemoStatus = 'not_required' | 'planned' | 'in_development' | 'ready' | 'sent' | 'feedback' | 'accepted' | 'declined' | 'expired'
export interface Demo extends Base {
  lead_id: string
  status: DemoStatus
  readdy_url: string | null
  demo_url: string | null
  created_on: string | null
  sent_on: string | null
  expires_on: string | null
  feedback: string | null
  consultation_id: string | null
  proposed_price_cents: number | null
  proposed_package: string | null
  notes: string | null
}

export interface Consultation extends Base {
  lead_id: string | null
  client_id: string | null
  status: 'draft' | 'complete'
  data: ConsultationData
}

export interface ConsultationData {
  business_name?: string
  contact_name?: string
  industry?: string
  location?: string
  existing_website?: string
  challenges?: string
  objectives?: string
  target_customers?: string
  budget_cents?: number | null
  launch_date?: string
  notes?: string
  build_type?: string[]
  pages?: { name: string; qty: number }[]
  page_count_known?: boolean
  features?: string[]
  commerce?: string[]
  product_count?: number | null
  booking_mode?: 'third_party' | 'custom' | 'unknown'
  optimization?: string[]
  content_by?: 'client' | 'me' | 'shared' | 'unknown'
  images_by?: 'client' | 'me' | 'stock' | 'unknown'
  revisions?: 'light' | 'normal' | 'heavy' | 'unknown'
  custom_functionality?: string
  third_party_subscriptions?: string
  paid_integrations?: string
  estimated_hours?: number | null
  direct_expenses_cents?: number | null
  wants_monthly?: 'yes' | 'no' | 'maybe' | 'unknown'
  design_preferences?: string
  colors?: string
  services_offered?: string
  contact_phone?: string
  contact_email?: string
  business_hours?: string
}

export interface PricingRecord extends Base {
  consultation_id: string | null
  lead_id: string | null
  client_id: string | null
  source: 'rules' | 'external_ai' | 'manual'
  category: string | null
  features: string[]
  recommendation: any
  proposed_price_cents: number | null
  counteroffer_cents: number | null
  final_price_cents: number | null
  outcome: 'pending' | 'accepted' | 'rejected'
  package_key: string | null
  actual_hours: number | null
  actual_expenses_cents: number | null
  notes: string | null
  reason: string | null
}

export const PROJECT_STAGES = ['Consultation', 'Requirements', 'Design', 'Development', 'Client Review', 'Revisions', 'Approved', 'Published', 'Maintenance'] as const
export interface Project extends Base {
  client_id: string
  consultation_id: string | null
  title: string
  stage: string
  scope: string | null
  price_cents: number | null
  deadline: string | null
  readdy_url: string | null
  live_url: string | null
  requirements: string | null
  revision_notes: string | null
  revision_terms: string | null
  actual_hours: number | null
  expenses_cents: number | null
  checklist: { label: string; done: boolean }[]
  launched_on: string | null
}

export type BillingFrequency = 'monthly' | 'quarterly' | 'annual'
export interface ClientService extends Base {
  client_id: string
  package_key: string
  name: string
  inclusions: string[]
  monthly_price_cents: number
  billing_frequency: BillingFrequency
  start_date: string
  next_billing_date: string | null
  status: 'active' | 'paused' | 'cancelled'
  cancelled_on: string | null
  commitment_months: number | null
  notes: string | null
}

export interface Domain extends Base {
  client_id: string
  domain: string
  provider: string | null
  ownership: 'client' | 'agency'
  renewal_date: string | null
  renewal_cost_cents: number | null
  billed_amount_cents: number | null
  responsibility: string | null
  notes: string | null
}

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'expired'
export interface Recipient {
  business_name: string
  contact_name?: string | null
  email?: string | null
  phone?: string | null
  address?: string | null
}
export interface Quote extends Base {
  number: string
  lead_id: string | null
  client_id: string | null
  pricing_record_id: string | null
  title: string
  issue_date: string
  expiry_date: string | null
  status: QuoteStatus
  scope: string | null
  items: LineItem[]
  discount_cents: number
  tax_rate_bp: number
  tax_label: string | null
  payment_terms: string | null
  revision_terms: string | null
  delivery_estimate: string | null
  terms: string | null
  recipient: Recipient
  accepted_on: string | null
}

export type InvoiceStatus = 'draft' | 'sent' | 'void'
export interface Invoice extends Base {
  number: string
  client_id: string | null
  quote_id: string | null
  client_service_id: string | null
  period_start: string | null
  issue_date: string
  due_date: string | null
  status: InvoiceStatus
  items: LineItem[]
  discount_cents: number
  tax_rate_bp: number
  tax_label: string | null
  notes: string | null
  payment_instructions: string | null
  recipient: Recipient
  void_reason: string | null
}

export interface Payment extends Base {
  invoice_id: string
  client_id: string | null
  amount_cents: number
  paid_on: string
  method: 'etransfer' | 'bank_transfer' | 'cash' | 'credit_card' | 'other'
  reference: string | null
  notes: string | null
}

export interface Expense extends Base {
  date: string
  vendor: string | null
  category: string
  description: string | null
  amount_cents: number
  tax_cents: number | null
  method: string | null
  client_id: string | null
  project_id: string | null
  receipt_path: string | null
  recurring: boolean
  notes: string | null
}

export interface GeneratedContent extends Base {
  kind: 'email' | 'readdy_prompt' | 'ai_prompt' | 'ai_response'
  lead_id: string | null
  client_id: string | null
  title: string | null
  content: string
  meta: any
}

export interface SettingsRow extends Base {
  data: import('./settings').AppSettings
}

export type TableName =
  | 'leads' | 'clients' | 'activities' | 'tasks' | 'events' | 'demos' | 'consultations'
  | 'pricing_records' | 'projects' | 'client_services' | 'domains' | 'quotes' | 'invoices'
  | 'payments' | 'expenses' | 'generated_content' | 'settings'

export interface RowMap {
  leads: Lead; clients: Client; activities: Activity; tasks: Task; events: CalEvent; demos: Demo
  consultations: Consultation; pricing_records: PricingRecord; projects: Project
  client_services: ClientService; domains: Domain; quotes: Quote; invoices: Invoice
  payments: Payment; expenses: Expense; generated_content: GeneratedContent; settings: SettingsRow
}
