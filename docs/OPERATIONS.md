# Operations guide

What the site needs to accept donations, and how to bring it back after an outage.

## What each part depends on

| Part | Needs | If it is missing |
|---|---|---|
| Home, gallery, contact and story pages | `WP_URL` | Pages that read WordPress may fail. The production build also needs it |
| Donation pledges and PDFs | WordPress with the donation record type, `WP_URL`, `WP_BASIC_USER`, `WP_BASIC_PASS` | Donors are told nothing was confirmed. No reference is given |
| International donations | All six `SWIFT_*` bank and beneficiary settings | The option returns "temporarily unavailable" |
| Instruction emails | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL` | The pledge is saved and the donor is asked to download the PDF |
| Staff access | `RECONCILE_TOKEN`, `AUDIT_TOKEN`, `AUDITOR_TOKEN` | That access stays closed |
| Volunteer webhook | `VOLUNTEER_WEBHOOK_SECRET` | The webhook is closed, except in local development |

`WP_URL` must use HTTPS, apart from a local address.

## Staff access

| Setting | Allows |
|---|---|
| `RECONCILE_TOKEN` | View, export, resend instructions and update records |
| `AUDIT_TOKEN` | View and export |
| `AUDITOR_TOKEN` | Resend instructions |

Use long random values and a different one for each setting. Sign in with the form at `/en/admin/reconcile`. Older `?token=` links still work, but they can leave the token in browser history and server logs.

**Resend instructions:** `POST /en/admin/resend` with `{ "reference": "..." }`. The email always goes to the address on the record. Add `"force": true` to send again.

**Update a record:** `POST /api/admin/intents/update` with `id` and any of `status`, `received_ugx`, `bank_tx_ref` or `notes`. Statuses are `pending`, `initiated`, `issued_instructions`, `succeeded` and `failed`. After `succeeded`, payment details only change when `"allowCorrection": true` is sent.

## WordPress requirements

The `donation-intents` record type must be available through the REST API to the Application Password user. These custom fields must be registered for REST, because WordPress silently ignores unregistered ones:

`amount`, `currency`, `method`, `status`, `reference`, `phone`, `network`, `locale`, `client_ip`, `notes`, `donor_email`, `donor_name`, `recurring_cadence`, `merchant_code`, `received_ugx`, `bank_tx_ref`, `mm_email_sent`, `swift_email_sent`

Donation records contain personal details. Confirm that WordPress does not return them to visitors who are not signed in.

## Restoring the domain and WordPress

1. Check with the registrar whether the domain is still registered, and renew it if needed.
2. Restore the DNS records for the website and for the WordPress address.
3. Confirm both addresses load over HTTPS with valid certificates.
4. Restore WordPress from the host or a backup, and confirm existing donation records are present.
5. Check that the Application Password still works, then set `WP_URL` to the restored address.
6. If email uses the same domain, restore its mail and sender records (MX, SPF, DKIM and DMARC).
7. Redeploy, because some pages are generated from WordPress during the build.

Image addresses in `next.config.mjs` and the file route also use the current WordPress address. Update them if it changes.

## Before each release

1. Run `npm run typecheck`, `npm test` and `npm run build`.
2. On a preview deployment connected to test WordPress and test email accounts, complete one donation of each type.
3. Stop the test WordPress site and confirm donors see the unavailable message.
4. Confirm staff can sign in, export and resend.

Rate limits are kept in memory by each server instance. Add a firewall rule at the hosting provider for `/api/payments/*` and `/api/admin/*` to enforce a site-wide limit.
