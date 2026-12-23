# Crewtrail

**English** · [Español](README.es.md)

[![Tests](https://github.com/DemFlax/crewtrail/actions/workflows/tests.yml/badge.svg)](https://github.com/DemFlax/crewtrail/actions/workflows/tests.yml)

**Operations platform for tour companies.** One tool for the day-to-day of a
tours business: the tour calendar, which guide runs which tour, who is
available, shift swaps between guides, vendor costs per tour, and each
guide's monthly invoice.

**Live demo: https://crewtrail-demo.web.app** — click *Enter as manager* or
*Enter as guide*. No sign-up needed; the demo data resets every night.

> **In production:** [Spain Food Sherpas](https://spainfoodsherpas.com) runs its
> Madrid food tours on its own version of Crewtrail every day. This repository
> is the public build: real people, bookings and credentials have been removed,
> and the demo runs on its own Firebase project with invented data.

## The problem

A small tour company usually runs operations from a booking platform, a
shared calendar, spreadsheets and a lot of chat messages. The manager spends
hours each week assigning guides, chasing availability, reconciling what was
paid to restaurants and markets, and checking guide invoices by hand.
Mistakes are expensive: a tour with no guide, a guide paid twice, a vendor
cost that nobody recorded.

## What Crewtrail does

**For the manager**
- Calendar of every tour, with the guides assigned and the tours still
  missing one.
- Assign guides, split large groups into subgroups with several guides, and
  manage guide and vendor records.
- Vendor costs per tour, with tickets stored in Drive and rows written to a
  Sheets ledger.
- Monthly guide invoices generated automatically on day 1 from the tours
  each guide ran and a salary table by group size, with an approve / reject /
  upload-official-invoice flow and deadline reminders.
- Alerts when a busy afternoon slot justifies opening a second one and a
  guide is free for it, or when a guide drops availability that was already
  counted on.

**For guides**
- Their own dashboard: assigned tours, morning/afternoon availability, and
  their invoices.
- Shift trading: offer a shift, let another guide claim it, with expiry.
- Submit the vendor costs of a tour they ran.

**Demo-only features**
- One-click sign-in as manager or guide.
- *Simulate booking*: creates a random booking (tour, date, slot, guests) on
  the demo calendar, so the booking-driven flows can be tried without a real
  booking source.
- *Demo inbox*: every email the app would send (guest messages, invitations,
  invoice notifications, alerts) is written to an in-app inbox instead.
- Nightly reset from a seed file, so every visitor starts from a clean state.

In production, bookings come from [Bookeo](https://www.bookeo.com/) through a
[Make](https://www.make.com/) scenario; the integration code (slot blocking
and results handling) is kept in `functions/src/` with its tests, but the
demo uses simulated bookings instead.

## Stack

| Layer | Technology |
|---|---|
| Frontend | Plain HTML + JavaScript modules, [Vite](https://vitejs.dev/), [Tailwind CSS](https://tailwindcss.com/), service worker for offline use, English/Spanish UI, light/dark theme |
| Backend | [Firebase](https://firebase.google.com/): Hosting, Authentication with role claims, Firestore with security rules, 40 Cloud Functions on Node.js 22 (callable, HTTP and scheduled) |
| Google Workspace | An Apps Script Web App (Calendar, Drive, Sheets) called by Cloud Functions as a backend-to-backend proxy, with least-privilege scopes |
| Integrations | Bookeo + Make webhook (production), Google Calendar |
| Testing | Vitest, Jest + jsdom, `@firebase/rules-unit-testing`, Firestore emulator, GitHub Actions |

## Architecture

```
 Browser (manager / guide)
        |
        |--served by-->  Firebase Hosting (static HTML/JS bundle)
        |
        |--sign-in / role claims-->  Firebase Auth
        |
        |--reads/writes directly (per firestore.rules)-->  Firestore
        |
        |--calls-->  Cloud Functions (Node.js 22)
                       - callable/HTTP functions used by the frontend
                       - scheduled functions (nightly reset, invoices, alerts...)
                            |                              |
                            v                              v
                       Firestore                Apps Script Web App
                       (guides, shifts, vendors,  (calendar, Drive, Sheets)
                        vendor_costs,              - Calendar: tours as events
                        guide_invoices,            - Drive: tickets, invoices
                        trade_offers, ...)         - Sheets: vendor cost rows
```

Security model: the browser talks to Firestore directly, so access control
lives in `firestore.rules` (role-based, deny by default, with system
collections that only Cloud Functions can write). Anything that touches
money, other users or Google Workspace goes through a Cloud Function.

More detail — Firestore schema, the main flows and the Cloud Functions ↔
Apps Script contract — in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tests

About 500 automated tests, run on every push by
[GitHub Actions](.github/workflows/tests.yml):

| Suite | What it covers | Command |
|---|---|---|
| Cloud Functions (Vitest) | Invoices, salary ranges, shifts, trades, alerts, booking integration, demo reset and simulation | `npm run test:functions` |
| Web (Jest + jsdom) | Login, guide dashboard, manager screens, tour details, Apps Script contract | `npm run test:web` |
| Firestore emulator | Security rules for every role, plus integration tests against a real Firestore | `npm run test:emulators` |

`npm test` runs the first two; the emulator suite needs `firebase-tools`
and Java 11+.

## Run it yourself

See [docs/SETUP.md](docs/SETUP.md) for running it locally with the Firebase
emulators and for deploying your own copy. The brand (name, logo, colours,
contact email) is set in a single file, `brand.config.json`.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — schema, flows, contracts.
- [docs/SETUP.md](docs/SETUP.md) — local setup and deployment
  ([Spanish](docs/SETUP.es.md)).
- [docs/MANUAL.en.md](docs/MANUAL.en.md) — user manual
  ([Spanish](docs/MANUAL.es.md)).
- [docs/AI_CONTEXT.md](docs/AI_CONTEXT.md) — codebase reference for AI
  coding assistants.

## About

Designed, built and maintained by [@DemFlax](https://github.com/DemFlax)
for a real tour operation. Development is spec-first with AI
coding agents: each change starts from a written specification and sealed
acceptance tests, is built by one agent and reviewed by another from a
different provider.
