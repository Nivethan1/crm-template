# Configuration

Almost everything is configured inside the app, in **Settings**. Settings are stored as one JSON document (the
`settings` table, or `localStorage` in Demo Mode). Defaults live in `src/lib/settings.ts`.

Changing settings never rewrites history. Quotes, invoices and client services keep a snapshot of the terms they were
created with.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | No | Your Supabase project URL. Missing or a placeholder → Demo Mode |
| `VITE_SUPABASE_ANON_KEY` | No | The anon / publishable key. Needs the URL as well |

These are the only variables. They are bundled into the browser code, so they must never hold a secret.

## In-app settings

| Tab | What you can change |
|---|---|
| Business | Your name, business name, email, phone, postal address, website, city/region, time zone (any IANA name, e.g. `Europe/London`), date format, logo, email signature, theme |
| Payments & tax | Payment email and the payment instructions printed on invoices (`{{payment_email}}` is replaced), currency (ISO code, e.g. `USD`, `EUR`, `GBP`), number format locale (e.g. `en-US`, `de-DE`), sales tax label / rate / registration number, an optional revenue threshold tracker, quote and invoice prefixes, validity and due days, default terms |
| Service packages | Recurring packages (name, monthly price, inclusions). Add, rename, deactivate or delete them |
| Pricing | Internal hourly rate, expected paid months, and the benchmark range and base hours for each website category |
| Sales & scoring | Lead-scoring weights, target industries, pipeline stages, daily and weekly targets |
| Templates | Email templates with `{{variables}}`, the AI site builder name and its default design direction. Call scripts are edited under Outreach → Scripts |
| Automation | Which reminder tasks are created and their timing (follow-ups, demo expiry, quote follow-up, domain renewal, payment chase, recurring invoice drafts) |
| Data & backup | JSON and Excel export, restore from a JSON backup, reset the demo data, start empty |
| Security | Password and two-factor sign-in (cloud mode only) |

Invalid values are handled safely: an unknown time zone falls back to UTC, and an unknown currency or locale falls
back to USD / `en-US`.

### Defaults

The defaults are neutral and **fictional**: USD, `en-US`, UTC, tax off, and example package and benchmark prices.
They are placeholders, not pricing advice. Replace them with your own before you send a real quote.

### Lead scoring

Each lead gets a score out of 100 (with the default weights) that ranks who to contact first. It is a prioritization
estimate, not a conversion probability. The score is not stored: it is recalculated from the lead and its logged calls
every time it is shown. Missing information scores 0 and is labelled unknown.

| Part | Default weight | Points come from |
|---|---|---|
| Website condition | 30 | No website scores highest, a good website lowest |
| Industry suitability | 20 | Full if the industry is in your target list, half otherwise |
| Activity & reputation | 10 | Google review count and rating |
| Contactability | 10 | Phone and email on file; 0 if do-not-contact or unsubscribed |
| Potential contract value | 10 | Estimated build price plus 12 months of the monthly fee |
| Previous engagement | 10 | Pipeline stage (Contacted is half, Interested and later is full) |
| Call response | 10 | The logged call history (below) |

**Call response** is re-weighted after every call you log:

- Not called yet is neutral (half points).
- The last call where someone answered sets the level: interested, consultation or meeting booked is full; callback
  requested 80%; spoke to the decision-maker 70%; receptionist or decision-maker unavailable 60%; not interested,
  wrong number or do-not-contact 0.
- Each unanswered call (no answer or voicemail) since then lowers it by a third, so three in a row take it to 0.
- Old results fade back to neutral: an unanswered streak after 60 days, a "not interested" after 90 days (the
  3-month check-back).

You can change every weight under Settings → Sales & scoring (set Call response to 0 to turn it off), and you can
override a lead's score by hand. If you saved custom weights before Call response existed, it is added with its
default of 10, so check that the total still adds up to what you want.

### Pricing rules

Development pricing is negotiated per project. The pricing engine (`src/lib/pricing.ts`):

1. identifies the category from the consultation (pages, features, commerce, booking …)
2. starts from that category's benchmark range, or from estimated hours × your internal rate for "flexible"
   categories
3. adds effort only for features the category does not already include (no double counting)
4. blends in accepted past projects when there are enough comparables
5. explains every step

No minimum price, setup fee, margin or discount is ever applied automatically. You set the final price.

### Pipeline stages

Keep `Closed Won` and `Closed Lost`: the conversion workflows need them. `New Lead`, `Demo Sent` and `Quote Sent`
drive automatic stage moves. If you remove them, those moves are skipped.

### Anti-spam consent

Leads have an outreach consent basis. The built-in options follow Canada's CASL categories. Adapt the wording in
`CONSENT_BASES` (`src/lib/catalog.ts`) to the law that applies to you (e.g. CAN-SPAM, GDPR/PECR). The app never sends
email by itself: it drafts the message, then you copy it or open it in your mail app, and you confirm what was sent.
