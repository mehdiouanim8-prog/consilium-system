# Consilium checkout — quick setup

This release adds two independent checkout routes to the existing website-template store:

- **Stripe Payment Element** for Visa and Mastercard, plus Apple Pay and Google Pay when enabled and eligible on the merchant account/device/browser.
- **PayPal Checkout** as a separate payment option.

Stripe is the processor; Visa/Mastercard are card networks and Apple Pay/Google Pay are wallets. The checkout uses Stripe for the card and wallet route, and PayPal for the PayPal route.

## 1. Deploy

1. Back up the Railway PostgreSQL database and current deployment.
2. Replace the current application files with the contents of this release ZIP (keep the existing Railway service and database).
3. Deploy. The app runs its SQL migrations at startup; `20261217_paypal.sql` adds PayPal fields without deleting existing orders.
4. Keep `APP_ORIGIN` set to the final HTTPS storefront origin.

## 2. Stripe credentials

Set these Railway variables from the approved Stripe account:

- `STRIPE_SECRET_KEY`
- `STRIPE_PUBLISHABLE_KEY`
- `STRIPE_WEBHOOK_SECRET`

Create a Stripe webhook at `https://YOUR-DOMAIN/api/webhooks/stripe` for `payment_intent.succeeded`, `charge.refunded`, and `charge.dispute.created`.

Enable Visa and Mastercard card payments in Stripe. Enable Apple Pay and Google Pay where available, and register/verify the production domain in Stripe's payment-method domain settings. The Payment Element only displays methods Stripe says are available for that merchant, country, currency, browser and device. The logos are descriptive; they do not override provider eligibility.

## 3. PayPal credentials

1. Create/verify the Consilium PayPal Business account.
2. In PayPal Developer Dashboard, create a REST app and copy its Client ID and Secret.
3. For sandbox testing set `PAYPAL_ENV=sandbox` and add sandbox credentials to Railway.
4. Run a full purchase test. Then use the live REST app credentials and set `PAYPAL_ENV=live` after PayPal has approved live receiving for the business.

Set these Railway variables:

- `PAYPAL_CLIENT_ID`
- `PAYPAL_CLIENT_SECRET`
- `PAYPAL_ENV` (`sandbox` or `live`)
- `PAYPAL_WEBHOOK_ID` (from the PayPal REST app webhook registration)

Register `https://YOUR-DOMAIN/api/webhooks/paypal` for `PAYMENT.CAPTURE.REFUNDED` and `CUSTOMER.DISPUTE.CREATED`, then save the webhook ID in Railway. PayPal webhook signatures are verified server-side, and refund/dispute events revoke download access. The PayPal secret is server-side only. Never put it in HTML, JavaScript, GitHub or a public variable.

## 4. How a purchase works

- The server selects the template, fixed price (currently US$499), and currency. Browser-submitted prices are ignored.
- Stripe card details stay in Stripe's hosted Payment Element.
- PayPal orders are created and captured by the server using OAuth credentials.
- The server checks the captured PayPal amount, currency, order reference and internal order ID before marking the order paid.
- The existing private ZIP delivery, checksum validation, hashed download tokens, seven-day expiry and five-download limit remain in place.

## 5. Required live acceptance test

Do not announce checkout as live until all of these pass using real approved merchant accounts:

1. Stripe test-mode card payment and 3-D Secure challenge.
2. Apple Pay on a supported Apple device/browser and verified domain.
3. Google Pay on a supported browser/device.
4. PayPal sandbox approval and capture.
5. Correct order record and exactly the purchased template ZIP.
6. Failed/declined payment does not create a paid order or release files.
7. Refund/dispute handling for Stripe.
8. Verify the live merchant account can receive and settle funds to its actual bank account.

**Live activation requires your real credentials and merchant approvals.** This package contains the server and browser integration, but cannot create merchant accounts, approve Consilium with providers, or test real money without those credentials.
