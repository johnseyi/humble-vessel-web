# Humble Vessel Foundation and Clinic

Bilingual website and donation workflow for a community clinic in Bukasa, Wakiso District, Uganda. Built with Next.js, TypeScript and headless WordPress.

**Demo:** https://humble-vessel-web.vercel.app/en

![Donation page with local and international payment options](docs/donate-page.png)

## The problem

The clinic needed to accept support from local donors paying by mobile money and overseas donors paying by bank transfer, without a card gateway. Those payments arrive outside the website, so staff also needed a way to connect each one to the person who pledged it.

## Main features

- **English and Luganda** pages under `/en` and `/lg`, with a language toggle
- **Two ways to give:** Airtel Money merchant payment, or international SWIFT transfer
- **Payment instructions** generated as a PDF and emailed to the donor
- **Donation records** stored in WordPress with a unique payment reference
- **Reconciliation dashboard** where staff filter pledges and export them to CSV
- **Editable content:** services, stories, reviews and gallery images come from WordPress
- Volunteer applications, a transparency page, a sitemap and per-page metadata

## Technology stack

| Area | Tools |
|---|---|
| Application | Next.js 15 (App Router), React 19, TypeScript |
| Interface | Tailwind CSS, Framer Motion |
| Content and records | Headless WordPress REST API with ACF fields |
| Email and documents | Nodemailer, pdf-lib |
| Hosting | Vercel |

## Architecture

```mermaid
flowchart TD
    A[Donor pledges an amount] --> B[Next.js site]
    B -->|saves pending record| C[(WordPress)]
    B -->|emails PDF and reference| D[Donor pays by Airtel Money or bank]
    D --> E[Staff check the payment]
    C -->|reconciliation dashboard| E
```

## Engineering decisions

- **Record the pledge first.** The site saves a pending record before it sends instructions. Staff can still see a pledge if the email fails or the donor pays days later.
- **References for matching.** Every pledge gets a prefixed reference that appears in the email and PDF, giving staff something to search for when money arrives.
- **Separate staff access.** The dashboard accepts a reconcile token or a read-only audit token. Only the reconcile token can update a record.
- **Safe retries.** Each checkout has its own request ID, and a lock in WordPress lets one server work on a donation at a time. Submitting it again returns the same donation.
- **Honest failures.** Donors only see a confirmation for a stored record, and are told if the email could not be sent.
- **Localisation without a library.** [`middleware.ts`](middleware.ts) handles locale routing and [`lib/i18n.ts`](lib/i18n.ts) loads the dictionary for the current language.

## Getting started

You need Node.js, npm and a WordPress site that exposes the content types used in [`lib/wp.ts`](lib/wp.ts).

```bash
git clone https://github.com/johnseyi/humble-vessel-web.git
cd humble-vessel-web
npm install
```

Create `.env.local` using the settings below, then start the development server:

```bash
npm run dev
```

Open http://localhost:3000, which redirects to `/en`.

### Environment configuration

`WP_URL` must point to a reachable WordPress site. The home page and the production build both depend on it.

| Variables | Purpose |
|---|---|
| `WP_URL` | WordPress base URL |
| `WP_BASIC_USER`, `WP_BASIC_PASS` | WordPress Application Password, used to store donations |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Outgoing email |
| `FROM_EMAIL`, `FROM_NAME` | Email sender |
| `AIRTEL_MERCHANT_CODE`, `MOBILE_REFERENCE_PREFIX` | Mobile money settings |
| `SWIFT_*` | Bank and beneficiary details shown to international donors |
| `RECONCILE_TOKEN`, `AUDIT_TOKEN`, `AUDITOR_TOKEN` | Staff access |
| `VOLUNTEER_WEBHOOK_SECRET` | Volunteer webhook verification |

Donations also need the plugin in `wordpress/`. See the [operations guide](docs/OPERATIONS.md) for installation, donor privacy, release and recovery steps.

Optional `NEXT_PUBLIC_*` variables configure the WhatsApp, chat, maps and reviews widgets.

### Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm start` | Serve the production build |
| `npm run typecheck` | Check types |
| `npm test` | Run the donation and access tests |
| `npm run build:fixtures` | Create a production build using a local WordPress stand-in |
| `npm run test:wordpress` | Test the WordPress plugin in a throwaway container (needs Docker) |

The tests need Node.js 22.18 or later. They use local WordPress and email servers, and block connections to any other address. GitHub Actions runs them on every pull request.

## Project structure

```
app/[locale]/    Localised pages, including donate and admin/reconcile
app/api/         Payment instructions, email, reconciliation and volunteer routes
components/      Shared interface components
lib/             WordPress clients, email, localisation and access checks
tests/           Donation, email and staff access tests
wordpress/       Plugin that keeps donation records private and prevents duplicates
messages/        English and Luganda dictionaries
middleware.ts    Locale routing
```

## Known limitations

- Payments are confirmed by staff. The site does not collect money or receive payment callbacks.
- Weekly and monthly giving is saved as a preference and is not charged automatically.
- Automated tests cover the donation, email and staff routes, not the interface.
- Request limits are kept separately by each server instance, so a hosting firewall rule is also needed.

## Author

John Oluwaseyi · [Portfolio](https://johnseyi.github.io/) · [LinkedIn](https://www.linkedin.com/in/johnoluwaseyi/) · [Email](mailto:leojohnseyi@gmail.com)

## Licence

[MIT](LICENSE)
