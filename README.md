# Consilium Production Application

Node.js 20+ application with PostgreSQL, private website deliverables, applications, admin dashboard and template-commerce checkout.

## Start

- Install: `npm ci`
- Configure environment variables from `.env.example`.
- Start: `npm start`
- Database migrations run automatically at startup.

## Payments

Read [`PAYMENTS-GO-LIVE-TOMORROW.md`](./PAYMENTS-GO-LIVE-TOMORROW.md) before enabling payment credentials. Keep `payments/catalog.json` private and confirm its price records before going live. Provider secrets belong only in Railway variables, never Git.
