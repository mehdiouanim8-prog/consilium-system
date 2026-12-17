# Consilium Production Application

Node.js 20+ application with PostgreSQL, private website deliverables, applications, admin dashboard and template-commerce checkout.

## Start

- Install: `npm ci`
- Configure environment variables from `.env.example`.
- Start: `npm start`
- Database migrations run automatically at startup.

## Payments

Read [`PAYMENTS-GO-LIVE-TOMORROW.md`](./PAYMENTS-GO-LIVE-TOMORROW.md) before enabling payment credentials. Keep `payments/catalog.json` private and confirm its price records before going live. Provider secrets belong only in Railway variables, never Git.

## Commerce / checkout

The website-template checkout is implemented in `checkout.html` / `checkout.js` and `payments.js`. The private product catalogue is `payments/catalog.json`; PostgreSQL schema changes are in `20261217_commerce.sql`. Configure Stripe and PayPal sandbox credentials and provider webhooks using `DEPLOY-AND-SECURITY.md`. Do not enable live processing until merchant eligibility and live webhook configuration have been independently verified.
