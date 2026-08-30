# Humble Vessel

Website for **Humble Vessel Foundation and Clinic**, a community healthcare initiative serving Bukasa, Wakiso District, Uganda — affordable, accessible healthcare powered by community support and transparency.

**Live:** https://humblevesselfoundationandclinic.org

A bilingual (English / Luganda) Next.js site with real donation flows: donors can give by Ugandan mobile money (MTN / Airtel merchant code) or international SWIFT bank transfer, and every pledge is recorded as a donation intent that staff reconcile against actual payments in a small admin dashboard.

## Features

- **Bilingual EN / Luganda** — locale-prefixed routes (`/en`, `/lg`) with per-locale JSON dictionaries and a language toggle
- **Donation flows** — mobile money (MTN/Airtel merchant code) and SWIFT bank transfer; each initiation creates a donation intent, generates a payment-instructions PDF, and emails it to the donor
- **Admin reconcile dashboard** — list, update, and resend donation intents so offline payments can be matched to pledges
- **WordPress as headless backend** — services, stories, and reviews come from a WP install (ACF fields via REST); donation intents are stored as a WP custom post type through the REST API with Application Passwords
- Volunteer application flow with email notifications (plus a webhook endpoint)
- Contact and notification email via nodemailer, basic per-IP rate limiting on payment routes
- Gallery, transparency page, impact stats, testimonials, WhatsApp/chat buttons, Framer Motion animations
- SEO plumbing: `sitemap.ts`, `robots.ts`, per-locale metadata, cache/security headers in `vercel.json`

## Tech stack

- Next.js 15 (App Router, Turbopack) + TypeScript + React 19
- Tailwind CSS, Framer Motion
- nodemailer (email), pdf-lib (server-side PDF generation)
- Headless WordPress (content + donation-intent storage)
- Deployed on Vercel

## Implementation notes

- **i18n without a library:** localization is hand-rolled — `middleware.ts` redirects `/` to `/en` and rewrites unprefixed paths to the default locale, while `lib/i18n.ts` lazy-loads `messages/en.json` / `messages/lg.json` per request. No i18n dependency to keep the bundle small.
- **Offline-first payments:** rather than integrating a card gateway, the site issues a unique reference (e.g. `HV-MM-<timestamp>`), stores a pending intent in WordPress, and emails the donor a pdf-lib-generated instruction sheet for paying via merchant code or SWIFT. The admin reconcile screen closes the loop when money arrives.

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:3000 (you'll be redirected to `/en`).

Content and donation features need environment variables for the WordPress backend (`WP_URL`, Application Password credentials), SMTP/nodemailer settings, and payment details (merchant code, SWIFT account info). Without them the marketing pages still render.

## Project structure

```
app/
  [locale]/          # localized pages: home, about, donate (+ checkout/success),
                     # volunteer, gallery, contact, admin/reconcile
  api/
    payments/        # mobile-money & swift: initiate, pdf, email routes
    admin/           # auth, intent updates, reconcile listing
    notifications/   # receipt email
components/          # Hero, FeaturedPrograms, DonationPopup, LanguageToggle, ...
lib/                 # i18n, wp.ts (WP fetchers), wp-intents (donation intents),
                     # mailer, email templates, rate limiting, admin auth
messages/            # en.json, lg.json dictionaries
middleware.ts        # locale redirect/rewrite
```
