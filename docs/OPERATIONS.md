# Operations guide

What the site needs to accept donations, how to release it safely, and how to recover it after an outage.

**Who does what:** steps marked **[WordPress]** need the WordPress administrator. Steps marked **[Hosting]** need the Vercel project owner. Steps marked **[Domain]** need the person who manages the domain and email.

## How it fits together

The website runs on Vercel and keeps no data of its own. WordPress stores donation records, and an SMTP account sends the instruction emails.

Vercel can run several copies of the website at once. They coordinate through a lock in WordPress, provided by the plugin in [`wordpress/humble-vessel-donations`](../wordpress/humble-vessel-donations). No extra paid service is needed.

**If the plugin is missing, inactive, or donation records are public, the website refuses donations and tells the donor nothing was confirmed.**

## Release order

The order matters. Do not deploy the website first.

1. Restore the domain, WordPress and email.
2. Back up WordPress, then install the plugin and check donor privacy.
3. Set the environment variables.
4. Test on a preview deployment connected to test services.
5. Add the firewall rules in log mode.
6. Deploy to production and check it.

## Restore the domain and DNS

**[Domain]**

1. Check with the registrar whether `humblevesselfoundationandclinic.org` is still registered. Renew it if needed, and turn on automatic renewal.
2. In Vercel, open the project's **Domains** settings and copy the DNS records it asks for. Add them at the DNS provider.
3. Point `cms.humblevesselfoundationandclinic.org` to the WordPress host.
4. Confirm both addresses load over HTTPS with valid certificates.

## Restore WordPress

**[WordPress]**

1. Restore WordPress from the host or a backup. Update WordPress, its themes and its plugins.
2. In the dashboard, confirm the existing donation records are there. Note how many there are.
3. Set permalinks to anything other than **Plain**, so `/wp-json/` addresses work.
4. If WordPress has a new address, update `WP_URL`, the image addresses in `next.config.mjs`, and `app/api/files/[name]/route.ts`.

## Install the donations plugin

**[WordPress]**

1. Back up the database.
2. Zip the `wordpress/humble-vessel-donations` folder and upload it under **Plugins → Add New → Upload Plugin**, then activate it.
3. Create a separate WordPress account for the website with the **Editor** role. The plugin only accepts accounts that can edit other people's records.
4. Under that account's profile, create an Application Password. Use it for `WP_BASIC_USER` and `WP_BASIC_PASS`, and revoke any older one.
5. Check the installation. `curl` asks for the password, so it stays out of your command history:

   ```bash
   curl --user WEBSITE_ACCOUNT https://YOUR-WORDPRESS-ADDRESS/wp-json/humble-vessel/v1/status
   ```

   | Result | Expected |
   |---|---|
   | `records_private` | `true` |
   | `records` | The same total you noted earlier |
   | `fields_missing_from_rest` | Empty. Any field listed is registered elsewhere without REST access, and must be corrected there |

If `records` is lower than expected, the older records use a different record type. Stop and find where that type is registered. Its REST address must be `donation-intents`.

The plugin does not change or delete existing records.

## Donor privacy

Donation records contain names, email addresses and amounts.

**What the software does**
- New records are saved as **private**.
- The plugin blocks public access to all donation records, including older published ones, through pages, search, feeds, sitemaps and the REST API.
- The website does not store the donor's network address or put donor details in its logs.
- Confirmation pages and downloaded PDFs show no name or email. Confirmation and staff pages are kept out of search engines.

**What the WordPress administrator must do [WordPress]**
- [ ] Keep the plugin active. **Deactivating it can make older published records public again.** To take donations offline, revoke the website's Application Password instead.
- [ ] While signed out, open `/wp-json/wp/v2/donation-intents`. It must show a permission error.
- [ ] Clear page, CDN and REST caches after activation, because they may hold older public copies.
- [ ] Check search engines for old donation pages and request their removal.
- [ ] Give Administrator and Editor accounts only to people who need donor records, with two-factor sign-in.
- [ ] Encrypt backups and restrict who can open them.
- [ ] Decide how long to keep donor details. Older records may include a network address in `client_ip`, which can be removed.
- [ ] If records were public before, get advice on whether donors or a regulator must be told.

CSV exports contain donor details. Store them securely and delete them when finished.

The live chat widget runs on every page when its settings are present. Check its provider's privacy settings.

## Email

**[Domain]**

1. Use an SMTP account that may send as `FROM_EMAIL`. The site uses encryption from the start on port 465, and upgrades the connection when the server offers it on other ports.
2. Publish the SPF, DKIM and DMARC records your email provider gives you, and restore MX records for replies.
3. Send one test donation on a preview and confirm it does not arrive as spam.

Each email attempt is recorded before it is sent. If the connection drops before the mail server confirms, the record's `email_state` stays at `sending`. The donor is asked to download the PDF, and the site does not send a second copy by itself.

## Environment variables

**[Hosting]** Set these in Vercel. Mark passwords and tokens as sensitive, and use different values for Preview and Production. Never commit them.

| Variable | Needed for | If missing |
|---|---|---|
| `WP_URL` | Everything that reads WordPress, and the build. Must use HTTPS | The build fails |
| `WP_BASIC_USER`, `WP_BASIC_PASS` | Donation records | Donations are refused |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL` | Instruction emails | The pledge is saved, and the donor is asked to download the PDF |
| `SWIFT_BANK_NAME`, `SWIFT_BANK_ADDRESS`, `SWIFT_SWIFT_BIC`, `SWIFT_ACCOUNT_NUMBER`, `SWIFT_BENEFICIARY_NAME`, `SWIFT_BENEFICIARY_ADDRESS` | International donations | That option is refused |
| `RECONCILE_TOKEN`, `AUDIT_TOKEN`, `AUDITOR_TOKEN` | Staff access | That access stays closed |
| `VOLUNTEER_WEBHOOK_SECRET` | Volunteer webhook | The webhook is closed |

Optional:

| Variable | Default |
|---|---|
| `SMTP_PORT` | `587` |
| `FROM_NAME` | The clinic's name |
| `SWIFT_RECEIVE_CURRENCY`, `SWIFT_FIXED_FEE_USD` | `UGX`, `50` |
| `SWIFT_REFERENCE_PREFIX`, `MOBILE_REFERENCE_PREFIX` | `HV-`, `HV-MM-` |
| `AIRTEL_MERCHANT_CODE` | The clinic's public code. The donation pages also contain it, so change both |
| `WP_DONATION_INTENTS_ENDPOINT` | `/wp-json/wp/v2/donation-intents` |
| `HV_VOLUNTEER_TOKEN` | Sent with volunteer applications |
| `ORG_WEBSITE`, `ORG_WHATSAPP` | Contact details printed on PDFs |
| `NEXT_PUBLIC_*` | WhatsApp, chat, maps and review links. These are visible to visitors |

## Staff access

| Setting | Allows |
|---|---|
| `RECONCILE_TOKEN` | View, export, resend instructions and update records |
| `AUDIT_TOKEN` | View and export |
| `AUDITOR_TOKEN` | Resend instructions |

Create a different value for each with `openssl rand -hex 32`. Share them through a password manager. Replace them when someone leaves, then redeploy.

Sign in with the form at `/en/admin/reconcile`. Older `?token=` links still work, but can leave the token in browser history and server logs.

**Resend instructions:** `POST /en/admin/resend` with `{ "reference": "..." }`. The email always goes to the address on the record.
- `"force": true` sends again after an earlier or unconfirmed email. Check with the donor first.

**Update a record:** `POST /api/admin/intents/update` with `id` and any of `status`, `received_ugx`, `bank_tx_ref` or `notes`. Statuses are `pending`, `initiated`, `issued_instructions`, `succeeded` and `failed`.
- `"allowCorrection": true` changes the payment details of a donation already marked `succeeded`.
- `"allowSharedTransaction": true` accepts a bank reference already used by another donation.

## Firewall

**[Hosting]** The website limits requests, but each copy counts separately. Add rate limits in Vercel's firewall as well. They count per region, so treat them as approximate. Check how many rate-limit rules your plan includes.

Many mobile donors share one network address, so start generously and only log:

```bash
vercel firewall rules add "Donation requests" \
  --condition '{"type":"path","op":"pre","value":"/api/payments/"}' \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 100 \
  --rate-limit-keys ip --rate-limit-action log --yes

vercel firewall rules add "Staff requests" \
  --condition '{"type":"path","op":"re","value":"^/(api|en|lg)/admin/"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 60 \
  --rate-limit-keys ip --rate-limit-action log --yes

vercel firewall diff      # review
vercel firewall publish   # make live
```

After a few days, check the firewall traffic page. If only unwanted traffic matches, change the limit action to `rate_limit`, which returns "too many requests".

Do not challenge the volunteer webhook. WordPress calls it and cannot answer a browser check.

## Prepare a deployment

- [ ] CI passes on the exact commit being released. It covers types, tests, the production build and the plugin on a throwaway WordPress.
- [ ] `npm audit` shows no new advisories.
- [ ] The Vercel project uses a supported Node.js version, 20 or later. CI uses 24.
- [ ] A preview deployment uses **test** WordPress and email accounts, never production ones.
- [ ] On the preview, make one donation of each type and check the record, email and PDF.
- [ ] Submit the same donation twice and confirm there is one record and one email.
- [ ] Deactivate the plugin on the test site and confirm donors see the unavailable message.
- [ ] Confirm staff can sign in, export, resend and update.
- [ ] Note the current production deployment and take a WordPress backup.

## After deployment

Check straight away:

- [ ] The home, gallery and donation pages load.
- [ ] `POST` requests to `/api/notify/email` and `/api/payments/dev/test-intent` return 404.
- [ ] `/wp-json/wp/v2/donation-intents` shows a permission error while signed out.
- [ ] Staff can see older donation records.

Watch the Vercel logs for `[humble-vessel]`. These entries contain no donor details.

| Entry | Meaning | Action |
|---|---|---|
| `configuration_missing`, `configuration_invalid` | A setting is absent or wrong | Fix the named setting and redeploy |
| `wordpress_unreachable`, `wordpress_error` | WordPress is down or refused the request | Check WordPress. Status 401 or 403 means the account or its role, 404 means the plugin |
| `donation_storage_not_private`, `wordpress_filter_unavailable` | The plugin is inactive or overridden | Reactivate it before anything else |
| `wordpress_record_not_confirmed` | WordPress dropped a field | Check `fields_missing_from_rest` |
| `instructions_email_failed` | The mail server refused the email | Check SMTP, then resend |
| `instructions_email_unconfirmed`, `email_state_not_saved` | The email may have been sent | Check with the donor before resending |
| `interrupted_record_completed` | A retry finished a half-saved record | None |
| `lock_not_released` | A lock will expire by itself within 90 seconds | None, unless frequent |

Use an uptime monitor on the home page and on WordPress. Compare donation records with bank and Airtel statements each week, and set reminders for domain and certificate renewal.

## Roll back

**Do not roll back to a version released before the donation security changes (pull request #1).** Vercel's Instant Rollback would restore the older email and donation routes. Until a second safe release exists, fix problems with a new release, or pause donations:

- **Pause donations and keep the site up:** in Vercel's firewall, deny `POST` requests to paths starting with `/api/payments/`.
- **Stop all access to records:** revoke the website's Application Password in WordPress. Donors then see the unavailable message.

For later releases, use **Instant Rollback** in Vercel. It restores the earlier build with the environment variables it was built with, so replaced tokens or passwords may come back into use or stop working. Fix the cause and deploy again afterwards.

Keep the WordPress plugin active during a rollback. Only restore a WordPress backup if records are damaged, because newer donations would be lost. Export them first.
