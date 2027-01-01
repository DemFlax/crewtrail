# Crewtrail — user manual

This manual describes every screen of the app as it behaves today: what each
screen is for, what each option does, how it behaves in each state, the
messages a user can see, and what to do about them. For installation and
deployment steps see [SETUP.md](SETUP.md) and
[docs/ARCHITECTURE.md](ARCHITECTURE.md). Quoted texts are copied from the
code; where a text differs from this manual, the code is authoritative
(cited as `file:lines`).

## Who uses the app

- *A manager* runs the day-to-day of the tours business: the calendar, who
  guides which tour, guide and vendor records, vendor costs, and monthly
  guide invoices.
- *A guide* sees their assigned tours, sets their morning availability,
  trades shifts with other guides, and tracks their own invoices.
- *A demo visitor* (anyone trying this public build) enters as either role
  with one click from the login page, with no account of their own.
- *Whoever reuses this project* edits `brand.config.json` (the name, tagline,
  logo, colors, and contact email shown everywhere) and
  `functions/demo-data/seed.json` (the demo's guides, tours, vendors, and
  bookings) before building and deploying; see "Customizing the brand and
  the demo data" below.

## Signing in

### Login page (`public/login.html`)

Two one-click demo buttons sit above the normal sign-in form:

- `#demo-login-manager` — "Enter as manager" (`public/login.html:36`).
- `#demo-login-guide` — "Enter as guide" (`public/login.html:37`).

Clicking either one disables both demo buttons and the "Sign In" button
(`public/login.html:118-126`, `beginSignIn`) and the clicked button's label
changes to "Signing in…" (`public/login.html:149`). The click calls the
`demoSignIn` Cloud Function with `{ role }` (`functions/src/demo-auth.js`),
signs in with the returned custom token, and redirects by role to
`/manager.html` or `/guide.html` (`public/login.html:138-143`,
`redirectForRole`). If it fails, both demo buttons and "Sign In" are
re-enabled and the page shows "Could not sign in to the demo. Try again."
(`public/login.html:156-159`).

Below the demo buttons, the normal "Email"/"Password" form signs in with
`signInWithEmailAndPassword`. While it waits for the result, the **Sign In**
button always reads "Iniciando..." — that label is hard-coded in Spanish and
shows even when the page's language is English (`public/login.html:172`). On
failure it shows one of: "Incorrect email or password", "User not found",
"Too many attempts. Try again later", or, for any other error, the error's
own message — which is "Sign in failed" by default
(`public/login.html:180-190`), or "Role not configured" if the account's
custom claim is neither `manager` nor `guide` (`public/login.html:142`,
`redirectForRole`). A **Forgot your password?** link goes to
`forgot-password.html`.

In Spanish, the demo buttons read "Entrar como manager" / "Entrar como
guía", the loading label is "Entrando…" and the error is "No se ha podido
entrar en la demo. Inténtalo de nuevo." (`public/login.html:109-111`).

### Forgot password (`public/forgot-password.html`)

The heading reads "Reset Password" with the subtitle "Enter your email to
receive a reset link", a single "Email" field, and a **Send Reset Link**
button; a **← Back to sign in** link returns to `login.html`
(`public/forgot-password.html:30-31,58,69`). Submitting with an empty field
shows "Please enter your email" without calling the server
(`public/forgot-password.html:111`). Otherwise the button is disabled, its
label becomes "Sending..." and a spinner below it shows "Creating reset
link..." (`public/forgot-password.html:64,69,116`) while it calls the
`requestPasswordReset` Cloud Function with `{ email }`
(`functions/src/demo-auth.js`) instead of sending a real email:

- for a normal account, the function generates a password-reset link with
  `getAuth().generatePasswordResetLink` and writes it to the demo inbox
  (§"Demo inbox" below) instead of emailing it, and the page shows "Reset
  link sent to the demo inbox." (`public/forgot-password.html:125`,
  `functions/src/demo-auth.js:75`);
- for one of the seed demo accounts it does nothing and returns "Demo
  accounts cannot change their password." (`functions/src/demo-auth.js:56`),
  shown as-is on the page;
- for a malformed address it shows "Invalid email"
  (`public/forgot-password.html:143`, `functions/src/demo-auth.js:79`);
- for any other failure — including an email with no account at all, since
  the page's email/password-specific error mapping
  (`public/forgot-password.html:138-148`) does not recognize the error code
  a callable function actually returns for that case — it shows "Could not
  create a reset link. Try again." (`public/forgot-password.html:133`,
  `functions/src/demo-auth.js:80`).

The page shows a success or error banner in the `#success`/`#error` boxes
(`public/forgot-password.html:34`).

### Set password (`public/set-password.html`) and finish sign-up (`public/completar-registro.html`)

`set-password.html` verifies the reset/invitation code from the link
(`verifyCode`, `public/set-password.html:384-413`) and shows an "The link
has expired" panel if it is no longer valid
(`public/set-password.html:25-77`, `#expired-section`), otherwise the
password form. After a successful guide invitation it shows a welcome
interstitial and counts down to a redirect to the guide dashboard
(`showGuideWelcomeInterstitial`, `startGuideRedirectCountdown`,
`public/set-password.html:284-287`, `public/set-password.html:289-303`, `public/set-password.html:305-320`).

`completar-registro.html` finishes a guide sign-up from an email-link
invitation: "Verifying your invitation..." while it checks the link, then
either "Registration complete!" and "Redirecting to your dashboard..." or an
error (`public/completar-registro.html:23-40`, `handleEmailLink`,
`public/js/completar-registro.js:18-104`). Every invitation and
password-reset link used by these two pages is written to the demo inbox,
never emailed (`functions/src/guides-auth.js`, `functions/src/demo-auth.js`).

## Manager screens

All manager pages share a top menu (`public/js/manager-menu.js`,
`initMenu`) with links to Calendar, Assignments, Pending, Guides, Vendors,
Invoices, and Demo inbox, a language switch, a theme switch, and a
**Log out** button (`public/js/manager-i18n.js:13`, `public/js/manager-i18n.js:26`) that signs out and
returns to `/login.html`.

### Calendar (`public/manager.html`)

The manager's main screen: a month calendar of shifts
(`public/js/manager-dashboard.js`, `loadCalendar`/`renderCalendar`), with a
guide filter and a status filter (`initFilters`). Each day shows a badge per
shift slot; clicking a shift opens the assign/unassign actions for it
(`handleShiftAction`, `public/js/manager-dashboard.js:596-695`), showing
"Shift released successfully" when unassigning, or while assigning
"Validating tour in Calendar..." then "Adding guide to the Calendar
event..." followed by "Shift assigned and invite sent". Until Calendar confirms
the invite, also if the page was closed halfway or the invite failed, the shift
is amber ("⏳ NOT INVITED") and offers "✉ Send invitation"; a shift already
taken shows "ERROR: Shift already assigned to `<guide>`", one with no
matching tour shows "ERROR: No tour exists at that time", and any other
failure is prefixed "Error: " (`public/js/manager-dashboard.js:50-58,88-96,600-694`).
On narrow screens the calendar becomes an accordion by date
(`renderMobileAccordion`).

A **Simulate booking** button (`#simulate-booking`,
`public/manager.html:213`) is visible only to the manager role
(`public/js/demo-simulate.js:40-44`). Clicking it:

1. disables the button and shows "Creating booking…" next to it
   (`#simulate-status`, `renderSimulateStatus`,
   `public/js/demo-simulate.js:16-27`);
2. calls the `simulateBooking` Cloud Function (manager-only; it enforces a
   rate limit of 20 simulated bookings per hour site-wide,
   `functions/src/demo-simulate.js`);
3. on success, re-enables the button and shows "Booking created: `<tour>`
   on `<YYYY-MM-DD>` at `<HH:MM>`." in green (`--t-exito`); the new booking
   appears on the calendar right away, but its two guest messages (§"Demo
   inbox" below) do not appear in the inbox until their scheduled time, 18
   hours before and 12 hours after the tour — since the booking is always
   for tomorrow at the earliest, neither message is visible yet
   (`functions/src/demo-mail.js:21-45`, `public/js/demo-inbox.js:46`);
4. on failure, shows "Could not create the booking. Try again." in red; if
   the 20-per-hour limit was hit, it shows "Booking limit reached (20 per
   hour). Try again later." instead.

In Spanish the button reads "Simular reserva" and the messages are
"Creando reserva…", "Reserva creada: `<tour>` el `<YYYY-MM-DD>` a las
`<HH:MM>`.", "No se ha podido crear la reserva. Inténtalo de nuevo." and
"Límite de reservas alcanzado (20 por hora). Inténtalo más tarde."
(`public/js/demo-simulate.js:8-13`).

### Assignments (`public/manager-assignments.html`)

Lists assigned tours for a month/year, filterable by guide
(`public/js/manager-assignments.js`, `initFilters`, `loadAssignments`).
States: "Loading assignments..." while loading
(`public/manager-assignments.html:287-288`), and an empty state "No
assignments" / "No assigned tours were found for this period."
(`public/manager-assignments.html:300-303`) when the filtered list is
empty. Each card can be expanded/collapsed (`toggleAssignment`,
`public/js/manager-assignments.js:371-378`) to show the guest list, with a
**Copy phone** action that shows a "Phone copied" toast
(`public/js/manager-assignments.js:391`). A **Manage multiple guides**
button (`createTourGuideGroupButton`, `public/js/manager-assignments.js:365`,
`public/js/tour-guide-group-manager.js`) opens a window to split a tour's
guests across several guides' subgroups — see "Guide subgroups" below.

### Pending tours (`public/manager-unassigned-tours.html`)

Lists tours that still need a guide (`public/js/manager-unassigned-tours.js`,
`loadUnassignedTours`), with a per-tour list of guides available for that
date/slot (`getAvailableGuides`, `isGuideAvailableForTour`). "Loading
tours..." while loading; when nothing is pending it shows "Everything
assigned!" / "No tours pending assignment" with a **Back to Dashboard**
link (`public/manager-unassigned-tours.html:260-267`). Assigning a guide
from this screen runs the same transaction and Apps Script call as the
calendar's assignment flow (`assignGuide`,
`public/js/manager-unassigned-tours.js:529-695`), and shows "Tour assigned
successfully!" or, if the guide's Google Calendar invite failed while the
assignment itself was saved, "Tour assigned in the system, but it could NOT
be added to the guide Google Calendar. In the main
panel calendar, open the shift and choose "Send invitation"."
(`public/js/manager-unassigned-tours.js:37-38,628-637`). Each pending tour
also has a **Manage multiple guides** button
(`public/js/manager-unassigned-tours.js:514`,
`public/js/tour-guide-group-manager.js`) — see "Guide subgroups" below.

### Guide subgroups

The **Manage multiple guides** button, on both the Assignments and Pending
tours screens, opens a window titled "Guides and subgroups"
(`public/js/tour-guide-group-manager.js:5-16,40-50`) while it shows "Loading
availability…". It explains "Select the guides and the pax for each
subgroup. Their sum must match the event total.", shows the "Event pax"
total, and lets the manager pick guides and a pax count per subgroup, with a
**Split pax equally** shortcut; each guide row can show "Has another tour",
"Inactive guide", or "Unavailable or missing shifts" instead of being
selectable, and an already-synced row shows "Invited in Calendar; not yet
assigned in the app". A **Save allocation** button is disabled until the
"Allocated pax" match the event total ("Enter whole pax numbers between 1
and 99 for each guide. Their sum must match the event total." otherwise, or
"Calendar has no valid pax total. Correct the event pax before saving." if
the event itself has no usable total); saving with no guide selected asks
"This will remove every assignment for this event. Continue?". On success it
shows "Allocation saved and invitations synchronized.", or "No guides
available." if there is nothing to assign; if the Calendar invites could not
all be sent it shows "The allocation is saved in the app. Some Calendar
invitations or removals are pending; you can retry them." with a **Retry
Calendar** button, and a currently-syncing event shows "This event is being
synchronized. Wait and reload the allocation." with a **Reload
availability** button. Any other failure shows "The operation could not be
completed." (`public/js/tour-guide-group-manager.js:5-16`).

### Tour details (`public/tour-details.html`)

Opened from the calendar/pending-tours screens for one event: shows the
tour's guest details (`getTourGuestDetails`), with a **Copy phone** action
that shows "Phone copied". Loading shows "Loading details...". A missing or
inactive guide account shows "Error" with, respectively, a generic failure
or "Inactive account". A failed load shows one of: "Session expired" /
"Your session has expired. Redirecting..." (then returns to the login
page); "Tour not found" / its message; "Slow connection" / its message,
with a **Retry** button; or "Error loading details" / "Could not connect.
Try again.", also with **Retry** (`handleError`, `showErrorState`,
`public/js/tour-details.js:1661-1694`). A non-standard time slot shows
"⚠️ Non-standard schedule detected. Verify with manager."
(`public/js/tour-details.js:911`).

The manager or the assigned guide can record vendor costs for that shift
with a per-vendor amount and an optional ticket photo
(`renderVendorCostsForm`, `handleVendorCostsSubmit`,
`public/js/tour-details.js:906-979`, `public/js/tour-details.js:981-1013`,
`public/js/tour-details.js:1015-1101`, `public/js/tour-details.js:1103-1144`,
`public/js/tour-details.js:1146-1148`, `public/js/tour-details.js:1150-1183`,
`public/js/tour-details.js:1185-1197`, `public/js/tour-details.js:1199-1212`,
`public/js/tour-details.js:1214-1230`,
`public/js/tour-details.js:1232-1579`). Submitting before 2.5 hours after
the tour's start shows "You can only register costs 2.5 hours after the
tour. `<n>`h left."; with no pax it shows "Number of PAX is required
(1-99)"; with no vendor amount and photo it shows "You must register at
least one vendor with amount and photo"; a vendor already registered by
someone else shows "All selected vendors were already registered. There
are no new vendors to save." or, if only some were, "Some selected vendors
were already registered and will be skipped in this submission." A
duplicate ticket photo shows "Duplicate file", an unreadable one shows
"Error reading file", and one over 20 MB shows "Archivo demasiado grande
(max 20MB)" (unreplaced Spanish text even in the English build,
`public/js/tour-details.js:1157`). On success it shows "✅ Costs saved
successfully" in a result window titled "Success"; any other failure shows
its message in a result window titled "Error" — "Error saving costs:
`<details>`" for an unexpected one (`showResultModal`,
`public/js/tour-details.js:1788-1832`). Ticket photos are compressed in the
browser before upload (`compressImage`, `public/js/tour-details.js:1585-1632`).

### Guides (`public/manager-guides.html`)

A guide directory (`public/js/manager-guides.js`, `loadGuides`,
`createGuideCard`). The **Create Guide** button (`guides.createButton`,
`public/js/manager-guides.js:24`, `public/js/manager-guides.js:58`) opens a form with Name,
Email, Phone, DNI, Address, and Bank Account fields
(`public/manager-guides.html:205-283`); submitting it creates the guide and
sends an invitation, which is written to the Demo inbox instead of emailed,
and shows "Guide created successfully" (or "Error: A guide with that email
already exists (active)" if one does, "Guide reactivated successfully" if
that existing guide was inactive, or "Error saving guide" on any other
failure); editing shows "Guide updated successfully"; deleting shows
"Deleting guide..." then "Guide deleted successfully", or "Guide not
found"/"Error loading guide"/"Error deleting guide"
(`public/js/manager-guides.js:37-52,71-86`). A running count of guides is
shown next to the title (`updateGuidesCount`). Each card has a **View as** button
(`guides.viewAs`, `public/js/manager-guides.js:37,71,175`,
`window.impersonateGuide`) that opens `guide.html` for that guide with
`?impersonate=<guideId>` in the URL; the guide dashboard then shows a
yellow "Viewing as: `<guide name>`" banner with a **Back to Manager** button
(`showImpersonationBanner`, `public/js/guide-dashboard.js:50,84-85,151-169`).
The same `impersonate` parameter follows the manager into
`tour-details.html`, `my-invoices.html`, and `guide-trades.html`, each
showing its own matching banner (`public/js/guide-invoices.js:98,174-176`,
`public/js/guide-trades.js:109-110,214-216`).

### Vendors (`public/manager-vendors.html`)

A vendor directory with drag-to-reorder cards
(`public/js/manager-vendors.js`, `handleDragStart`/`handleDrop`/
`reorderVendors`). **Create Vendor** (`vendors.createButton`,
`public/js/manager-vendors.js:23`, `public/js/manager-vendors.js:69`) opens a form (Name, CIF, Address,
Email, shown as "Name required" if the name is left blank); each card can
be edited or deactivated (with a confirmation modal, "Confirm deactivation"
/ **Deactivate** (`vendors.confirmTitle`, `vendors.confirmAction`,
`public/js/manager-vendors.js:60-61`, `public/js/manager-vendors.js:106-107`)).
Creating, editing, or deactivating a vendor shows "Vendor created
successfully", "Vendor updated successfully", or "Vendor deactivated
successfully", or "Error saving vendor"/"Error deactivating vendor" on
failure (`public/js/manager-vendors.js:63-66,98-112`). **Costs**
(`vendors.costs`, `public/js/manager-vendors.js:45`,
`public/js/manager-vendors.js:91`) opens a per-vendor costs table filtered
by month/year, with "Loading costs..." while loading ("Error loading costs"
on failure), an empty state "No costs registered for this vendor" / "Costs
will appear when guides register them" (`public/js/manager-vendors.js:81-82,100`),
and an **Export CSV** button (`vendors.filters.export`, `exportCostsCSV`,
`public/js/manager-vendors.js:552-586`) that shows "No data to export" with
nothing to export, or "CSV exported successfully".

### Invoices (`public/manager-invoices.html`)

The monthly guide-invoice review screen (`public/js/manager-invoices.js`).
`loadInvoices`/`renderInvoices` list each guide's invoice for the selected
month with its tours (`renderToursTable`); the manager can edit a tour's pay
before approving (`updateTourField`, `deleteTour`,
`updateModalTotal`), approve an invoice with or without an uploaded PDF
(`approveCurrentInvoice`, `ensureApproveWithoutInvoiceButton`), or resend the
accounting notification (`ensureResendAccountingButton`). While an invoice
is still in manager review or was rejected, a **Refresh** button
(`refreshBtn`, `public/manager-invoices.html:386-393`,
`public/js/manager-invoices.js:101,190,628-633`) re-runs the invoice's cost
computation and shows "No new data found" if nothing changed; a **Send to
Guide for Approval** button (`sendToGuideBtn`,
`public/manager-invoices.html:398-401`) sends the edited tour list back to
the guide for approval ("Report sent to guide successfully"); a **Reject
Invoice** button (`rejectBtn`, `public/manager-invoices.html:364-371`)
asks for a rejection reason and shows "✓ Invoice rejected. The guide will
receive an email." A **Generate previous month reports** button
(`generatePrevMonthBtn`, `public/js/manager-invoices.js:81`,
`public/js/manager-invoices.js:170`) triggers the same computation the
nightly job runs, for the previous month (`initGenerateInvoicesButton`,
`getPreviousMonthString`), showing "`<count>` report(s) generated for month
`<month>`." or "No new reports were generated for `<month>`."

### Demo inbox (`public/manager-inbox.html`)

Every message the app would otherwise send by email — password resets,
guide invitations, the two guest messages a booking creates, invoice
notifications, availability and second-turn alerts — is listed here instead
(`public/js/demo-inbox.js`, `renderInbox`). It has four states:

- *loading* — "Loading messages…";
- *empty* — "No messages yet. Emails sent by the demo appear here.";
- *error* — "Could not load the inbox. Reload the page to try again.";
- *ready* — one row per message, newest first, showing the recipient, the
  subject, and the date; clicking a row expands it to show the body. While
  it stays open, the list repaints itself every 30 seconds
  (`public/js/demo-inbox.js:111`), which is how a message becomes visible
  the moment its `sendAt` time arrives without reloading the page.

Only messages whose `sendAt` is at or before the current time are shown
(`public/js/demo-inbox.js:46`): a booking's two guest messages are not
"confirmations" — they are written with `sendAt` 18 hours before and 12
hours after the tour starts (`functions/src/demo-mail.js:21-45`), so they
stay hidden until then rather than appearing at the moment the booking is
created. In Spanish: "Cargando mensajes…", "Aún no hay mensajes. Los correos
que envía la demo aparecen aquí." and "No se ha podido cargar la bandeja.
Recarga la página para intentarlo de nuevo." (`public/js/demo-inbox.js:9-12`).

#### Email subjects

Every subject below is exactly what a message in the inbox shows; which of
the two guest messages, and when, is in the previous paragraph.

| Subject | When it is written |
|---|---|
| `Tomorrow's tour in <city> - <brand>` | A booking's "before the tour" guest message (`functions/src/demo-mail.js:42`). |
| `Hope you had a great time yesterday` | A booking's "after the tour" guest message (`functions/src/demo-mail.js:43`). |
| `Reset your <brand> password` | A password-reset link, from "Forgot password" or a guide invitation (`functions/src/demo-auth.js:71`). |
| `Invitation - <brand>` | A new guide's invitation to set a password (`functions/src/guides-auth.js:58`). |
| `⚠️ Error creating guide - <email>` | Sent to the manager when creating a guide account fails partway through (`functions/src/guides-auth.js:256`). |
| `Reactivation - <brand>` | A deactivated guide is reactivated (`functions/src/guides-auth.js:344`). |
| `New invitation - <brand>` | A guide's invitation link is resent (`functions/src/guides-auth.js:454`). |
| `No guide available for the second slot · <date>` | The last available guide blocked an afternoon that still has a possible second-slot tour (`functions/src/guide-availability.js:140`). |
| `Review possible second slot (<date>): <n> guests in slot A` | The nightly second-turn check finds a busy slot A with a free slot B (`functions/src/second-turn-alerts.js:136`). |
| `<n> invoice(s) not uploaded - Deadline passed` | Sent to the manager when guides miss the 48-hour invoice-upload deadline (`functions/src/cron-vendor-checks.js:60`). |
| `⚠️ Missing cost records: <tour> (<date>)` | Reminds a guide they have not logged vendor costs for a past tour (`functions/src/cron-vendor-checks.js:165`). |
| `ℹ️ Shift generation <month> - No active guides` | The monthly shift generator found no active guides (`functions/src/shifts.js:222`). |
| `❌ Critical error generating shifts <month>` | The monthly shift generator failed (`functions/src/shifts.js:358`). |
| `❌ Error generating reports <month>` | The monthly invoice generator failed (`functions/src/guide-invoices.js:166`). |
| `Report generation summary <month>: <n> created[ with issues]` | Sent to the manager after the monthly invoice generator finishes (`functions/src/guide-invoices.js:382`). |
| `Service Report <month> - Review required` | A guide's monthly report is ready for the guide to review (`functions/src/guide-invoices.js:647`). |
| `Report approved - Upload your VERIFACTU invoice` | The guide approved their report and must now upload the PDF (`functions/src/guide-invoices.js:733`). |
| `Report rejected by guide: <guide>` | Sent to the manager when a guide rejects their report (`functions/src/guide-invoices.js:825`). |
| `Invoice pending review: <guide> - <month>` | Sent to the manager once a guide uploads their PDF (`functions/src/guide-invoices.js:938`). |
| `Guide invoice <guide> - <month>` | Sent to accounting when the manager approves an invoice (`functions/src/guide-invoices.js:1121`). |
| `Invoice <month> approved ✓` | Sent to the guide when their invoice is approved (`functions/src/guide-invoices.js:1149`). |
| `⚠️ Invoice <month> rejected - Action required` | Sent to the guide when their invoice is rejected (`functions/src/guide-invoices.js:1269`). |
| `[Resend] Guide invoice <guide> - <month>` | The manager resends the accounting notification (`functions/src/guide-invoices.js:1363`). |

## Guide screens

### Dashboard (`public/guide.html`)

The page's own HTML reads "Upcoming Assignments" and "Shift Calendar"
(`public/guide.html:170,195`), but the script that renders the page
immediately relabels them "My Upcoming Assignments" and "Shifts Calendar"
(`loadUpcomingAssignments`, `public/js/guide-dashboard.js:23-24,57-58,177-178,261-317`)
and a month calendar (`loadCalendar`/`renderCalendar`), filterable by month,
year, and status. On a free `MAÑANA` (morning) slot the guide can mark
themselves unavailable with a **BLOCK** button (`lockShift`,
`createShiftButton`, `public/js/guide-dashboard.js:453-471,501-521`); once
blocked, the same slot shows a **BLOCKED** button that calls `unlockShift`
to make it available again. When all three afternoon shifts (`T1`/`T2`/`T3`)
of a day are free, a single **BLOCK AFTERNOON** button blocks all three at
once (`lockAfternoon`, `createAfternoonButton`,
`public/js/guide-dashboard.js:473-499,545-547,553-571`); blocking the
afternoon first asks for confirmation in a dialog titled "We have a possible
tour for you", which can be skipped by choosing "I'm interested" or
confirmed with "Block anyway" → "Are you sure you want to block this
afternoon?" → "Confirm block" (`confirmAfternoonBlock`,
`public/js/guide-availability-warning.js:9-12`). An assigned slot or
afternoon shows a disabled **ASSIGNED** button and cannot be changed by the
guide; an afternoon slot whose three shifts have mixed states shows a
disabled **MIXED** button. Blocking or unblocking shows a "Shift
blocked"/"Shift unblocked"/"Afternoon blocked"/"Afternoon unblocked" toast,
or "Error" on failure (`public/js/guide-dashboard.js:60-67,573-581`).

### Trades (`public/guide-trades.html`)

The shift-trade marketplace (`public/js/guide-trades.js`). A guide can:

- *create* a trade offer for one of their own assigned shifts, either a
  **Giveaway** (someone else takes it) or a **Switch** (swap for one of
  their own shifts) — `#create-type-giveaway`/`#create-type-switch`
  (`public/guide-trades.html:263-266`), `handleCreateOffer`;
- browse the marketplace and *claim* an open giveaway or switch offer
  (`handleClaimGiveaway`, `handleClaimSwitch`);
- *cancel* their own open offer (`handleCancelOffer`).

The marketplace can be filtered by type: "All", "Giveaway only", "Switch
only" (`[data-type-filter]`, `updateTypeFilterButtons`,
`public/js/guide-trades.js:1182-1184`). Each offer shows a
countdown to its expiry (`formatRemainingTime`); offers expire
automatically (`expireTradeOffers`, a scheduled Cloud Function,
`functions/src/trades.js`). Creating one or more offers shows "Offer
published successfully" or "`<n>` tours published"; canceling one's own
offer shows "Offer cancelled" (`public/js/guide-trades.js:24,54,72,1382-1425,1427-1447`).
Claiming a giveaway or a switch opens a result window titled "Trade
completed", reading "You claimed `<tour>`" or "You swapped `<claimed tour>`
for `<offered tour>`"; any create/claim/cancel failure shows the server's
error message, and a failed claim opens a result window titled "The trade
could not be completed" instead (`showTradeResultOverlay`,
`public/js/guide-trades.js:56-60,161-165,554-602,1449-1480,1482-1530`). In the
manager's read-only "Viewing trades for" mode, trying to cancel an offer
shows "Manager mode is read-only" instead.

### My invoices (`public/my-invoices.html`)

Three sections for the signed-in guide — "Reports Pending Review", "Waiting
to Upload Invoice", and "Invoice History" — replace the page's own static
"Reports Pending Review"/"Waiting for Invoice Upload"/"Invoice History"
headings on load (`public/my-invoices.html:151-173`,
`public/js/guide-invoices.js:105-107`); their empty states read "No pending
reports", "No invoices pending upload", and "No invoice history"
(`public/js/guide-invoices.js:108-110`). An invoice is generated
automatically on day 1 of the month from the guide's logged vendor costs for
the previous month (see "Day-1 guide invoices" in `docs/ARCHITECTURE.md`). A
**View Details** button opens a modal with the guide's information, a table
of that month's tours, and the total excluding VAT (`openInvoiceModal`,
`public/js/guide-invoices.js:452-549`). While the report is pending the
guide's review it shows **Approve Report** and **Reject Report** buttons;
approving shows "Report approved. Now upload your official invoice." and
moves it into "Waiting to Upload Invoice", where an **Upload Official
Invoice (PDF)** button (PDF only, 5 MB max) asks the guide to confirm the
exact total shown on that PDF before accepting it ("The entered total does
not match the report" otherwise) and then shows "Invoice uploaded
successfully"; rejecting asks for a reason and shows "Report rejected
successfully". An approved invoice can show "⚠️ Invoice deleted from Drive"
when the demo has no real PDF for it (seeded invoices only — see "Customizing
the brand and the demo data" below) instead of an active **Download invoice
(PDF)** button. Invoice PDFs are private: only their guide and the manager can
download them.

## Customizing the brand and the demo data

### Brand (`brand.config.json`)

The repository-root file `brand.config.json` has six fields: `name`,
`tagline`, `logo`, `primaryColor`, `accentColor`, and `contactEmail`.
Validated by `validateBrand`/`loadBrand` (`scripts/brand.js:22-59,61-66`);
`npm run build` runs this check first (through `npm run brand:sync`) and
stops the build, printing every message below, one per line, instead of
publishing anything if the file is invalid:

| Message | When |
|---|---|
| `brand.config.json: invalid JSON` | The file cannot be parsed as JSON at all (`scripts/brand.js:64`). |
| `brand.config.json: "name" is required` | `name` is missing, empty, or not a string. |
| `brand.config.json: "name" must be 1-40 characters` | `name` is over 40 characters. |
| `brand.config.json: "tagline" must be at most 80 characters` | `tagline` is over 80 characters (it has no required minimum; an empty one just hides the tagline under the name). |
| `brand.config.json: "logo" not found: <path>` | `logo` does not resolve to an existing file inside `public/` (an empty `logo` shows the name as text instead of a logo). |
| `brand.config.json: "primaryColor" must be #rrggbb` | `primaryColor` (default `#0f5c4d`) is not a `#rrggbb` color. |
| `brand.config.json: "primaryColor" is too light for white text` | `primaryColor` does not reach a 4.5:1 contrast ratio against white. |
| `brand.config.json: "accentColor" must be #rrggbb` | `accentColor` (default `#b45309`) is not a `#rrggbb` color. |
| `brand.config.json: "accentColor" is too light on white` | `accentColor` does not reach a 3:1 contrast ratio against white. |
| `brand.config.json: "contactEmail" is not an email address` | `contactEmail` (default `hello@example.com`) is set but not a well-formed address (left empty, the footer shows no contact at all). |

`tagline`'s default is "Operations platform for tour companies". There is
no default for `name`: it must always be set.

### Demo data (`functions/demo-data/seed.json`)

A fixed JSON file with a `manager` object (`id`, `name`, `email`) plus the
arrays `guides`, `tours`, `vendors` (each item with `id`, `name`, `email`)
and `bookings` (each item with `id`, `tourId`, `dayOffset`, `slot`, `pax`,
and an optional `guideId`). It is read and validated once a night, by the
nightly reset (see "What happens to my changes overnight?" below), never
while the demo visitor is using the app. An invalid or duplicate row is
dropped and never shown in the demo; each drop is written to the Cloud
Functions log as a `seed: ...` warning (`buildDemoState`,
`functions/src/demo-reset.js:131-161, functions/src/demo-reset.js:163-185, functions/src/demo-reset.js:187-229,252-398`):

| Warning | When |
|---|---|
| `seed: <list>[<n>] without id discarded` | The row has no `id`, or its `id` does not match `^[A-Za-z0-9_-]{1,100}$`. |
| `seed: <list> <id> without email discarded` | A `guides`/`vendors` row has no `email` (not checked for `tours`/`bookings`). |
| `seed: <list> <id> email must be @example.com` | A `guides`/`vendors` row's `email` does not end in `@example.com`. |
| `seed: tour <id> without title discarded` | A `tours` row has no `title`. |
| `seed: booking <id> without dayOffset discarded` | A `bookings` row has no `dayOffset`. |
| `seed: booking <id> dayOffset out of range` | `dayOffset` is not a whole number from -30 to 60. |
| `seed: booking <id> without tourId discarded` | A `bookings` row has no `tourId`. |
| `seed: booking <id> unknown tour <tourId>` | `tourId` does not name a tour kept after the checks above. |
| `seed: booking <id> unknown slot <slot>` | `slot` is not one of `MAÑANA`, `T1`, `T2`, `T3`. |
| `seed: booking <id> pax out of range` | `pax` is not a whole number from 1 to 99. |
| `seed: duplicate <list> id <id>, kept the first` | A later row repeats an `id` already kept; only the first copy is used. |
| `seed: booking <id> unknown guide <guideId>` | A booking's `guideId` does not name a kept guide — the booking is still created, just without a guide. |
| `seed: manager invalid, reset aborted` | `manager.id` is not `demo-manager`, or `manager.email` does not end in `@example.com` — in this one case the whole nightly reset is skipped and nothing else in the demo is rebuilt that night. |

Each row is checked in full, in the order above, before duplicates are
considered; a row dropped by any check above is never used for anything
else — it does not count as the first copy of a later duplicate, and only
ever produces the one warning for the first check it failed.

## Language and theme

- *Language*: each guide/login screen keeps its own toggle logic inside its
  own JS module (`initLanguageToggle`/`updateUILanguage`, e.g.
  `public/js/guide-dashboard.js:236-247`), and every manager page shares
  `public/js/manager-i18n.js` plus `public/js/manager-lang-toggle.js`;
  `public/js/lang-toggle.js` is a reusable version of the same toggle that
  this build does not load from any page. `login.html` has no language
  switch of its own: it only reads the saved choice to label its two demo
  buttons and the normal sign-in form. Without a saved value, or with
  anything other than `'es'`, the language is English (`normalizeLang`). The
  choice is saved in `localStorage` under the key `lang` and only takes
  effect on the page that changed it until another page is loaded or
  reloaded; a second open tab keeps showing its previous language until it
  reloads.
- *Theme*: `public/js/theme-toggle.js` (`initTheme`, `toggleTheme`) is dark
  by default; choosing light mode saves `'false'` under the `localStorage`
  key `darkMode` (`public/js/theme-toggle.js:10-14,51,54`) — any other value,
  including no saved value at all, keeps dark mode — with the same per-tab
  behavior as the language choice.

## Working offline

`public/sw.js` is the app's service worker. For a page navigation it tries
the network first, with a 3-second timeout, and only falls back to a cached
copy of the same page if the network fails or times out; if there is no
cached copy either, it serves the cached `login.html` as a generic offline
page (`fetchAndFallback`, `public/sw.js:95-100`). For anything else (scripts,
styles, images) it returns a plain `Offline` response with HTTP 503 instead
when both the network and the cache fail. Hashed build assets
(`/assets/*-<hash>.*`) and static images are served cache-first instead,
since their URL already changes on every new build
(`isHashedAsset`/`isStaticImage`, `public/sw.js:59-62`, `public/sw.js:64-66`).

## Messages and what to do about them

| Message | Where | What it means / what to do |
|---|---|---|
| "Could not sign in to the demo. Try again." | `public/login.html` | The one-click demo sign-in failed (e.g. the Cloud Function was unreachable). Try the button again. |
| "Incorrect email or password" / "User not found" / "Too many attempts. Try again later" | `public/login.html` | The email/password form rejected the credentials. Check them, or wait before retrying. |
| "Could not load the app configuration. Reload the page to try again." (English) / "No se ha podido cargar la configuración de la app. Recarga la página para intentarlo de nuevo." (Spanish) | any page, `public/js/firebase-config.js` | Neither `/__/firebase/init.json` nor the local config file answered. Reload the page. |
| "Demo accounts cannot change their password." | `forgot-password.html` | The seed manager/guide accounts cannot reset their password in the demo; use the one-click buttons on the login page instead. |
| "Loading messages…" / "No messages yet. Emails sent by the demo appear here." / "Could not load the inbox. Reload the page to try again." | `manager-inbox.html` | The inbox's loading, empty, and error states (§"Demo inbox" above). |
| "Creating booking…" / "Booking created: `<tour>` on `<date>` at `<time>`." / "Could not create the booking. Try again." / "Booking limit reached (20 per hour). Try again later." | `manager.html`, "Simulate booking" | The simulate-booking flow's four states (§"Calendar" above). |
| "Could not create a reset link. Try again." / "Invalid email" / "Demo accounts cannot change their password." | `forgot-password.html` | "Forgot password" failed for a reason other than an unknown account (which also shows "Could not create a reset link. Try again.", §"Forgot password" above). |
| "Role not configured" / "Sign in failed" | `public/login.html` | The signed-in account has no `manager`/`guide` claim, or the email/password form failed for an unrecognized reason. |
| A toast, result window, or error message after assigning, unassigning, approving, creating, editing, deactivating, trading, or uploading something | manager and guide screens | Each screen's section above quotes its exact toasts, result windows, and error states. |

## Frequently asked questions

#### Does any button here send a real email?

No. Every message the app would otherwise email — the guest's pre- and
post-tour messages, password resets, guide invitations, invoice notices,
availability and second-turn alerts — is written to the Demo inbox instead
(`functions/src/demo-mail.js`); see "Email subjects" above for exactly what
each one says and when it is written.

#### What happens to my changes overnight?

Once a day (03:00 Europe/Madrid) the nightly reset rebuilds the demo
(`resetDemo`, `functions/src/demo-reset.js`). It first asks the Apps Script
Web App to rebuild the demo calendar, creating it again if somebody
deleted it; if that call fails, nothing else
happens and nothing in Firestore is touched that night
(`applyDemoState`, `functions/src/demo-reset.js:422-532`). Otherwise it:
clears every demo collection — guides, vendors, tours, shifts, trade
offers, and anything a visitor's own actions left behind, including
simulated bookings — and rewrites them from `functions/demo-data/seed.json`
(`EXTRA_DEMO_COLLECTIONS`, `functions/src/demo-reset.js:26-30,457-464`);
recreates the demo manager and guide accounts with their claims, and, only
when running in the Firebase project set up for this public demo, also
deletes every other Firebase Auth account, leaving every account untouched
on any other project (`functions/src/demo-reset.js:500-518`);
clears the Demo inbox and rewrites it, but only with the guest messages for
bookings from two days from now onward — not with every message for "that
day" (`FUTURE_EMAIL_OFFSET_DAYS`, `functions/src/demo-reset.js:17,520-531`).
If two resets would overlap, the second one logs "reset already running"
and exits without writing anything (`functions/src/demo-reset.js:557-573`).

#### Why can't I change the demo accounts' password?

They are shared by every visitor and reset every night; see "Demo
accounts cannot change their password." above.

#### Can I use "Simulate booking" as a guide?

No, the button and the underlying Cloud Function are manager-only; a
guide account never sees it (`public/js/demo-simulate.js:40-44`).

#### Why does "Simulate booking" sometimes refuse to create a booking?

The whole site shares a limit of 20 simulated bookings per rolling hour;
past that, every manager sees "Booking limit reached (20 per hour). Try
again later." until the window clears.

#### I changed the language/theme in one tab and another tab still shows the old one — is that a bug?

No: the choice is saved to the browser and only applied to a tab when
that tab loads or reloads a page.

#### Where do I report an issue with this public build?

Open an issue in this repository on GitHub.

<!-- ia_lab: ENC-20261105-03 -->
