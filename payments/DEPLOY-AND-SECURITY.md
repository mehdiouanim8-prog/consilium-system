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
| `PAYPAL_CLIENT_ID` | PayPal REST app client ID (sandbox first, then live) |
| `PAYPAL_CLIENT_SECRET` | PayPal REST app secret; server-only |
| `PAYPAL_ENV` | `sandbox` for tests; `live` for production |
| `PAYPAL_WEBHOOK_ID` | Webhook ID from the PayPal REST app webhook registration |

Existing variables (email provider, Meta, Google, `CC_SECRET`, …) are unchanged. Stripe and PayPal options are enabled independently. Stripe requires all three Stripe variables; PayPal requires its client ID and secret. At least one provider must be approved and configured before customers can pay.

## 2. Stripe set-up (about 10 minutes)
1. Create/verify your Stripe account and turn on two-factor authentication.
2. Developers → Webhooks → Add endpoint: `https://yourdomain.com/api/webhooks/stripe`
   Events: `payment_intent.succeeded`, `charge.refunded`, `charge.dispute.created`.
3. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Test in test mode with card `4242 4242 4242 4242`, then switch the three keys to live.

How a purchase is protected
- The **price (US$499.00) is fixed on the server**. Nothing the browser sends can change it.
- Card numbers are typed into **Stripe-hosted fields**; they never reach your server or database (PCI SAQ-A).
- An order is marked **paid only after the server checks Stripe's own record** (amount, currency, order id). Webhooks are signature-verified, time-limited and replay-safe.
- The download link is issued only to the person holding the payment's client secret, is random, stored hashed, expires in 7 days and works 5 times. Refunds and disputes revoke it.
- Delivery files live outside the public folder and are checksum-verified before every download.

## 3. PayPal set-up
1. Create a PayPal Business account and a REST app in the PayPal Developer Dashboard.
2. Add `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` to Railway. Start with `PAYPAL_ENV=sandbox`.
3. Run a complete sandbox purchase and verify the captured amount, currency, order reference and delivery.
4. When the business account is approved for live processing, replace the sandbox credentials with live credentials and set `PAYPAL_ENV=live`.
5. PayPal API calls and capture are server-side. The server checks PayPal's captured order against its own order record before releasing files.

## 4. Card and wallet methods
The Stripe Payment Element displays methods enabled and eligible for the merchant account. Visa and Mastercard are card-network brands; Apple Pay and Google Pay are digital wallets processed through Stripe. Register and verify the production domain for Apple Pay in Stripe, and enable the supported wallet methods in the Stripe Dashboard. Availability depends on merchant country, account approval, currency, browser, device and customer eligibility. The checkout page does not pretend a wallet is active merely because its logo is displayed.

## 5. What was hardened in this release
- Strict Content-Security-Policy on every page (no inline scripts anywhere), plus clickjacking, MIME-sniffing, referrer, permissions, cross-origin-opener/resource policies and 2-year HSTS.
- HTTP is redirected to HTTPS; `APP_ORIGIN` pins the trusted origin; the old default CORS origin (`consilium-bhl.pages.dev`) was removed.
- Admin cookie is `HttpOnly; Secure; SameSite=Strict`; admin pages are `noindex` and `no-store`.
- Only an explicit allow-list of files is served (server code, SQL, deliverables and previews' sources are not reachable). Path traversal is rejected.
- Rate limits on checkout, claim, download and forms; origin checks on state-changing requests; parameterised SQL everywhere; no third-party fonts or trackers (fonts are self-hosted).
- `npm audit`: 0 known vulnerabilities at build time. Re-run it whenever you update dependencies.

Automated test result at build time: 92 end-to-end checks (static surface, headers, CORS, price tampering, forged/replayed webhooks, wrong secrets, download limits, refunds, admin auth, SQL/XSS payloads), all passing against a real PostgreSQL with a simulated Stripe.
**Not tested here:** real Stripe traffic, your live domain/DNS, and 3-D Secure flows. Do one test-mode purchase end to end before going live.

## 6. Things only you can do
- Use a unique `ADMIN_PASSWORD`, and enable two-factor authentication on Railway, GitHub, Stripe and your domain registrar.
- Turn on Railway database backups.
- Add refund/withdrawal terms and VAT handling for digital goods to your Terms of Use (ask a lawyer familiar with your market).
- Nobody can technically prevent a screenshot of something shown on a screen. Previews are low-resolution, watermarked images with right-click, drag, copy, print and save disabled, and the working source code is never sent to the browser before purchase.

## 7. Media (videos and photography)
The page headers play a **generated cinematic film** (no files needed). To use real film or photography, drop files in `/media` with these names and redeploy:
- Video (mp4, ideally < 15 MB, 1920×1080, H.264, no audio): `home.mp4`, `who-we-are.mp4`, `what-we-do.mp4`
- Photography (1800×1100 JPG): `editorial-01.jpg` … `editorial-06.jpg` (current files are abstract placeholders)

## 8. Content notes
- Page copy is written to be subtle and does not claim clients, certifications or results. Add real credentials where you have them.
- The new article pages are in English. The menu, request form, checkout and order pages are available in EN/FR/AR.
- Each catalogue website ships with placeholder contact details (address, phone, hours) that the buyer replaces; the delivered zip includes a README and SECURITY note.
