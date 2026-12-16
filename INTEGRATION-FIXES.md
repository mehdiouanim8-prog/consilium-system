# Consilium Command Center — integration repair notes

## Files changed

- `os.js`
  - Added configurable, validated provider API versions. Defaults: Meta Graph API `v27.0`; LinkedIn Marketing API `202611`.
  - Corrected the LinkedIn OAuth token exchange to send `application/x-www-form-urlencoded` and parse provider errors safely.
  - Corrected LinkedIn organization discovery to read `organizationTarget` (the field returned by the Organization ACL finder; retains `organization` as a compatibility fallback).
  - Added explicit HTTP-status validation for LinkedIn organization ACL and organization detail requests.
  - Added safer OAuth-state age validation, including rejection of timestamps too far in the future.
  - Improved Meta token exchange and Page discovery validation; failed Page webhook subscriptions are now logged rather than silently ignored.
  - Corrected Instagram conversation lookup to use the Instagram business-account ID rather than the Facebook Page ID.
  - Updated Graph API and LinkedIn version headers consistently in feed requests.
- `command.js`
  - Connection credential, connect, disconnect, and Page-switch actions now show API errors in the Connections screen instead of failing as unhandled browser promises.
  - Prevents repeated clicks while a connection request is running.
- `index.js`
  - Exposes optional `META_GRAPH_VERSION` and `LINKEDIN_VERSION` Railway environment overrides to the application.

## Railway configuration

The application defaults to:

- `META_GRAPH_VERSION=v27.0`
- `LINKEDIN_VERSION=202611`

These are optional overrides; do not set them unless you intentionally need to pin another supported version.

Keep `ADMIN_PASSWORD` configured. The encrypted connection vault derives its key from `CC_SECRET` when configured, otherwise from `ADMIN_PASSWORD`. If you add a new `CC_SECRET` to an existing deployment, set it to the current `ADMIN_PASSWORD` value to preserve access to already encrypted credentials. If you choose a different value, re-enter the provider credentials in Connections after deploying, because the old ciphertext cannot be decrypted with the new key.

## OAuth redirect URLs

Register the exact URLs below in the provider developer dashboards:

- Meta: `https://consilium.up.railway.app/api/oauth/meta/callback`
- LinkedIn: `https://consilium.up.railway.app/api/oauth/linkedin/callback`

The redirect URI must match exactly, including HTTPS, hostname, path, and trailing-slash behavior.

## Provider-side prerequisites that code cannot grant

- LinkedIn: the developer app must have the appropriate Community Management API product access and the consenting LinkedIn member must have the required organization role. LinkedIn's API version is monthly; `202611` is the latest release identified in the current version documentation.
- Meta: the app must have the necessary permissions and access level for the Pages and Instagram accounts being connected. App Review / Advanced Access and Business Verification may be required for assets outside the app's own roles/testers.
- A successful OAuth login is not proof that every Page webhook subscription succeeded. Check Railway logs for `Meta Page webhook subscription failed` if messages do not arrive.
- WhatsApp is not fully auto-provisioned by the current flow: the dashboard displays webhook setup instructions, but connecting a Facebook Page does not itself subscribe a WhatsApp Business Account to the app. WhatsApp Business Account ID, app webhook subscriptions, and the required WhatsApp permissions must be configured separately.

## Verification performed

- `node --check` passed for every JavaScript file in the project.
- No live Meta or LinkedIn OAuth exchange was performed: that requires the real provider App IDs/secrets, an active Railway deployment, provider-side product approvals, and an administrator's consent.
