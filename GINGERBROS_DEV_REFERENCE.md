# GingerBros Shop — Developer Reference

> Last updated: 2026-12-06  
> This file documents the Stripe setup, product catalog, checkout logic, and key integration points. **Read this before making commerce changes.**

---

## Stripe Account

- **Account**: `gingerbros.brew@gmail.com`
- **Secret key**: `STRIPE_SECRET_KEY` env var
- **Publishable key**: `STRIPE_PUBLISHABLE_KEY` env var
- **Webhook secret**: `STRIPE_WEBHOOK_SECRET` env var
- **Mode**: Live (production)

---

## Products & Prices

All products live in Stripe. The `/api/products` endpoint fetches active prices with expanded products automatically — **no hardcoded product list**. Products are surfaced via `metadata.app_id`.

### Drink Products

| Product | Stripe Product ID | Price ID | Price | app_id | Category |
|---------|-------------------|----------|-------|--------|----------|
| Ginger Fizz (single) | `prod_Ui5xhllgZN1b7a` | `price_1Tj1Gj4xTvnGlHCDPTwOQhDd` | ฿140 | `ginger-fizz` | drinks |
| — Weekly Sub | same product | `price_1TjER74xTvnGlHCDel4GYtWi` | ฿119/wk | `unpasteurized-sub-week` | drinks |
| — 2-Week Sub | same product | `price_1TjERe4xTvnGlHCDjakpfS8d` | ฿126/2wk | `unpasteurized-sub-2week` | drinks |
| — Monthly Sub | same product | `price_1TjES84xTvnGlHCDwm6JEuer` | ฿133/mo | `unpasteurized-sub-month` | drinks |
| Ginger Fizz 6-Pack | `prod_V2i9wXUip8ceFL` | `price_1UXM544xTvnGlHCDpNA5r549` | ฿780 | `ginger-fizz-6pack` | drinks |
| — Weekly Sub | same product | `price_1UACQg4xTvnGlHCDv0ijdOPx` | ฿680/wk | — | drinks |
| — 2-Week Sub | same product | `price_1UACQn4xTvnGlHCD4PPtcuJK` | ฿720/2wk | — | drinks |
| — Monthly Sub | same product | `price_1UACQw4xTvnGlHCDtS2HGpJW` | ฿760/mo | — | drinks |

Ginger Tea and Ginger Tea 6-Pack carry the same four shapes (one-time, weekly,
2-weekly, monthly). Read the live `/api/products` for current ids and amounts —
this table rots, the API does not.

### Delivery Fee Prices (Subscriptions only)

**Standard delivery is free on every subscription plan**, so checkout adds no delivery line item — the line items are just the drink. `DELIVERY_PRICE` was removed from `api/_lib/handlers/checkout.ts`, and the ฿5,000 hand-delivery upgrade was removed from checkout in Dec 2026 (it is arranged by message now; a ฿5,000 third shipping option next to a ฿390 cart was scaring buyers off).

Unused ฿50 prices left active on the hidden `Delivery` product (`prod_Ukz7DypaSsM0mD`, `metadata.hidden: true`) so re-introducing a fee is one line of code rather than a Stripe console trip:

| Key | Price ID | Amount |
|-----|----------|--------|
| `week_1` | `price_1Uh6TO4xTvnGlHCDJHzQwlmE` | ฿50 (unused) |
| `week_2` | `price_1Uh6TO4xTvnGlHCDI85euLdl` | ฿50 (unused) |
| `month_1` | `price_1Uh6TP4xTvnGlHCDJBIeE8Em` | ฿50 (unused) |

To charge again: re-add a `DELIVERY_PRICE` map keyed `"${interval}_${intervalCount}"` and push it in the `hasDrinkSub` block.

### Equipment Products

Equipment products also live in Stripe with `category: brewing-equipment`. These use **variant prices** (size · type format, e.g. `6.35mm · Gas`). See `src/lib/productContent.ts` for editorial content keyed by `app_id`.

---

## Product Metadata Schema

Every Stripe product should have these metadata fields:

```
app_id:            string   ← Required. Used for routing & content lookup
badge:             string   ← Optional. Shown on product card
badge_color:       string   ← Optional. Tailwind bg class, e.g. "bg-accent-green"
category:          string   ← "drinks" or "brewing-equipment"
short_description: string   ← Optional. Shown under product name in shop
hidden:            "true"   ← Set to hide from catalog (e.g. delivery fees)
```

---

## Editorial Content

`src/lib/productContent.ts` contains enrichment content keyed by `app_id`:
- `headline`, `longDescription`
- `ingredients`, `specs`, `nutrition`
- `features`, `compatibility`
- `relatedProducts` — array of `app_id`s for cross-sell

**Products work fine without an entry** — they just won't show extra detail sections.

### Adding a New Product

1. **Create in Stripe Dashboard** (or API):
   - Set `metadata.app_id` to a unique kebab-case ID
   - Set `metadata.category` to `drinks` or `brewing-equipment`
   - Upload product image(s)
   - Create price(s)

2. **Add editorial content** in `src/lib/productContent.ts`:
   ```ts
   'your-product-id': {
     headline: '...',
     longDescription: '...',
     // ... etc
   },
   ```

3. **Wire up checkout logic** if needed (see below).

4. **Add image** to `public/images/` if not using a hosted URL.

---

## Checkout Logic

`api/_lib/handlers/checkout.ts`

### Key Rules

- **No mixing one-time + subscription items** — Stripe Checkout limitation. The
  drawer splits the cart into two sessions (`splitCheckout: true` on the first,
  success URL carries `&pending_subscription=1`); `/order/success` offers
  "Continue to Subscription Checkout" for the second leg.
- **One billing cadence per session** — Stripe cannot put two recurring
  intervals in one subscription. `cartReducer` replaces a drink's existing
  subscription line when another plan is added, and the API still refuses a
  mixed-cadence cart with `400 code: MIXED_SUBSCRIPTION_INTERVALS`. Same-cadence
  multi-item carts (weekly fizz + weekly tea) are fine.
- **COD not available for subscriptions** (`COD_SUBSCRIPTION`).
- **Free shipping** at ฿500 subtotal (standard delivery).
- **Standard delivery is free on subscriptions.** `SUBSCRIPTION_DELIVERY_FEE`
  is `0` and no recurring delivery line is added.
- **Hand delivery is not offered in checkout** — it is arranged by message.
  A stale client that still sends `deliveryMethod` gets the normal cart.
- **Cold-chain delivery** available when cart contains ginger fizz products (`ginger-fizz` or `ginger-fizz-6pack`)
- **Gifts + subscriptions** are supported: `giftInfo` (recipient email/name/message)
  is accepted on either mode; the recipient gets the delivery email.
- **Store credit** (box-return) auto-applied via dynamic coupon if customer email has credit balance
- **Error codes** returned as `{ error, code }` so the client can translate:
  `CART_EMPTY`, `CART_TOO_LARGE`, `GIFT_EMAIL_INVALID`, `ITEM_UNAVAILABLE`,
  `MIXED_ONE_TIME_AND_SUBSCRIPTION`, `MIXED_SUBSCRIPTION_INTERVALS`,
  `COD_SUBSCRIPTION`, `RATE_LIMITED`, `SERVER`.

### Shipping Rates

| Type | Threshold | Amount |
|------|-----------|--------|
| Standard | subtotal < ฿500 | ฿100 |
| Standard | subtotal ≥ ฿500 | FREE |
| Cold-chain | subtotal < ฿500 | ฿200 |
| Cold-chain | subtotal ≥ ฿500 | ฿100 |

### Adding a New Product to Checkout

If the new product needs special checkout behavior (shipping, subscriptions, etc.), update `checkout.ts`:

```ts
// For cold-chain shipping eligibility
const hasGingerFizz = items.some(i => i.productId === 'ginger-fizz' || i.productId === 'your-new-id');

// For a subscription-only shipping rule (currently none: delivery is free)
```

---

## Order Source Attribution

Every order can record where the customer came from (Meta ad, Instagram bio, TikTok, ...).

**Links:** use one normal product link and add a tag, e.g.
`https://gingerbrosshop.com/product/ginger-fizz?src=meta` or `.../product/ginger-fizz-6pack?src=instagram`.
The tag can be any word (letters, numbers, `-`, `_`, max 24 chars, lowercased), e.g. `?src=meta-summer-ad`.
`?utm_source=` is accepted too. Ad click IDs are recognised without any tag: `fbclid` -> `meta`, `ttclid` -> `tiktok`, `gclid` -> `google`.

**Flow:**
1. `src/main.tsx` calls `captureSourceFromUrl()` (`src/lib/source.ts`) on page load and stores `{source, at}` in localStorage (`gbros-source`) for 30 days. The most recent tagged visit wins; an untagged return visit keeps the earlier source.
2. `startCheckout()` (`src/lib/checkout.ts`) sends it as `source` to `/api/checkout`.
3. `api/_lib/handlers/checkout.ts` sanitises it and puts it in the Stripe Checkout Session `metadata.source`.
4. `api/webhook.ts` copies it to the order in Redis (`order.source`).
5. Admin (`/admin/orders`) shows a badge on the orders list and a "Source" row in the order detail (`api/_lib/admin/orders.ts` reads `session.metadata.source`, falling back to the Redis record).

Orders placed before this feature have no source. This is separate from the link-in-bio page analytics (`api/_lib/handlers/links.ts`), which also reads `?src=` but only for views of that page.

## Product Images

| Image | Path | Used By |
|-------|------|---------|
| Single bottle | `public/images/ginger-fizz-new.png` | Product detail, hero |
| 6-Pack | `public/images/ginger-fizz-6pack.png` | 6-Pack product card & detail |
| Product video | `public/images/product-ginger-fizz.mp4` | Product detail gallery |

**Important**: The 6-Pack Stripe product references `https://gingerbrosshop.com/images/ginger-fizz-6pack.png` (absolute URL). Make sure this file exists on the production server at `/images/ginger-fizz-6pack.png`.

---

## Routes

| Route | File | Purpose |
|-------|------|---------|
| `/` | `HomePage.tsx` | Landing with hero, shop, benefits, etc. |
| `/product/:id` | `ProductDetail.tsx` | Product detail with cart, variants, subscriptions |
| `/order/success` | `OrderSuccess.tsx` | Post-checkout success + subscription upsell |
| `/orders` | `OrdersPage.tsx` | Customer order lookup |
| `/track` | `TrackOrderPage.tsx` | Track order by order number |
| `/wholesale` | `WholesalePage.tsx` | B2B inquiry form |
| `/shipping` | `ShippingPage.tsx` | Shipping policy |
| `/faq` | `FAQPage.tsx` | FAQs |
| `/returns` | `ReturnsPage.tsx` | Return policy |
| `/privacy` | `PrivacyPage.tsx` | Privacy policy |
| `/terms` | `TermsPage.tsx` | Terms of service |
| `/blog` | `BlogPage.tsx` | Blog listing |
| `/blog/:slug` | `BlogPost.tsx` | Individual blog post |

### API Routes

| Route | File | Purpose |
|-------|------|---------|
| `/api/products` | `api/_lib/handlers/products.ts` | Fetch catalog from Stripe |
| `/api/checkout` | `api/_lib/handlers/checkout.ts` | Create Stripe Checkout session |
| `/api/webhook` | `api/webhook.ts` | Stripe webhook handler |
| `/api/orders` | `api/_lib/handlers/orders.ts` | Lookup orders by email |
| `/api/track-order` | `api/_lib/handlers/track-order.ts` | Track order by email + order number (last 8 of session ID) |
| `/api/email-tracking` | `api/_lib/handlers/email-tracking.ts` | Email tracking status via Resend |
| `/api/wholesale` | `api/_lib/handlers/wholesale.ts` | Wholesale inquiry email |
| `/api/stock-alert` | `api/_lib/handlers/stock-alert.ts` | Stock alert signup |
| `/api/reorder` | `api/_lib/handlers/reorder.ts` | Quick reorder |
| `/api/contact` | `api/_lib/handlers/contact.ts` | Contact form |
| `/api/credit` | `api/_lib/handlers/credit.ts` | Store credit lookup |

| Route | File | Purpose |
|-------|------|---------|
| `/api/products` | `api/_lib/handlers/products.ts` | Fetch catalog from Stripe |
| `/api/checkout` | `api/_lib/handlers/checkout.ts` | Create Stripe Checkout session |
| `/api/webhook` | `api/webhook.ts` | Stripe webhook handler |
| `/api/orders` | `api/_lib/handlers/orders.ts` | Lookup orders by email |
| `/api/track` | `api/_lib/handlers/track.ts` | Track order by order number |
| `/api/email-tracking` | `api/_lib/handlers/email-tracking.ts` | Email tracking info via Resend |
| `/api/wholesale` | `api/_lib/handlers/wholesale.ts` | Wholesale inquiry email |
| `/api/stock-alert` | `api/_lib/handlers/stock-alert.ts` | Stock alert signup |
| `/api/reorder` | `api/_lib/handlers/reorder.ts` | Quick reorder |
| `/api/contact` | `api/_lib/handlers/contact.ts` | Contact form |
| `/api/credit` | `api/_lib/handlers/credit.ts` | Store credit lookup |

---

## Email (Resend)

- **Service**: Resend
- **From**: `order@gingerbrosshop.com`
- **Key**: `RESEND_API_KEY` env var
- **Templates**: `api/_lib/email.ts`

### Sending rules

- Send only through `api/_lib/mailer.ts`. The Resend SDK returns errors instead of throwing, so a direct `resend.emails.send` call hides failures.
  - `sendEmail` throws on failure. `sendOrQueue` keeps a failed email in the Redis list `email:outbox`; both daily crons retry it.
  - Marketing mail goes through `withUnsubscribe` (footer link + one-click `List-Unsubscribe`). Check `isSuppressed` first for mail the person did not ask for.
- `/api/unsubscribe?t=…` — GET confirms, POST unsubscribes (`api/_lib/subscribers.ts`). Newsletter subscribers: Redis set `newsletter:subscribers`.
- `/api/resend-webhook` — Resend posts bounce/complaint/failed/suppressed events; the owner (`SELLER_EMAIL`) gets an alert. Set `RESEND_WEBHOOK_SECRET` (the webhook's signing secret) to require signatures; without it only Resend's published webhook IPs are accepted.
- Public contact address is `order@gingerbrosshop.com`; `tests/unit/email-flows.test.ts` fails if the Gmail address returns to the site.
- Mail to the owner is sent from `order@gingerbrosshop.com` (`MAIL_FROM_WEBSITE`, an alias of `MAIL_FROM`) with Reply-To set to the customer.
- Templates: `api/_lib/email.ts`. Stripe sends customers their receipts.

---

### Email Tracking Flow

The `/track` page lets customers look up their order and request a tracking email:

1. Customer enters **email** + **order number** (last 8 chars of Stripe session ID)
2. Frontend POSTs to `/api/email-tracking` with `{ email, order }`
3. Backend validates the order exists in Redis and matches the email
4. Resend sends a branded email with:
   - Order items
   - Tracking number + carrier (if set)
   - Link back to `/track`
   - "Being prepared" message if no tracking yet

**Rate limit**: 5 requests per minute per IP.

**To test**: Create an order via Stripe Checkout, then use the last 8 chars of the `session_id` as the order number on `/track`.

---

## Environment Variables Required

```bash
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PUBLISHABLE_KEY=pk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
RESEND_API_KEY=re_...
# PostHog (analytics) — see POSTHOG.md
VITE_POSTHOG_KEY=phc_...
VITE_POSTHOG_HOST=/ingest
POSTHOG_API_KEY=phc_...
POSTHOG_HOST=https://us.i.posthog.com
```

---

## Common Tasks

### Change a product price
Update the price in **Stripe Dashboard** → Products. The API picks it up automatically within 60 seconds (cache).

### Add a subscription plan
1. Create a new recurring Price on the existing Stripe Product
2. Set `metadata.app_id` on the price (e.g. `unpasteurized-sub-week`)
3. If it's a new interval, add the delivery fee Price ID to `DELIVERY_PRICE` in `checkout.ts`

### Add a new drink product
1. Create Product + Price in Stripe with `metadata.app_id` and `metadata.category: drinks`
2. Add editorial content to `src/lib/productContent.ts`
3. Add image to `public/images/`
4. Update `checkout.ts` if it needs special shipping logic
5. Build & deploy

### Hide a product from the shop
Set `metadata.hidden = "true"` on the Stripe Product.

---

## Notes

- The site uses **Thai Baht (THB)** with amounts in **satang** (1 THB = 100 satang) for Stripe
- Every drink (single bottle and 6-pack) has one-time, weekly, 2-weekly and monthly prices; the English and Thai product pages share `PlanPicker` + `buildCartItem` + `resolvePlanPrice`
- The `app_id` on the single bottle is `ginger-fizz` but its prices use `unpasteurized` / `unpasteurized-sub-*` for historical reasons
- All checkout sessions redirect to `/order/success?session_id={CHECKOUT_SESSION_ID}`
