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
flowchart LR
    Donor -->|pledges an amount| Site[Next.js site]
    Site -->|creates pending record| WP[(WordPress)]
    Site -->|builds PDF| PDF[pdf-lib]
    PDF -->|attached to email| Mail[SMTP]
    Mail -->|instructions and reference| Donor
    Donor -->|pays outside the site| Pay[Airtel Money or bank]
    Pay -.->|staff check the payment| Staff
    Staff -->|reconcile dashboard| Site
```

## Engineering decisions

- **Record the pledge first.** The site saves a pending record before it sends instructions. Staff can still see a pledge if the email fails or the donor pays days later.
- **References for matching.** Every pledge gets a prefixed reference that appears in the email and PDF, giving staff something to search for when money arrives.
- **Separate staff access.** The dashboard accepts a reconcile token or a read-only audit token. Only the reconcile token can update a record.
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
| `SITE_URL` | Base URL used when sending SWIFT instructions |
| `AIRTEL_MERCHANT_CODE`, `MOBILE_REFERENCE_PREFIX` | Mobile money settings |
| `SWIFT_*` | Bank and beneficiary details shown to international donors |
| `RECONCILE_TOKEN`, `AUDIT_TOKEN`, `AUDITOR_TOKEN` | Staff access |
| `VOLUNTEER_WEBHOOK_SECRET` | Volunteer webhook verification |

Optional `NEXT_PUBLIC_*` variables configure the WhatsApp, chat, maps and reviews widgets.

### Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm start` | Serve the production build |

## Project structure

```
app/[locale]/    Localised pages, including donate and admin/reconcile
app/api/         Payment instructions, email, reconciliation and volunteer routes
components/      Shared interface components
lib/             WordPress clients, email, localisation and access checks
messages/        English and Luganda dictionaries
middleware.ts    Locale routing
```

## Known limitations

- Payments are confirmed by staff. The site does not collect money or receive payment callbacks.
- Weekly and monthly giving is saved as a preference and is not charged automatically.
- There is no automated test suite yet.

## Author

John Oluwaseyi · [Portfolio](https://johnseyi.github.io/) · [LinkedIn](https://www.linkedin.com/in/johnoluwaseyi/) · [Email](mailto:leojohnseyi@gmail.com)

## Licence

[MIT](LICENSE)
