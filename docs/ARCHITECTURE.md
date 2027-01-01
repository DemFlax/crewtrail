# Architecture

This document describes the Firestore schema, the main flows, the contract
between Cloud Functions and the Apps Script, and the scheduled tasks, as
implemented today. See [README.md](../README.md) for the stack and how to
run the project.

## Firestore schema

Access rules below summarize `firestore.rules`; "Cloud Functions" means the
Admin SDK, which bypasses these rules entirely.

- **`guides/{guideId}`** — one guide (`nombre`, `email`, `estado`,
  `defaultDisponibilidad`). Read by any signed-in user; created/updated only
  by the manager.
  - **`guides/{guideId}/shifts/{fecha_slot}`** — one shift slot for that
    guide (`fecha`, `slot`, `estado`: `LIBRE` / `NO_DISPONIBLE` / `ASIGNADO`,
    plus `eventId`, `calendarPendingEventId`, `tourName`, `numPax`, `groupTour` once assigned). Read by
    the manager or that guide. The manager and Cloud Functions can write any
    field; the guide can only flip a `MAÑANA` slot between `LIBRE` and
    `NO_DISPONIBLE` (never touching an `ASIGNADO` slot, and never injecting
    other fields).
  - **`guides/{guideId}/fcmTokens/{tokenId}`** — read/write only by that
    guide (`firestore.rules`); no current code reads or writes this
    subcollection.
- **`vendors/{vendorId}`** — a vendor used by guides when logging tour costs
  (`nombre`, `email`, `estado`). Read by any signed-in user; written only by
  the manager.
- **`vendor_costs/{vendorCostId}`** — the vendor costs a guide logged for one
  shift (`shiftId`, `guideId`, `fecha`, `slot`, `numPax`, `vendors[]`,
  `totalVendors`, `salarioCalculado`, `editedByManager`, `editHistory[]`).
  Read by the manager or the owning guide. The guide can create their own
  (with the system fields fixed at their initial values) and can still edit
  `vendors`/`totalVendors` before the manager touches the record; the
  manager can create/update freely.
- **`guide_invoices/{invoiceId}`** — one guide's monthly invoice (`guideId`,
  `month`, `tours[]`, `totalSalary`, `status`, plus upload/approval fields).
  Read by the manager or the owning guide. Created only by Cloud Functions;
  the guide never writes here (approving, rejecting and uploading are Cloud
  Functions), and the manager can update it while the invoice is in a
  reviewable status.
- **`trade_offers/{offerId}`** — a shift a guide gives away or claims
  (`type`, `status`, `offerGuideId`/`claimGuideId` and related fields,
  `expiresAt`). Read by any guide or the manager; all writes go through
  Cloud Functions.
- **`vendor_reports/{reportId}`** — manager-readable, no client writes
  (`firestore.rules`); no current code writes this collection.
- **`bookeo_blocks/{blockId}`** — internal state for the Bookeo polling code
  in `functions/src/bookeo-rate-limiting.js`, which is not exported from
  `functions/index.js` and so is not deployed; read by signed-in users,
  written only by Cloud Functions.
- **`bookeo_email_state/{stateId}`** — manager-readable, no client writes
  (`firestore.rules`); no current code writes this collection.
- **`webhookLogs/{logId}`** — a log entry per processed Bookeo/Make webhook
  call (`shiftId`, `action`, `operationId`, `payload`, `responseStatus`,
  `responseData`, `ignored`, `emailStatus`, `timestamp`), written by the same
  not-deployed Bookeo code (`functions/src/bookeo-rate-limiting.js`). No
  explicit rule, so the deny-all fallback blocks every client read and write.
- **`notifications/{notificationId}`** — a log entry for each guide
  invitation/reactivation email the demo inbox sends (`guiaId`, `tipo`,
  `emailTo`, `status`, plus `invitationLink` or `errorMessage`,
  `createdAt`), written by `functions/src/guides-auth.js`. No explicit rule,
  so the deny-all fallback blocks every client read and write.
- **`config/{docId}`** — manager-only configuration, e.g. `config/salary_table`
  (the pax-to-pay ranges used to compute `salarioCalculado`).
- **`system_locks/{lockId}`** — manager-readable, no client writes
  (`firestore.rules`); no current code writes this collection.
- **`second_turn_alerts/{fecha_slot}`** — state for the second-turn alert
  (see below): `fecha`, `slotA`, `slotB`, `pax`, `emailStatus`,
  `guideOpportunityActive`. Manager-readable, Cloud Functions-only writes.
- **`guide_availability_requests/{requestId}`** and
  **`guide_availability_notifications/{notificationId}`** — internal queues
  for the afternoon-availability flow; no client access at all.
- **`vendor_arrival_alerts/{alertId}`** — manager-readable, Cloud
  Functions-only writes.
- **`demo_inbox/{messageId}`** — every message the demo would otherwise
  email out (`to`, `subject`, `text`, `html`, `source`, `sendAt`,
  `createdAt`, and `attachments` with the file names when it has any).
  Manager-readable only; written only by Cloud Functions
  (`functions/src/demo-mail.js`).
- **`demo_meta/{metaId}`** — demo bookkeeping docs, manager-readable only,
  Cloud Functions-only writes: `demo_meta/reset` (nightly reset lock:
  `startedAt`/`finishedAt`) and `demo_meta/simulate` (rolling timestamps used
  to rate-limit "Simulate booking").

Three collections the demo code also uses have no explicit rule, so the
rules file's deny-all fallback blocks every client read and write and only
Cloud Functions can touch them: **`demo_bookings/{bookingId}`** (one
simulated booking, written by `demo-simulate.js`), **`tour_guide_groups/{hash}`**
(the per-event guide group written by `tour-guide-groups.js`), and
**`vendor_ticket_hashes/{guideId_hash}`** (duplicate-ticket-image detection
written by `proxy-appsscript.js`).

## Flows

### Guide assignment

1. The manager picks a guide for an unassigned tour in
   `public/js/manager-unassigned-tours.js`, which first checks no other
   guide already holds `ASIGNADO` on that date/slot, then runs a Firestore
   transaction that re-checks the target shift and the other slots in the
   same block before setting `guides/{guideId}/shifts/{fecha_slot}.estado`
   to `ASIGNADO` with the `eventId` and `tourName`, plus
   `calendarPendingEventId` (same value as `eventId`).
2. On success, the client calls the `proxyAddGuideToEvent` Cloud Function
   (`functions/src/proxy-appsscript.js`), which asks the Apps Script to add
   the guide as an attendee of the calendar event (`addGuideToEvent` in
   `Código.js`). Only a confirmed answer removes `calendarPendingEventId`
   (`confirmGuideInvitation` in `public/js/calendar-api.js`); while it matches
   `eventId` the calendar shows the shift as not invited and can resend.

### Simulated booking

`functions/src/demo-simulate.js`'s `simulateBooking` callable (manager-only):
picks a random tour from the seed data, a random date 1-14 days out, a
random time slot from `SLOT_TIMES`, and a random pax count from 2 to 12,
reserves a
`demo_bookings/{bookingId}` document inside a transaction that also enforces
a 20-per-hour rate limit (`demo_meta/simulate`), then asks the Apps Script's
`createDemoBooking` action to create the calendar event (idempotent on
`bookingId`, with one retry on an ambiguous failure), marks the booking
`confirmed` with its `eventId`, and finally writes the guest's pre/post-tour
messages to `demo_inbox` via `demo-mail.js`'s `writeBookingEmails` (a mail
failure here does not undo the confirmed booking).

### Day-1 guide invoices

`functions/src/guide-invoices.js`'s `generateGuideInvoicesForMonth`: for
each active guide, it collects that guide's `vendor_costs` for the previous
month, computes each tour's pay from `config/salary_table`, aggregates them
into one `guide_invoices/REPORT_{guideId}_{month}` document, and emails the
manager a summary through `demo_inbox` (or a "no data" notice if no guide
had any costs that month). The report is written with Firestore's
`create()`, which fails if the document already exists: if the scheduled
run and `manualGenerateGuideInvoices` overlap, the second one skips that
report instead of overwriting it, and does not count it as an error.

### Second-turn alert

`functions/src/second-turn-alerts.js`'s `checkSecondTurnAlerts`: fetches
assigned and unassigned tours from the Apps Script
(`getAssignedTours`/`getUnassignedTours`), groups them by date and slot
(`second-turn-alerts-logic.js`), and for each date where one afternoon slot
is at or above the guest threshold and another afternoon slot nearby is
still empty, checks `afternoon-guide-availability.js` for a free guide and,
if the same decision has not already been notified (deduplicated by a hash
stored on `second_turn_alerts/{fecha}_{slotB}`), writes a notice to
`demo_inbox` suggesting the manager open that second slot.

### Nightly reset

`functions/src/demo-reset.js`'s `resetDemoHandler`, guarded by a
`demo_meta/reset` lock: reads `functions/demo-data/seed.json`, validates and
builds the day's demo state in the pure `buildDemoState` (discarding any
invalid row and logging a `seed: ...` warning for each one; aborting
entirely if the manager row is invalid), then `applyDemoState`: rebuilds the
Apps Script demo calendar through `resetDemoCalendar` first (aborting before
touching Firestore if that fails), links the real event IDs back into the
generated shift and trade-offer documents, recursively deletes every demo
collection (including ones a visitor's actions may have left data in), bulk-
writes the new documents, recreates the seed Auth accounts with their
claims, deletes any other Auth account but only when running in the
Firebase project declared by the `DEMO_FIREBASE_PROJECT_ID` deploy parameter
(otherwise it logs that accounts were left untouched), and writes the
guest messages for upcoming bookings to `demo_inbox`.

## Cloud Functions ↔ Apps Script contract

`functions/src/proxy-appsscript.js` calls the Apps Script Web App
(`Código.js`'s `doGet`/`doPost`) over HTTPS, authenticating every request
with an `apiKey` parameter checked against the `API_KEY` script property.
`doGet` dispatches on an `endpoint` query parameter (defaulting to
`validateTour` when none matches):

- `addGuideToEvent`, `removeGuideFromEvent` — add/remove a guide attendee on
  a calendar event.
- `getEventDetails` — event summary, start time, and parsed guest list.
- `getAssignedTours`, `getUnassignedTours` — tours in a date range, with or
  without a guide attached.
- `getGuideAssignmentCount` — per-guide assignment counts in a date range.
- `getVendorCosts` — rows from the vendor cost spreadsheets of the requested
  years, optionally filtered (see "Yearly storage" below).
- `uploadInvoice` — see `doPost`'s `uploadInvoice` action below (same
  handler, reachable from either verb).
- `checkEventsStatus` — used by the cancellation-sync code to check whether
  events still exist/are cancelled.
- `resetDemoCalendar` — replaces every event on the demo calendar: validates
  the `apiKey`, validates each incoming event, creates the calendar again if
  it was deleted, inserts the new events first
  (rolling them back if any insert fails), then deletes every previous
  non-cancelled event. `functions/src/shared.js`'s `callAppsScript` sends
  this endpoint as a GET request (only `createDemoBooking` goes by POST), so
  this is the path the nightly reset actually uses, even though `Código.js`'s
  `doPost` also dispatches to the same handler (see below).
- *(no endpoint matches)* — falls back to `validateTour`: checks whether a
  calendar event exists at a given date/slot.

`doPost` reads a JSON body and dispatches on `endpoint` or `action`:

- `uploadSingleVendorTicket`, `writeVendorCostsToSheet` — current
  vendor-cost upload path (one ticket image to Drive, then a batched row
  write to the vendors Sheet).
- `uploadVendorTickets` — legacy, multi-ticket version of the same upload,
  kept for compatibility.
- `uploadGuideInvoice`, `deleteGuideInvoice`, `downloadGuideInvoice`,
  `uploadInvoice` — guide invoice PDF storage in Drive. The files
  are private: guides and the manager get them through the
  `getOfficialInvoicePdf` callable, and `downloadGuideInvoice` only returns
  files inside the invoices folder.
- `checkEventsStatus` — same as the `doGet` endpoint, reachable by POST too.
- `resetDemoCalendar` (as `action` or `endpoint`) — same handler as the
  `doGet` endpoint above, reachable by POST too, but not the path the
  nightly reset uses.
- `createDemoBooking` — creates one calendar event for "Simulate booking",
  idempotent on the given `bookingId` (a retry that hits a duplicate ID
  returns the existing event instead of erroring).
- anything else — an "Unknown endpoint/action" error response.

### Yearly storage

- **Folders**: tickets and guide invoices go to root / year / month. A month
  folder that already exists directly in the root keeps being used there.
- **Vendor costs**: `VENDORS_SHEET_ID` holds the costs up to 2026. Each later
  year has its own spreadsheet, created with its first cost, and its ID is
  kept in the `VENDORS_SHEET_ID_<year>` script property. The new file belongs
  to the account that runs the Web App: if the original spreadsheet was shared
  by hand with other people, share the new one with them too.

## Scheduled tasks

The seven scheduled (`onSchedule`) Cloud Functions exported from
`functions/index.js` today:

| Function | Schedule | Time zone |
|---|---|---|
| `resetDemo` (`functions/src/demo-reset.js`) | `0 3 * * *` (03:00 daily) | Europe/Madrid |
| `checkSecondTurnAlerts` (`functions/src/second-turn-alerts.js`) | `0 9 * * *` (09:00 daily) | Europe/Madrid |
| `checkUploadDeadlines` (`functions/src/cron-vendor-checks.js`) | `0 9 * * *` (09:00 daily) | Europe/Madrid |
| `checkMissingCosts` (`functions/src/cron-vendor-checks.js`) | `0 9 * * *` (09:00 daily) | Europe/Madrid |
| `expireTradeOffers` (`functions/src/trades.js`) | `0 * * * *` (hourly) | Europe/Madrid |
| `generateGuideInvoices` (`functions/src/guide-invoices.js`) | `1 0 1 * *` (00:01 on the 1st) | UTC |
| `generateMonthlyShifts` (`functions/src/shifts.js`) | `0 2 1 * *` (02:00 on the 1st) | UTC |

Two other `onSchedule` functions exist in `functions/src/` but are not
exported from `functions/index.js`, so they are not deployed:
`sendVendorArrivalAlerts` (`functions/src/vendor-arrival-alerts.js`) and
`checkPendingBookeoBlockIds` (`functions/src/bookeo-rate-limiting.js`).
`functions/src/sync-cancellations.js` defines a `syncCancellationsJob`
handler and its schedule parameters, but only its `manualSyncCancellations`
callable is exported and wired up.
