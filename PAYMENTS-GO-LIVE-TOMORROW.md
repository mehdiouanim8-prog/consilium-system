# CONSILIUM — payments go-live runbook

**Target release:** 18 December 2026  
**Scope:** Consilium-owned website-template sales only. This is not a marketplace or a payment service for Consilium clients.

## 1. What this release implements

- A private product catalogue at `payments/catalog.json`; the browser cannot set the price, currency, active state or delivery file.
- PostgreSQL product, order, payment-attempt and provider-event records. The new migration preserves existing orders.
- PayPal REST v2 order creation and server-side capture. The server compares the captured amount, currency, order ID, invoice reference and custom order ID with the pending order before marking it paid.
- Signed PayPal webhook verification and event de-duplication for completed captures, refunds, reversals and disputes.
- Provider-neutral order confirmation and the existing hashed, expiring, download-limited, checksum-verified fulfilment.
- Full refunds from the authenticated admin orders panel, with access revoked when the provider accepts the refund request.
- PayPal JavaScript SDK v6 eligibility checks. PayPal, guest card, Apple Pay and Google Pay buttons are only rendered when PayPal says that payment method is eligible for the current buyer, currency, account and device.
- Optional Stripe Payment Element for an independently eligible Stripe merchant account. Stripe is not automatically available to a Moroccan merchant account.

**Current catalogue price:** all 27 delivered website SKUs are configured at USD 499.00 (`price_minor: 49900`). Confirm this is the intended live selling price before production. Edit only `payments/catalog.json`, then redeploy.

## 2. Merchant account prerequisites — cannot be skipped

Before enabling live checkout, Consilium must have an approved PayPal Business account that can receive commercial payments and the PayPal REST API live credentials for an application owned by that merchant. The business profile, identity and bank-withdrawal path must be verified in PayPal. Do not use somebody else's merchant account or credentials.

PayPal's current Developer country-code table lists Morocco (`MA`) as supported for PayPal Business account payments, and its country feature table lists Morocco as able to send, receive and withdraw. This establishes API/country support, not approval of this specific merchant account or app. Confirm that the Consilium Business account has receiving and withdrawal functionality enabled before launch. PayPal's Morocco-specific agreement says that, once withdrawal functionality to a Moroccan bank account is enabled, amounts received into the PayPal balance must be withdrawn to that account within 30 days; PayPal also states the bank partner charges a withdrawal fee. Confirm the actual available settlement currency, conversion, fees and withdrawal timing in the account. Do not assume that a USD display price guarantees USD settlement.

### PayPal app and live secrets

In PayPal Developer Dashboard:

1. Select the **Live** environment and create/select the REST API app belonging to the Consilium merchant.
2. Copy the live **Client ID** and **Secret**. Keep the Secret private; only the Client ID is browser-visible.
3. Confirm the app is approved for PayPal Checkout and guest card payments. Enable Google Pay and Apple Pay in the account/app only if PayPal has approved these methods for the merchant.
4. In the app's Webhooks section, add the HTTPS endpoint:

   `https://consilium.up.railway.app/api/webhooks/paypal`

   Replace the host if a different canonical production host is selected.
5. Subscribe to these event types:
   - `PAYMENT.CAPTURE.COMPLETED`
   - `PAYMENT.CAPTURE.REFUNDED`
   - `PAYMENT.CAPTURE.REVERSED`
   - `CUSTOMER.DISPUTE.CREATED`
6. Save the webhook and copy its **Webhook ID**. The server uses that ID to verify the signature of every webhook against PayPal.

The webhook URL must be reachable over HTTPS before live launch. Do not invent a webhook ID; use the ID shown in the PayPal dashboard.

### Apple Pay and Google Pay

- **Apple Pay:** PayPal requires an HTTPS site, Safari on a compatible Apple device and registration/verification of the production domain with PayPal. Register the exact canonical domain(s) and test the live account on Safari before setting `PAYPAL_ENABLE_APPLE_PAY=true`.
- **Google Pay:** the PayPal app/account must have Google Pay enabled. The checkout also checks Google Pay's own `isReadyToPay` result on the buyer's device. Set `PAYPAL_ENABLE_GOOGLE_PAY=true` only after a production-device test.
- Neither wallet is guaranteed to appear for every customer. If the provider or device reports ineligible, the option is deliberately hidden instead of displaying a non-working button.

### Stripe (optional)

Stripe can remain configured only when the legal merchant entity, account country, tax/identity details and settlement bank account meet Stripe's current supported-country requirements. The current Stripe supported merchant-country list does not include Morocco. A key pair copied into Railway does not make an ineligible merchant account valid. If Consilium has a separately incorporated and genuinely eligible foreign entity with an approved Stripe account, configure the three Stripe variables below and confirm that the merchant account is the legal seller.

## 3. Railway variables

Add these in the Consilium Railway service's **Variables** tab. Use the actual values from the matching provider environment.

| Variable | Value |
|---|---|
| `APP_ORIGIN` | Canonical HTTPS origin, e.g. `https://consilium.up.railway.app` |
| `ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins that serve the checkout; start with the canonical host only |
| `PAYPAL_ENV` | `sandbox` for tests; change to `live` only with production credentials |
| `PAYPAL_CLIENT_ID` | Matching PayPal app Client ID |
| `PAYPAL_CLIENT_SECRET` | Matching PayPal app Secret |
| `PAYPAL_WEBHOOK_ID` | Matching PayPal webhook ID |
| `PAYPAL_MERCHANT_COUNTRY` | Two-letter country code of the merchant account, e.g. `MA` if the seller is Moroccan |
| `PAYPAL_ENABLE_APPLE_PAY` | Leave `false` until PayPal has verified the production domain and Apple Pay passes a real-device test; then set `true` |
| `PAYPAL_ENABLE_GOOGLE_PAY` | Leave `false` until PayPal/Google approve the account and Google Pay passes a production-device test; then set `true` |
| `DATABASE_URL` | Railway PostgreSQL connection variable (already used by the application) |
| `ADMIN_PASSWORD` | Strong unique dashboard password |
| `CC_SECRET` | Existing application session/command secret; keep the deployed value stable |

Optional Stripe variables (only with an eligible, approved Stripe merchant account): set `STRIPE_MERCHANT_ELIGIBLE=true` only after confirming the legal seller's actual merchant approval, then configure:

- `STRIPE_SECRET_KEY`
- `STRIPE_PUBLISHABLE_KEY`
- `STRIPE_WEBHOOK_SECRET`

Use matching test or live credentials. Never mix PayPal sandbox Client ID/Secret with `PAYPAL_ENV=live`, or live credentials with sandbox. Never commit populated `.env` files. `.env.example` contains placeholders only.

## 4. Deploy sequence

1. Commit the complete code change to the same GitHub branch Railway deploys. Keep the new `payments/` directory at the project root, beside `index.js` and `payments.js`.
2. Do **not** move `payments.js`, `checkout.js`, `app.js`, `index.js` or the SQL migration into a different directory. The directory contains the private catalogue and its README only.
3. Confirm Railway is deploying the correct commit and the service uses Node 20 or later.
4. Confirm the Railway PostgreSQL service is connected through `DATABASE_URL`.
5. On startup, `migrate.js` applies `20261217_payment_core.sql` using the existing migration runner. `index.js` then synchronises the private catalogue to `commerce_products`. No manual table drop/rebuild is required.
6. Deploy first with `PAYPAL_ENV=sandbox` and sandbox credentials. Use a sandbox webhook registered on the same endpoint and put its sandbox webhook ID in `PAYPAL_WEBHOOK_ID`.
7. Complete the acceptance tests below. Only after all pass, switch all PayPal variables together to the approved live app and live webhook ID, redeploy, and perform the provider-approved low-value live transaction.

## 5. Required acceptance tests

Do not publish the payment feature as live until these tests pass in the deployed staging/sandbox environment:

- `GET /api/health` reports database connected.
- `GET /api/checkout/config?template=resto` returns the expected server-side SKU, amount and currency; unsupported or inactive SKUs are rejected.
- PayPal sandbox Checkout launches and the server captures a completed order.
- A valid `PAYMENT.CAPTURE.COMPLETED` webhook is verified by PayPal, recorded once and settles the order if the browser callback is interrupted.
- Replaying the same webhook returns `duplicate: true`; a bad signature is rejected.
- The confirmation page calls the server with the one-time order claim token; it does not mark an order paid from the URL alone.
- The returned download matches the checksum in `deliverables/manifest.json`, is limited to 5 downloads and expires after 7 days.
- A sandbox full refund is initiated from the authenticated dashboard. The order moves to refunded/refund-pending and the prior download token is revoked.
- Simulate dispute/reversal events; downloads are revoked.
- Repeat from a second browser/device; test card decline, cancellation, duplicate click, page refresh and network interruption. Confirm no duplicate capture occurs.
- Test both mobile and desktop. Apple Pay and Google Pay must be tested on supported, eligible devices after account/domain approval; a desktop screenshot is not evidence of wallet eligibility.

For production, run one approved low-value live test purchase, confirm the PayPal transaction and actual bank settlement/withdrawal route, issue a receipt, and refund the test purchase if permitted.

## 6. Operational and legal gates

- A production merchant account, live API credentials and a registered live webhook are external prerequisites. This code cannot create or approve them.
- Confirm the seller legal identity, invoice issuer, digital-product description, license rights, delivery promise, taxes, refund/cancellation terms and consumer disclosures before taking money. The current legal pages still require verified seller details and legal review.
- Review Morocco foreign-currency receipts, bank repatriation/settlement classification and cross-border customer-data requirements with the bank/accountant and CNDP as applicable. The website code cannot make these determinations.
- Test provider-to-bank settlement. A successful API capture does not prove that funds have arrived in the bank account.
- Keep backups and verify a database restore. Monitor provider webhook delivery and reconcile provider transactions against `orders` daily after launch.

## 7. Rollback

If a provider starts failing, remove/disable its corresponding Railway credentials so the checkout stops advertising that provider, then redeploy. Do not delete or roll back the new migration after orders exist. Existing order rows are preserved. For an incident involving a captured payment, reconcile the provider transaction before manually changing order status or issuing another charge.

## Release status

The code package can be syntax-checked and prepared for deployment here, but this workspace does not have Consilium's Railway variables, PayPal merchant account, webhook IDs or provider credentials. Therefore it cannot honestly be certified as live-payment-ready until Consilium completes the external merchant setup and the deployed sandbox/live acceptance tests above.

## 8. Local verification performed for this build

- All project JavaScript files pass `node --check`.
- Automated payment tests: 3 passed, 0 failed. They cover mandatory purchase acknowledgement, authoritative server pricing, PayPal capture verification, a single-use fulfilment claim, and Stripe client-secret claim binding.
- All 27 catalogue SKUs match the template catalogue and private delivery manifest; all 27 ZIP file SHA-256 checksums match.
- All 60 files in `public-files.json` exist. Private payment code, private price registry, migration, environment sample and delivery manifest are not in the public allowlist.
- Checkout and order pages were locally routed with `no-store` and CSP response headers.

These checks do not replace a PostgreSQL migration run, provider sandbox/browser tests, merchant approval, webhook delivery tests, or a low-value live transaction. Those still require access to the deployed Railway service and Consilium's provider accounts.
