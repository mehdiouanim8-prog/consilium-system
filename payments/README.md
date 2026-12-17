# Consilium payments (private server configuration)

This directory contains private server-side commerce configuration. It is deliberately **not** included in `public-files.json`.

- `catalog.json` is the server-authoritative template price and fulfilment registry. It is loaded by `index.js` and synchronised into PostgreSQL `commerce_products` at startup.
- Do not move this directory into a public/static assets folder.
- Do not add provider credentials, webhook signing secrets, customer data, or bank documents to this directory or to Git.
- Change a product price here only after confirming the intended customer-facing price. `price_minor` is in the currency's minor units (49900 means USD 499.00). Increment `version` for every commercial change.
- Keep `deliverable_id` matched to a verified private file in `deliverables/manifest.json`.

Payment provider adapters and transaction code remain in the private root-level `payments.js` module because the existing Node application imports that path. The browser receives only the PayPal client ID and public eligibility result; the PayPal secret stays in Railway variables.
