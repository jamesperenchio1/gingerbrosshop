---
name: gingerbros-page-or-product
description: Use when adding or changing a GingerBros product, page, landing page, marketing copy, product photo or Thai translation on gingerbrosshop.com, or when the build fails on claims or SEO, a Thai page is missing, or React reports a hydration error (#418).
---

# GingerBros page or product

`AGENTS.md` has the hard rules. This is the order to work in.

## Product

1. The product, price and photos live in the **Stripe Dashboard**, which is live. James makes that
   change, or confirms it explicitly. It needs `metadata.app_id` and `metadata.category`.
2. Editorial copy goes in `src/lib/productContent.ts`, keyed by `app_id`, with its Thai fields.
3. Reuse `resolvePlanPrice`, `buildCartItem` and `PlanPicker`. Never build a separate Thai buying flow.
4. `npm run build` reads the catalogue from production, so a new product appears only once it is live in Stripe.

## Page

1. Component in `src/pages/`, then a lazy import and `<Route>` in `src/App.tsx`.
2. Entry in `ROUTE_SEO` (`src/seo/routes.ts`). `titleTh` and `descriptionTh` are what create the `/th`
   version. Imports in that file stay relative.
3. All visible text in `src/context/I18nContext.tsx`, English and Thai.
4. Nothing in the first render may depend on `window`, `localStorage`, the date or the query string.
   Apply it in an effect.

## Image

Put the source in `assets-src/`, run `node scripts/build-images.mjs`, commit the generated files, and
render with `<ResponsiveImage name="...">`.

## Copy

No health or fermentation claims, in either language. The one allowed fibre phrase is in `AGENTS.md`:
use it word for word. If `check:claims` fails, change the copy, not `scripts/claims-rules.json`.

## Check

```bash
npm run check:claims && npm run lint && npx tsc -b && npm run test:unit
npm run build                                    # needs network; also runs the SEO audit
node scripts/check-hydration.mjs <base-url>      # against a static server of dist/
```

Look at the page in English and `/th`, at phone width. Never place an order to test.
