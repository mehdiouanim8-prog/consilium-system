# Consilium — deployment, payments and security guide

## 1. Environment variables (Railway → your service → Variables)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL (Railway reference variable) |
| `ADMIN_PASSWORD` | Long, unique passphrase (20+ characters) for the dashboard |
| `APP_ORIGIN` | Your final address, e.g. `https://yourdomain.com`. **Set this.** The server then ignores spoofed host headers |
| `STRIPE_SECRET_KEY` | `sk_live_…` (use `sk_test_…` first). Never put it in code or in the browser |
| `STRIPE_PUBLISHABLE_KEY` | `pk_live_…` / `pk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` from the webhook endpoint below |

Existing variables (email provider, Meta, Google, `CC_SECRET`, …) are unchanged. Until the three Stripe variables exist, checkout shows "Online payment is not available yet" and nothing can be charged.

## 2. Stripe set-up (about 10 minutes)
1. Create/verify your Stripe account and turn on two-factor authentication.
2. Developers → Webhooks → Add endpoint: `https://yourdomain.com/api/webhooks/stripe`
   Events: `payment_intent.succeeded`, `charge.refunded`, `charge.dispute.created`.
3. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Test in test mode with card `4242 4242 4242 4242`, then switch the three keys to live.

How a purchase is protected
- The **price (US$499.00) is fixed on the server**. Nothing the browser sends can change it.
- Card details are entered on Stripe-hosted Checkout. Consilium does not receive or store raw card numbers or CVC values. Confirm the applicable PCI validation scope with Stripe/acquirer; using Stripe does not make Consilium PCI-certified or automatically establish a particular SAQ eligibility.
- An order is marked **paid only after the server checks Stripe's own record** (amount, currency, order id). Webhooks are signature-verified, time-limited and replay-safe.
- The download link is issued only to the person holding the payment's client secret, is random, stored hashed, expires in 7 days and works 5 times. Refunds and disputes revoke it.
- Delivery files live outside the public folder and are checksum-verified before every download.

## 3. What was hardened in this release
- Strict Content-Security-Policy on every page (no inline scripts anywhere), plus clickjacking, MIME-sniffing, referrer, permissions, cross-origin-opener/resource policies and 2-year HSTS.
- HTTP is redirected to HTTPS; `APP_ORIGIN` pins the trusted origin; the old default CORS origin (`consilium-bhl.pages.dev`) was removed.
- Admin cookie is `HttpOnly; Secure; SameSite=Strict`; admin pages are `noindex` and `no-store`.
- Only an explicit allow-list of files is served (server code, SQL, deliverables and previews' sources are not reachable). Path traversal is rejected.
- Rate limits on checkout, claim, download and forms; origin checks on state-changing requests; parameterised SQL everywhere; no third-party fonts or trackers (fonts are self-hosted).
- Re-run `npm audit` against the installed dependency tree before deployment; no audit result is claimed by this source package.

Source-package tests currently cover catalogue-to-template matching, private deliverable checksums, Stripe webhook signature validation, and checkout public-file allow-listing. They do not constitute full end-to-end payment tests.
**Not tested here:** a live PostgreSQL migration, Stripe or PayPal sandbox transactions, provider webhook delivery, live domain/DNS, 3-D Secure flows, wallet eligibility, or Railway deployment. Complete these checks before enabling live payments.

## 4. Things only you can do
- Use a unique `ADMIN_PASSWORD`, and enable two-factor authentication on Railway, GitHub, Stripe and your domain registrar.
- Turn on Railway database backups.
- Add refund/withdrawal terms and VAT handling for digital goods to your Terms of Use (ask a lawyer familiar with your market).
- Nobody can technically prevent a screenshot of something shown on a screen. Previews are low-resolution, watermarked images with right-click, drag, copy, print and save disabled, and the working source code is never sent to the browser before purchase.

## 5. Media (videos and photography)
The page headers play a **generated cinematic film** (no files needed). To use real film or photography, drop files in `/media` with these names and redeploy:
- Video (mp4, ideally < 15 MB, 1920×1080, H.264, no audio): `home.mp4`, `who-we-are.mp4`, `what-we-do.mp4`
- Photography (1800×1100 JPG): `editorial-01.jpg` … `editorial-06.jpg` (current files are abstract placeholders)

## 6. Content notes
- Page copy is written to be subtle and does not claim clients, certifications or results. Add real credentials where you have them.
- The new article pages are in English. The menu, request form, checkout and order pages are available in EN/FR/AR.
- Each catalogue website ships with placeholder contact details (address, phone, hours) that the buyer replaces; the delivered zip includes a README and SECURITY note.

## 7. Website-template checkout (provider-neutral)

The checkout implementation now uses the existing Node.js + PostgreSQL application and its `DB.prepare()` data-access facade. It does not add a second server or a new database.

### Catalogue and pricing
- `payments/catalog.json` is the private server-side catalogue loaded by `index.js` at startup.
- The 27 template SKUs and titles are sourced from `templates-data.json` and matched to the private delivery folders / manifest.
- The configured one-time price is USD 499.00 per template, matching the existing catalogue display and prior payment deployment documentation. Change it only in `payments/catalog.json` after confirming the commercial price.
- The browser sends only a SKU. The backend reads the active price and currency from PostgreSQL `commerce_products`; browser-supplied prices are ignored.
- Tax is not calculated by this implementation. Do not advertise a tax-inclusive amount until the LLC's tax treatment and applicable registrations have been reviewed and configured.

### Stripe
- Card payments (including Visa and Mastercard) use Stripe Checkout Sessions.
- Apple Pay and Google Pay are surfaced by Stripe Checkout only when enabled and eligible for the merchant, domain, browser, device, currency and transaction. The Consilium checkout does not fabricate wallet buttons.
- Create a Stripe webhook at `https://consilium.up.railway.app/api/webhooks/stripe` and subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, and `charge.dispute.created`.
- Set `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, and set `STRIPE_MERCHANT_ELIGIBLE=true` only after the actual merchant account is approved for this integration.

### PayPal
- PayPal uses its Orders v2 API: server-side order creation, server-side capture, amount/currency/order matching, and webhook verification.
- Create a PayPal webhook at `https://consilium.up.railway.app/api/webhooks/paypal`, subscribe to `PAYMENT.CAPTURE.COMPLETED` and `PAYMENT.CAPTURE.REFUNDED`, and set its webhook ID in `PAYPAL_WEBHOOK_ID`.
- Set `PAYPAL_ENV=sandbox` with sandbox app credentials for testing. Use `PAYPAL_ENV=live` only after the legal entity, country, account, settlement currency and product eligibility have been confirmed in PayPal.

### Database migration and delivery
- `20261217_commerce.sql` adds the commerce catalogue, provider references and provider-neutral event ledger. `npm run migrate` applies it; normal startup also runs migrations.
- `deliverables/<sku>.zip` is generated from the matching private template directory. `deliverables/manifest.json` contains the SHA-256 and byte count used by the runtime to verify every archive before serving it.
- Downloads require a valid order claim, a verified paid state, an unexpired token and the configured download limit. Refunds revoke the token.

### Local verification
Run `npm test` and `node --check` on the changed JavaScript files. Provider sandbox tests require actual sandbox credentials and webhook delivery; these have not been run as part of this source-only build. Live payments, merchant eligibility, domain wallet verification and tax configuration remain external launch gates.

### Administrative reconciliation

The existing authenticated Orders panel now exposes a **Reconcile payment** action for orders awaiting payment. It retrieves the corresponding Stripe Checkout Session or PayPal Order from the provider, checks the stored order ID, amount and currency, and only then updates the local order state. The endpoint is `POST /api/admin/orders/:reference/reconcile`; it is behind the existing administrator session and rate limit.

## Local environment template
Copy `.env.example` to `.env` for local development, then replace placeholders with local PostgreSQL and provider sandbox credentials. Never commit `.env`. The example deliberately leaves merchant eligibility disabled and does not assume a merchant country.
