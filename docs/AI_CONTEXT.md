# Crewtrail — project context

## Purpose

Crewtrail is an operations platform for tour companies: a manager runs the
shift calendar, guide and vendor records, vendor-cost tracking, and monthly
guide invoicing; a guide sees their own assignments, sets their morning
availability, trades shifts, and tracks their invoices. It is a static
HTML/JS frontend on Firebase Hosting backed by Firestore, Firebase Auth,
and Cloud Functions (Node.js 22), with a Google Apps Script Web App acting
as the calendar/Drive/Sheets backend behind the Cloud Functions. This
repository is a public, de-identified build with its own self-contained
demo (one-click sign-in, a simulated-booking action, a Firestore-backed
inbox instead of real email, and a nightly data reset) rather than the
original production integrations.

## Architecture and file map

The frontend (`public/`) is one plain HTML page per screen plus one JS
module per screen in `public/js/`. 22 of the 24 files in `public/js/` are
ES modules with top-level `import`/`export`, loaded via
`<script type="module">`; `lang-toggle.js` is a self-contained IIFE that no
page in this build actually loads, and `manager-lang-toggle.js` has
top-level `const`/function declarations with no `import`/`export` but is
still loaded as a module (so its names stay out of the global scope; see
"Invariants" below). Shared frontend modules: `firebase-config.js` (loads
the Firebase config at runtime, never bundled), `manager-i18n.js`/
`manager-lang-toggle.js`/`lang-toggle.js` (English-by-default language
switch), `theme-toggle.js`, `manager-menu.js`, `retry-utils.js`
(retry/backoff for callable/network calls), `demo-inbox.js` and
`demo-simulate.js` (the demo-only inbox and "Simulate booking" UI).
`public/sw.js` is the offline service worker.

The backend (`functions/`) is a set of Cloud Functions, 2nd generation,
`us-central1`, split by concern in `functions/src/`: guide/shift/trade
logic (`shifts.js`, `trades.js`, `guide-availability.js`,
`afternoon-guide-availability.js`, `second-turn-alerts.js`,
`second-turn-alerts-logic.js`), vendor and
invoice logic (`vendor-costs.js`, `vendor-arrival-alerts.js`,
`guide-invoices.js`), the Apps Script proxy (`proxy-appsscript.js`,
`shared.js`), demo-only modules (`demo-auth.js`, `demo-mail.js`,
`demo-reset.js`, `demo-simulate.js`, `brand.js`), guide account management
(`guides-auth.js`), cost/invoice deadline checks and cancellation sync
(`cron-vendor-checks.js`, `sync-cancellations.js`), and the not-exported
Bookeo/Make webhook integration that `simulateBooking` replaces
(`bookeo-rate-limiting.js`, `bookeo-make-results.js`). `functions/index.js`
is the single place that decides what is actually deployed: only functions
exported from there exist in production. `cron-vendor-checks.js` exports 2
of the 7 scheduled jobs (`checkUploadDeadlines`, `checkMissingCosts`; see
"Scheduled tasks" in `docs/ARCHITECTURE.md` for all 7), and
`sync-cancellations.js` exports one non-scheduled callable,
`manualSyncCancellations` (`functions/index.js:94-95,133,139`).

`Código.js` is the Apps Script Web App behind `proxy-appsscript.js`: it
reads/writes the demo Calendar, Drive folders, and Sheets spreadsheet
through `doGet`/`doPost` actions, authenticated by an `apiKey` value
checked against the `API_KEY` script property — a GET query parameter for
every endpoint except `createDemoBooking`, which sends it in the POST
body instead (`appsscript.json` declares the minimal
`calendar.app.created`, `drive.file`, and `script.external_request` OAuth
scopes; no triggers, so no `script.scriptapp`).

`brand.config.json` is the single source of the product name, tagline,
logo, colors, and contact email; `scripts/brand.js` validates it and
`npm run brand:sync` writes the validated object to
`functions/brand.generated.json` (gitignored), which `functions/src/brand.js`
reads at runtime. See `docs/ARCHITECTURE.md` for the Firestore schema, the
main flows, and the Cloud Functions ↔ Apps Script contract in full.

### File and function index

<!-- ia_lab:generado indice -->
- `.clasp.example.json` (3 lines).
- `.claude/settings.local.json` (13 lines).
- `Código.js` (2275 lines): `checkRateLimit_` `Código.js:8-37`; `calendarEventsListWithRetry` `:47-66`; `demoId_` `:69-74`; `setupDemo` `:76-90`; `createDemoCalendar_` `:92-94`; `existingDemoCalendarId_` `:98-110`; `resetDemoCalendar` `:112-175`; `createDemoBooking` `:177-222`; `calendarListEvents_` `:224-226`; `calendarGetEvent_` `:228-230`; `calendarPatchEvent_` `:232-234`; `driveFindFolder_` `:236-247`; `driveCreateFolder_` `:249-251`; `driveUploadFile_` `:253-256`; `driveGetWebViewLink_` `:258-261`; `driveIsInFolder_` `:263-268`; `driveTrashFile_` `:270-272`; `sheetsGetSheetTitles_` `:274-277`; `sheetsAddSheet_` `:279-281`; `sheetText_` `:283-285`; `sheetNumberOrText_` `:287-291`; `sheetsAppendRows_` `:293-296`; `sheetsBatchGet_` `:298-300`; `normalizeSheetDateToISO_` `:303-326`; `doGet` `:328-383`; `doPost` `:385-464`; `handleUploadSingleVendorTicket` `:469-538`; `getOrCreateMonthSheetTitle_` `:543-558`; `handleWriteVendorCostsToSheet` `:563-607`; `handleUploadVendorTickets` `:620-703`; `handleUploadGuideInvoice` `:710-785`; `handleDeleteGuideInvoice` `:788-838`; `handleDownloadGuideInvoice` `:843-875`; `getOrCreateInvoicesMonthFolder` `:878-881`; `normalizeGuideNameForInvoice` `:884-903`; `validateTour` `:905-1026`; `addGuideToEvent` `:1028-1097`; `removeGuideFromEvent` `:1099-1162`; `parseGuestsFromDescription` `:1164-1286`; `getPaxFromSummary` `:1288-1303`; `calculateTotalPax` `:1305-1321`; `getEventDetails` `:1323-1400`; `getAssignedTours` `:1402-1529`; `getUnassignedTours` `:1531-1677`; `getGuideAssignmentCount` `:1679-1775`; `resolveRootDriveFolderId` `:1777-1781`; `getOrCreateShiftFolder` `:1783-1801`; `normalizeVendorNameForMatch_` `:1803-1811`; `sanitizeTicketToken_` `:1813-1821`; `parseShiftIdForTicketName_` `:1823-1830`; `getTicketFileExtension_` `:1832-1834`; `buildVendorTicketFileName_` `:1836-1841`; `appendToVendorsSheet` `:1846-1875`; `normalizeVendorName` `:1877-1885`; `getVendorCosts` `:1887-1985`; `handleUploadInvoice` `:1987-2050`; `getOrCreateMonthFolder` `:2052-2075`; `sanitizeFilename` `:2077-2085`; `buildResponse` `:2087-2094`; `testUploadGuideInvoice` `:2096-2115`; `checkEventsStatus` `:2120-2176`; `rotateApiKey` `:2179-2194`; `yearOfMonthFolder_` `:2201-2206`; `getOrCreateMonthFolderInYear_` `:2209-2223`; `lastVendorCostsYear_` `:2229-2231`; `vendorsSheetIdsToRead_` `:2234-2244`; `vendorsSheetIdToWrite_` `:2246-2259`; `createVendorsSheet_` `:2262-2275`.
- `appsscript.json` (33 lines).
- `babel.config.cjs` (5 lines).
- `brand.config.json` (8 lines).
- `firebase.json` (72 lines).
- `firestore.indexes.json` (237 lines).
- `functions/__mocks__/axios.js` (32 lines): `mockFn` `functions/__mocks__/axios.js:1-16`; `fn` `:4-7`.
- `functions/__mocks__/firebase-admin.js` (196 lines): `mockFn` `functions/__mocks__/firebase-admin.js:1-24`; `fn` `:4-7`; `createEmptySnapshot` `:26-33`; `createQuery` `:35-54`; `createDocRef` `:56-69`; `createCollectionRef` `:71-87`; `createBatch` `:89-98`; `createTransaction` `:100-107`; `resetFirebaseAdminMock` `:149-172`.
- `functions/__mocks__/firebase-functions.js` (86 lines): `mockFn` `functions/__mocks__/firebase-functions.js:1-20`; `fn` `:4-7`; `wrapTrigger` `:22-28`; `constructor` `:31-36`.
- `functions/__mocks__/googleapis.js` (75 lines): `mockFn` `functions/__mocks__/googleapis.js:1-16`; `fn` `:4-7`.
- `functions/__tests__/accountingInvoiceEmail.test.js` (100 lines): the accounting email carries the invoice, and a failure is not reported as sent.
- `functions/__tests__/afternoonGuideAvailability.test.js` (63 lines): `database` `functions/__tests__/afternoonGuideAvailability.test.js:3-18`.
- `functions/__tests__/appendVendorCosts.test.js` (429 lines): `loadCommonJsModule` `functions/__tests__/appendVendorCosts.test.js:9-26`; `wrapHandler` `:28-30`; `createSnapshot` `:32-39`; `createAppendDb` `:41-99`.
- `functions/__tests__/appsScriptDemoCalendar.test.js` (85 lines): `loadAppsScript` `functions/__tests__/appsScriptDemoCalendar.test.js:9-41`.
- `functions/__tests__/appsScriptGuideInvoiceFileAuth.test.js` (85 lines): `loadAppsScript` `functions/__tests__/appsScriptGuideInvoiceFileAuth.test.js:7-27`; `post` `:29-32`.
- `functions/__tests__/appsScriptRetry.test.js` (208 lines): `cargar` `functions/__tests__/appsScriptRetry.test.js:9-18`; `terminar` `:24-28`.
- `functions/__tests__/appsScriptYearlyStorage.test.js` (212 lines): `loadAppsScript` `functions/__tests__/appsScriptYearlyStorage.test.js:9-100`.
- `functions/__tests__/bookeoMakeResults.test.js` (86 lines).
- `functions/__tests__/bookeoRateLimiting.test.js` (990 lines): `loadCommonJsModule` `functions/__tests__/bookeoRateLimiting.test.js:9-26`; `createTimestampLike` `:28-33`; `createSnapshot` `:35-42`; `createBookeoDb` `:44-185`; `mergeFields` `:49-56`; `createBlockRef` `:58-82`; `update` `:76-79`; `forEach` `:111-113`; `forEach` `:146-148`; `runTransaction` `:162-176`; `getAll` `:177-180`; `createMockResponse` `:187-201`; `status` `:191-194`; `json` `:195-198`; `setupWorkerDb` `:720-725`.
- `functions/__tests__/booking-state-characterization.test.js` (113 lines): `loadBookeoHelpers` `functions/__tests__/booking-state-characterization.test.js:6-33`; `collection` `:85-95`; `doc` `:89-93`.
- `functions/__tests__/declaredDependencies.test.js` (36 lines): `packageName` `functions/__tests__/declaredDependencies.test.js:8-11`; `externalPackages` `:13-19`.
- `functions/__tests__/deleteFromGoogleDrive.test.js` (151 lines): `loadCommonJsModule` `functions/__tests__/deleteFromGoogleDrive.test.js:13-30`; `allLoggedText` `:68-74`; `mockFetchResponse` `:76-85`.
- `functions/__tests__/demoAuth.test.js` (113 lines): `loadDemoAuth` `functions/__tests__/demoAuth.test.js:5-28`.
- `functions/__tests__/demoMail.test.js` (46 lines): `inbox` `functions/__tests__/demoMail.test.js:3-18`; `collection` `:6-15`; `add` `:9-13`.
- `functions/__tests__/demoReset.test.js` (715 lines): `createFakeDb` `functions/__tests__/demoReset.test.js:5-57`; `docRef` `:8-15`; `createFakeAuth` `:59-86`; `loadDemoReset` `:88-110`.
- `functions/__tests__/demoSimulate.test.js` (248 lines): `loadCallable` `functions/__tests__/demoSimulate.test.js:10-59`; `loadRealCallAppsScript` `:65-76`; `fakeAxios` `:80-90`; `post` `:82-87`.
- `functions/__tests__/frontend-function-names-characterization.test.js` (19 lines).
- `functions/__tests__/generateGuideInvoices.test.js` (450 lines): `loadCommonJsModule` `functions/__tests__/generateGuideInvoices.test.js:10-27`; `wrapHandler` `:29-31`; `createSnapshot` `:33-40`; `matchesFilters` `:42-50`; `createQuery` `:52-78`; `where` `:56-59`; `createInvoicesDb` `:80-149`.
- `functions/__tests__/getOfficialInvoicePdf.test.js` (119 lines): who can download an official invoice, and its errors.
- `functions/__tests__/integration-trades.test.js` (846 lines): `loadCommonJsModule` `functions/__tests__/integration-trades.test.js:9-26`; `createTimestampLike` `:28-34`; `normalizeFirestoreValue` `:36-42`; `applyFirestorePatch` `:44-62`; `createSnapshot` `:64-71`; `createQuerySnapshot` `:73-82`; `forEach` `:78-80`; `createMemoryFirestore` `:84-255`; `listCollectionDocs` `:90-99`; `setDoc` `:101-104`; `updateDoc` `:106-109`; `deleteDoc` `:111-113`; `makeDocRef` `:115-133`; `matchesFilters` `:135-146`; `makeQuery` `:148-169`; `makeCollectionRef` `:171-187`; `applyOperation` `:189-203`; `__getDoc` `:249-251`; `guidePath` `:257-259`; `shiftPath` `:261-263`; `offerPath` `:265-267`; `createGuideDoc` `:269-271`; `createShiftDoc` `:273-294`; `createOfferDoc` `:296-340`; `makeGuideRequest` `:342-353`; `makeManagerRequest` `:355-365`; `resetAxiosMock` `:367-374`; `createSharedModule` `:381-392`; `createTradesModule` `:394-420`; `createShiftsModuleForTests` `:422-454`; `createProxyAppsScriptModule` `:456-482`.
- `functions/__tests__/invoice-characterization.test.js` (93 lines): `loadInvoices` `functions/__tests__/invoice-characterization.test.js:5-38`; `query` `:40-52`.
- `functions/__tests__/onCreateGuide.test.js` (419 lines): `loadCommonJsModule` `functions/__tests__/onCreateGuide.test.js:9-26`; `createGuideSnapshot` `:28-34`; `createOnCreateGuideDb` `:36-120`.
- `functions/__tests__/proxyAppsscriptSecretSanitize.test.js` (88 lines): `restoreEnvVar` `functions/__tests__/proxyAppsscriptSecretSanitize.test.js:9-15`; `loadCommonJsModule` `:17-30`; `createProxyAppsScriptModule` `:32-47`.
- `functions/__tests__/resendInvitation.test.js` (235 lines): `loadCommonJsModule` `functions/__tests__/resendInvitation.test.js:9-26`.
- `functions/__tests__/salaryRange.test.js` (14 lines).
- `functions/__tests__/second-turn-claim-characterization.test.js` (41 lines).
- `functions/__tests__/second-turn-flow-characterization.test.js` (90 lines): `buildFlow` `functions/__tests__/second-turn-flow-characterization.test.js:5-43`; `collection` `:10-18`.
- `functions/__tests__/secondTurnAlerts.test.js` (415 lines): `loadCommonJsModule` `functions/__tests__/secondTurnAlerts.test.js:8-25`; `createSnapshot` `:27-34`; `createSecondTurnDb` `:36-126`; `forEach` `:52-60`.
- `functions/__tests__/shifts-characterization.test.js` (86 lines): `shiftsHarness` `functions/__tests__/shifts-characterization.test.js:3-37`.
- `functions/__tests__/smoke.test.js` (43 lines).
- `functions/__tests__/syncCancellations.test.js` (407 lines): `loadCommonJsModule` `functions/__tests__/syncCancellations.test.js:8-25`; `createSnapshot` `:27-34`; `createShiftQuery` `:36-70`; `where` `:39-42`; `forEach` `:64-66`; `createSyncDb` `:72-155`; `forEach` `:119-127`; `update` `:144-146`; `commit` `:147-149`.
- `functions/__tests__/tourEmailGuides.test.js` (127 lines): `loadModule` `functions/__tests__/tourEmailGuides.test.js:5-24`; `response` `:26-28`.
- `functions/__tests__/tourGroupsSecondTurnLogic.test.js` (15 lines).
- `functions/__tests__/tourGuideGroups.test.js` (179 lines): `memoryDb` `functions/__tests__/tourGuideGroups.test.js:8-41`; `readQuery` `:18-23`; `setup` `:43-73`.
- `functions/__tests__/trades.test.js` (1319 lines): `loadCommonJsModule` `functions/__tests__/trades.test.js:9-26`; `createTimestampLike` `:28-34`; `normalizeFirestoreValue` `:36-42`; `applyFirestorePatch` `:44-62`; `createSnapshot` `:64-71`; `createQuerySnapshot` `:73-82`; `forEach` `:78-80`; `createMemoryFirestore` `:84-249`; `listCollectionDocs` `:90-99`; `setDoc` `:101-104`; `updateDoc` `:106-109`; `deleteDoc` `:111-113`; `makeDocRef` `:115-133`; `matchesFilters` `:135-146`; `makeQuery` `:148-169`; `makeCollectionRef` `:171-187`; `applyOperation` `:189-203`; `__getDoc` `:240-242`; `__setDoc` `:243-245`; `guidePath` `:251-253`; `shiftPath` `:255-257`; `offerPath` `:259-261`; `createGuideDoc` `:263-265`; `createShiftDoc` `:267-288`; `createOfferDoc` `:290-334`; `makeGuideRequest` `:336-347`; `resetAxiosMock` `:349-356`.
- `functions/__tests__/vendorArrivalAlerts.test.js` (459 lines): `loadCommonJsModule` `functions/__tests__/vendorArrivalAlerts.test.js:8-25`; `makeQuerySnapshot` `:27-41`; `forEach` `:37-39`; `createVendorAlertsDb` `:43-81`; `create` `:61-68`; `update` `:69-71`; `restoreEnvVar` `:87-93`.
- `functions/__tests__/vendorCostsDemoMail.test.js` (19 lines): `collection` `functions/__tests__/vendorCostsDemoMail.test.js:6-12`.
- `functions/demo-data/seed.json` (37 lines).
- `functions/index.js` (155 lines).
- `functions/package-lock.json` (4876 lines).
- `functions/package.json` (48 lines).
- `functions/src/afternoon-guide-availability.js` (34 lines): `classifyAfternoonStates` `functions/src/afternoon-guide-availability.js:5-9`; `getAfternoonGuideAvailability` `:11-32`.
- `functions/src/bookeo-make-results.js` (115 lines): `normalizeBlockIds` `functions/src/bookeo-make-results.js:6-16`; `storedBlockIds` `:18-21`; `responseAction` `:23-28`; `parseMakeResult` `:30-74`; `makeResultUpdate` `:76-113`.
- `functions/src/bookeo-rate-limiting.js` (1097 lines): `applyMakeResponse` `functions/src/bookeo-rate-limiting.js:66-115`; `canExecuteBookeoAction` `:117-131`; `getAfternoonBlockRecords` `:133-137`; `releaseLateBlockIfNeeded` `:139-145`; `waitingForCallbackWithinThreshold` `:147-151`; `recordAlertSentIfCurrent` `:153-160`; `mapStartTimeToSlot` `:268-279`; `resolveShiftIdFromBody` `:286-305`; `handleMakeCallback` `:310-367`; `processSlotBlocking` `:584-680`; `claimBlockRequest` `:682-727`; `calculateStateHash` `:732-737`; `checkAndSetState` `:739-751`; `checkAndSetEmailState` `:753-764`; `getHoursPending` `:766-771`; `sendBookeoPendingIdAlert` `:773-827`; `resolveTurnoBSlot` `:829-853`; `slotTieneTour` `:860-877`; `calcularDisponibilidadSlot` `:879-932`; `calcularDisponibilidadTarde` `:934-944`; `enqueueWebhook` `:946-985`.
- `functions/src/brand.js` (10 lines): `getBrand` `functions/src/brand.js:5-9`.
- `functions/src/cron-vendor-checks.js` (192 lines).
- `functions/src/demo-auth.js` (84 lines): `readSeed` `functions/src/demo-auth.js:13-17`; `firstGuideId` `:19-23`; `demoAccountEmails` `:41-46`.
- `functions/src/demo-mail.js` (47 lines): `sendDemoMail` `functions/src/demo-mail.js:4-18`; `writeBookingEmails` `:21-45`.
- `functions/src/demo-reset.js` (620 lines): `normalizeToday` `functions/src/demo-reset.js:62-68`; `sumDays` `:70-74`; `madridOffset` `:76-83`; `getTimeZoneOffsetMilliseconds` `:89-102`; `madridInstant` `:104-115`; `addMinutes` `:117-121`; `rowId` `:125-129`; `processNamedList` `:131-161`; `processTours` `:163-185`; `processBookings` `:187-229`; `slug` `:231-233`; `managerIsValid` `:235-238`; `validTours` `:242-244`; `validGuides` `:246-248`; `buildDemoState` `:252-398`; `toAppsScriptEvent` `:402-420`; `applyDemoState` `:422-532`; `readSeed` `:536-539`; `toMillis` `:541-547`; `resetDemoHandler` `:549-598`; `buildProductionDeps` `:600-610`.
- `functions/src/demo-simulate.js` (125 lines): `readDemoSeed` `functions/src/demo-simulate.js:13-16`; `pickSimulatedBooking` `:18-33`; `madridOffset` `:35-42`; `releaseBooking` `:76-86`.
- `functions/src/guide-availability.js` (164 lines): `createGuideAvailabilityModule` `functions/src/guide-availability.js:16-162`.
- `functions/src/guide-invoices.js` (1426 lines): `uploadToGoogleDrive` `functions/src/guide-invoices.js:16-59`; `downloadFromGoogleDrive` `:61-91`; `extractDriveFileId` `:93-110`; `deleteFromGoogleDrive` `:112-157`; `sendGuideInvoicesNoDataEmail` `:159-161`; `sendGuideInvoicesCriticalErrorEmail` `:163-175`; `resolveTargetMonth` `:177-198`; `generateGuideInvoicesForMonth` `:200-419`.
- `functions/src/guides-auth.js` (597 lines): `createGuidesAuthModule` `functions/src/guides-auth.js:15-592`; `buildGuideInvitationEmailPayload` `:55-85`; `generateGuideInvitationEmail` `:87-99`.
- `functions/src/proxy-appsscript.js` (856 lines): `normalizeBase64Payload` `functions/src/proxy-appsscript.js:419-424`; `getTicketHash` `:426-431`; `getLegacyTicketHash` `:433-437`; `parseShiftId` `:439-446`; `extractCallableErrorCode` `:448-453`; `getLastSeenMs` `:455-462`; `hasCompletedVendorCost` `:530-549`; `cleanupDuplicateHash` `:704-713`.
- `functions/src/salary-range.js` (11 lines): `findSalaryRange` `functions/src/salary-range.js:4-9`.
- `functions/src/second-turn-alerts-logic.js` (76 lines): `normalizePax` `functions/src/second-turn-alerts-logic.js:1-4`; `groupToursByDateSlot` `:6-27`; `decideSlotsForDate` `:29-50`; `formatDateForSubject` `:52-59`; `formatDateForBody` `:61-68`.
- `functions/src/second-turn-alerts.js` (206 lines): `claimSecondTurnAlert` `functions/src/second-turn-alerts.js:169-193`; `updateAlertDelivery` `:195-205`.
- `functions/src/shared.js` (130 lines): `sanitizeSecret` `functions/src/shared.js:7-10`; `conReintento` `:18-31`; `leerConAxios` `:33-35`; `leerJson` `:37-47`; `createCallAppsScript` `:49-92`; `callAppsScript` `:56-91`; `deleteQueryBatch` `:96-118`.
- `functions/src/shifts.js` (392 lines): `createShiftsModule` `functions/src/shifts.js:10-387`; `generateMonthShifts` `:37-65`; `deleteMonthShifts` `:69-83`.
- `functions/src/sync-cancellations.js` (331 lines): `checkEventsInAppsScript` `functions/src/sync-cancellations.js:17-68`; `checkEventByDateSlot` `:70-108`; `runSyncCancellations` `:113-298`.
- `functions/src/tour-email-guides.js` (57 lines): `invocationOptions` `functions/src/tour-email-guides.js:9-20`; `createTourEmailGuidesHandler` `:22-53`; `tourEmailGuidesHandler` `:23-52`.
- `functions/src/tour-guide-groups.js` (250 lines): `createTourGuideGroupsModule` `functions/src/tour-guide-groups.js:13-248`; `identity` `:19-31`; `loadTour` `:33-54`; `readState` `:56-94`; `syncCalendar` `:109-138`.
- `functions/src/trades.js` (818 lines): `getAuthenticatedGuideId` `functions/src/trades.js:25-36`; `assertValidTradeType` `:38-42`; `assertValidShiftSlot` `:44-53`; `assertValidShiftDate` `:55-82`; `getShiftDocId` `:84-86`; `getShiftRef` `:88-90`; `formatShiftLabel` `:92-107`; `buildShiftUnavailableMessage` `:109-111`; `buildBlockConflictMessage` `:113-117`; `getBloqueSlots` `:119-121`; `subtractDays` `:123-128`; `getTimeZoneOffsetMilliseconds` `:130-159`; `getMadridMidnightDate` `:161-178`; `calculateTradeExpiryTimestamp` `:180-183`; `getGuideProfile` `:185-207`; `assertActiveGuideAccount` `:209-219`; `getShiftOrThrow` `:221-243`; `assertTradeableAssignedShift` `:245-255`; `sanitizeOptionalTourName` `:257-263`; `getDefinedFirestoreValue` `:265-267`; `resolveTradeTourName` `:269-271`; `delay` `:273-275`; `validateClaimBlockOutsideTransaction` `:277-305`; `addGuideToEvent` `:307-309`; `removeGuideFromEvent` `:311-313`; `buildAssignedShiftUpdate` `:315-323`; `buildFreedShiftUpdate` `:325-336`; `validateBlockAvailability` `:338-372`; `_executeTradeTransaction` `:374-569`.
- `functions/src/vendor-arrival-alerts.js` (344 lines): `runVendorArrivalAlerts` `functions/src/vendor-arrival-alerts.js:34-223`; `resolveVendorEmail` `:225-251`; `normalizeName` `:253-260`; `getDateInTimeZone` `:262-269`; `addDaysToDateString` `:271-278`; `isAllowedSlot` `:280-282`; `resolveSlot` `:284-288`; `mapStartTimeToSlot` `:290-298`; `resolveStartDateTime` `:300-311`; `normalizePax` `:313-317`; `hoursDiff` `:319-321`; `isLastMinute` `:323-325`; `shouldSend` `:327-329`; `createAlertDoc` `:331-344`.
- `functions/src/vendor-costs.js` (258 lines): `validateAppendVendorsPayload` `functions/src/vendor-costs.js:25-65`; `createVendorCostsModule` `:67-171`; `calculateSalary` `:179-202`; `sendEmail` `:207-215`; `getEmailTemplate` `:218-257`.
- `functions/vitest.config.js` (12 lines).
- `jest.config.cjs` (8 lines).
- `package-lock.json` (9361 lines).
- `package.json` (64 lines).
- `playwright.config.js` (17 lines).
- `publicar.json` (16 lines).
- `public/completar-registro.html` (60 lines).
- `public/css/styles.css` (810 lines).
- `public/css/tailwind-prod.css` (1 line).
- `public/css/tokens.css` (12 lines).
- `public/firebase-config.local.example.json` (6 lines).
- `public/forgot-password.html` (166 lines): `showError` `public/forgot-password.html:157-162`.
- `public/guide-trades.html` (390 lines).
- `public/guide.html` (259 lines).
- `public/index.html` (27 lines).
- `public/js/calendar-api.js` (121 lines): `validateTour` `public/js/calendar-api.js:20-29`; `addGuideToCalendarEvent` `:37-46`; `isInvitationPending` `:52-55`; `confirmGuideInvitation` `:65-73`; `removeGuideFromCalendarEvent` `:81-90`; `getTourGuestDetails` `:99-121`.
- `public/js/completar-registro.js` (117 lines): `handleEmailLink` `public/js/completar-registro.js:18-104`; `init` `:106-108`; `showError` `:110-115`.
- `public/js/demo-inbox.js` (138 lines): `millis` `public/js/demo-inbox.js:16-24`; `renderInbox` `:26-86`; `showState` `:31-40`; `startDemoInbox` `:88-138`; `paint` `:102-106`.
- `public/js/demo-simulate.js` (64 lines): `renderSimulateStatus` `public/js/demo-simulate.js:16-27`; `startSimulateBooking` `:29-64`.
- `public/js/firebase-config.js` (57 lines): `loadFirebaseConfig` `public/js/firebase-config.js:6-16`; `showConfigError` `:18-34`.
- `public/js/guide-availability-warning.js` (74 lines): `confirmAfternoonBlock` `public/js/guide-availability-warning.js:16-74`; `finish` `:38-45`; `render` `:46-53`; `onKey` `:54-60`.
- `public/js/guide-dashboard.js` (594 lines): `showImpersonationBanner` `public/js/guide-dashboard.js:151-169`; `updateUILanguage` `:171-234`; `updateLinkLabel` `:180-191`; `initLanguageToggle` `:236-247`; `initAssignmentsDropdown` `:249-259`; `loadUpcomingAssignments` `:261-317`; `initCalendar` `:319-338`; `loadCalendar` `:340-371`; `renderCalendar` `:373-451`; `createShiftButton` `:453-471`; `createAfternoonButton` `:473-499`; `lockShift` `:501-521`; `unlockShift` `:523-543`; `lockAfternoon` `:545-547`; `unlockAfternoon` `:549-551`; `setAfternoonAvailability` `:553-571`; `showToast` `:573-581`.
- `public/js/guide-invoices.js` (741 lines): `showImpersonationBanner` `public/js/guide-invoices.js:239-266`; `updateUILanguage` `:268-338`; `updateLinkLabel` `:309-320`; `initLanguageToggle` `:340-350`; `loadInvoices` `:352-388`; `renderInvoices` `:390-450`; `openInvoiceModal` `:452-549`; `renderPdfButton` `:551-563`; `showToast` `:718-726`.
- `public/js/guide-menu.js` (138 lines): `getGuideTradesLabel` `public/js/guide-menu.js:3-5`; `getGuideTradesHref` `:7-12`; `isTradesPage` `:14-16`; `setLinkText` `:18-31`; `applyTradesLinkState` `:33-46`; `createTradesLink` `:48-60`; `syncTradesLinks` `:62-84`; `bindTradesLanguageSync` `:86-98`; `initGuideMenu` `:100-138`.
- `public/js/guide-trades.js` (1692 lines): `t` `public/js/guide-trades.js:272-274`; `getLocale` `:276-278`; `escapeHtml` `:280-287`; `getTodayString` `:289-291`; `getOfferKey` `:293-295`; `normalizeShiftSlot` `:297-300`; `buildPageUrl` `:302-304`; `getDateValue` `:306-312`; `formatDate` `:314-322`; `formatDateTime` `:324-334`; `formatSlot` `:336-346`; `getTradeTypeLabel` `:348-350`; `getShiftDisplayName` `:352-354`; `getTradeStatusLabel` `:356-361`; `getStatusBadgeClasses` `:363-374`; `getTypeBadgeClasses` `:376-378`; `formatRemainingTime` `:380-396`; `compareShiftItems` `:398-403`; `compareOffersByCreatedAtDesc` `:405-409`; `compareOffersByShiftDate` `:411-416`; `updateLinkLabel` `:418-431`; `findLinksByPath` `:433-441`; `showImpersonationBanner` `:443-478`; `updateImpersonationBanner` `:480-492`; `getActionErrorMessage` `:494-496`; `fillTemplate` `:498-503`; `showToast` `:505-525`; `closeTradeResultOverlay` `:527-532`; `ensureTradeResultOverlayStyles` `:534-552`; `showTradeResultOverlay` `:554-602`; `getOpenOfferKeys` `:604-610`; `getTradeableAssignedShifts` `:612-614`; `enrichAssignedShiftsTourNames` `:616-695`; `getVisibleMarketplaceOffers` `:697-709`; `getOfferById` `:711-713`; `getAssignedShiftByKey` `:715-717`; `renderOfferSummary` `:719-730`; `syncCreateSelectionsWithAvailableShifts` `:732-743`; `getSelectedCreateEntries` `:745-759`; `getCreateConfirmButtonLabel` `:761-771`; `updateCreateSelectionSummary` `:773-780`; `updateCreateConfirmButtonState` `:782-805`; `applyCreateModalLayout` `:807-831`; `updateSwitchSelectionSummary` `:833-837`; `updateSwitchConfirmButtonState` `:839-864`; `updateTypeFilterButtons` `:866-875`; `renderCreateShiftList` `:877-957`; `renderSwitchShiftList` `:959-1005`; `renderMyOffers` `:1007-1069`; `renderMarketplace` `:1071-1136`; `updateUILanguage` `:1138-1239`; `initLanguageToggle` `:1241-1250`; `subscribeToTradeData` `:1252-1324`; `openModal` `:1326-1328`; `closeModal` `:1330-1332`; `resetCreateModalState` `:1334-1337`; `resetClaimModalState` `:1339-1342`; `resetSwitchModalState` `:1344-1349`; `openCreateModal` `:1351-1360`; `openClaimModal` `:1362-1369`; `openSwitchModal` `:1371-1380`; `handleCreateOffer` `:1382-1425`; `handleCancelOffer` `:1427-1447`; `handleClaimGiveaway` `:1449-1480`; `handleClaimSwitch` `:1482-1530`; `initEventHandlers` `:1532-1635`.
- `public/js/lang-toggle.js` (20 lines): `setLabel` `public/js/lang-toggle.js:8-10`.
- `public/js/manager-assignments.js` (435 lines): `initFilters` `public/js/manager-assignments.js:110-138`; `updateMonthOptions` `:140-148`; `loadAssignments` `:150-179`; `updateGuideFilter` `:181-201`; `renderFilteredAssignments` `:203-214`; `renderAssignments` `:216-240`; `createAssignmentCard` `:242-369`; `toggleAssignment` `:371-378`; `showLoading` `:406-410`; `hideLoading` `:412-414`; `showToast` `:416-426`.
- `public/js/manager-dashboard.js` (745 lines): `isMobile` `public/js/manager-dashboard.js:116-118`; `loadGuides` `:138-150`; `updateGuideFilter` `:152-159`; `updateFilterLabels` `:161-196`; `initFilters` `:197-224`; `loadCalendar` `:226-285`; `renderCalendar` `:287-300`; `renderMobileAccordion` `:302-379`; `toggleDate` `:381-388`; `assignedView` `:391-399`; `createMobileShiftBadge` `:401-424`; `createMobileAfternoonBadge` `:426-457`; `renderDesktopCalendar` `:463-581`; `sendInvitation` `:583-594`; `handleShiftAction` `:596-695`; `showToast` `:697-707`.
- `public/js/manager-guides.js` (417 lines): `loadGuides` `public/js/manager-guides.js:121-152`; `createGuideCard` `:154-197`; `ensureDefaultDisponibilidadField` `:204-241`; `showToast` `:392-402`; `updateGuidesCount` `:413-417`.
- `public/js/manager-i18n.js` (127 lines): `syncLang` `public/js/manager-i18n.js:44-46`; `applyAttributes` `:48-63`; `applyNav` `:65-98`; `t` `:100-102`; `setPageTranslations` `:104-109`; `applyTranslations` `:111-115`; `initManagerI18n` `:117-127`.
- `public/js/manager-invoices.js` (1082 lines): `ensureApproveWithoutInvoiceButton` `public/js/manager-invoices.js:232-260`; `ensureResendAccountingButton` `:262-289`; `approveCurrentInvoice` `:291-336`; `updateUILanguage` `:364-388`; `applyStaticTranslations` `:390-399`; `loadGuides` `:401-418`; `initFilters` `:420-424`; `loadInvoices` `:426-441`; `renderInvoices` `:443-527`; `openEditModal` `:529-681`; `renderToursTable` `:683-732`; `updateTourField` `:734-739`; `deleteTour` `:741-746`; `updateModalTotal` `:761-768`; `getPreviousMonthString` `:881-893`; `initGenerateInvoicesButton` `:895-938`; `showToast` `:1061-1073`.
- `public/js/manager-lang-toggle.js` (28 lines): `setLabel` `public/js/manager-lang-toggle.js:4-8`; `applyLanguage` `:10-16`.
- `public/js/manager-menu.js` (42 lines): `initMenu` `public/js/manager-menu.js:1-42`.
- `public/js/manager-unassigned-tours.js` (788 lines): `getBloqueSlots` `public/js/manager-unassigned-tours.js:94-96`; `isGuideAvailableForTour` `:98-112`; `getAvailableGuides` `:114-116`; `hasAssignedInSameBlock` `:118-123`; `sendAgentLog` `:125-134`; `init` `:150-167`; `loadGuides` `:169-180`; `loadUnassignedTours` `:182-275`; `loadGuideCounts` `:277-310`; `getTourMonthKeys` `:312-320`; `getMonthRangeFromKey` `:322-335`; `formatDateLocal` `:337-342`; `loadAvailability` `:344-373`; `renderTours` `:375-459`; `createTourCard` `:461-516`; `refreshTourCardsForDate` `:518-527`; `assignGuide` `:529-695`; `getTourSelectByEventId` `:536-539`; `makeUiError` `:575-579`; `showToast` `:697-778`.
- `public/js/manager-vendors.js` (626 lines): `updateMonthFilterOptions` `public/js/manager-vendors.js:152-162`; `updateYearFilterOptions` `:164-181`; `setCurrentVendorCostFilters` `:183-197`; `loadVendors` `:203-227`; `createVendorCard` `:229-278`; `handleDragStart` `:281-284`; `handleDragOver` `:286-290`; `handleDrop` `:292-301`; `handleDragEnd` `:303-305`; `reorderVendors` `:307-330`; `showCreateVendorModal` `:333-338`; `closeVendorModal` `:340-343`; `editVendor` `:345-357`; `deactivateVendor` `:359-377`; `closeConfirmModal` `:379-382`; `viewVendorCosts` `:433-446`; `closeCostsModal` `:448-453`; `loadVendorCosts` `:455-474`; `filterCosts` `:476-487`; `renderCosts` `:489-550`; `exportCostsCSV` `:552-586`; `formatDate` `:588-591`; `showToast` `:593-603`; `updateVendorCount` `:617-626`.
- `public/js/official-invoice-pdf.js` (24 lines): `downloadOfficialInvoice` asks `getOfficialInvoicePdf` for the PDF and saves it.
- `public/js/retry-utils.js` (142 lines): `classifyError` `public/js/retry-utils.js:20-48`; `refreshAuthToken` `:50-57`; `callOnRetrying` `:59-63`; `getTransportDelay` `:65-69`; `sleep` `:71-75`; `retryTransport` `:77-95`; `retryAuth` `:97-106`; `retryServerPhaseOne` `:108-112`; `withRetry` `:114-140`.
- `public/js/theme-toggle.js` (74 lines): `initTheme` `public/js/theme-toggle.js:9-16`; `updateIcons` `:19-43`; `toggleTheme` `:46-58`.
- `public/js/tour-details.js` (1874 lines): `formatDateYMD` `public/js/tour-details.js:226-231`; `sendAgentLog` `:233-242`; `normalizeSlot` `:249-256`; `resolveStartTime` `:258-264`; `extractPaxFromSummary` `:266-278`; `applyPaxToTitle` `:280-286`; `getTourDateTime` `:288-293`; `isNotFoundError` `:295-298`; `validateTourByDateSlot` `:300-309`; `tryRecoverEventForTour` `:311-333`; `init` `:335-385`; `updateUILanguage` `:387-441`; `updateLinkLabel` `:405-416`; `initLanguageToggle` `:443-455`; `handleLogout` `:457-465`; `loadAllTours` `:467-568`; `loadAssignedToursFromFirestore` `:570-598`; `buildTourSelectors` `:600-661`; `buildLabel` `:619-625`; `syncTourSelectors` `:663-680`; `handleMissingEvent` `:682-698`; `navigateTour` `:700-705`; `loadCurrentTour` `:707-849`; `getTourGuestDetails` `:851-898`; `renderVendorCostsForm` `:906-979`; `loadVendorsList` `:981-1013`; `renderVendorAccordion` `:1015-1101`; `toggleVendorCard` `:1103-1144`; `openCard` `:1104-1112`; `closeCard` `:1114-1121`; `updateVendorAmount` `:1146-1148`; `handleVendorPhotoChange` `:1150-1183`; `removeVendorPhoto` `:1185-1197`; `buildVendorCostsErrorFingerprint` `:1199-1212`; `mapVendorCostsErrorToI18nKey` `:1214-1230`; `handleVendorCostsSubmit` `:1236-1579`; `uploadVendorFn` `:1419-1449`; `compressImage` `:1585-1632`; `computeTicketHash` `:1634-1647`; `getMonthFolderName` `:1649-1655`; `handleError` `:1661-1694`; `showLoading` `:1696-1704`; `hideLoading` `:1706-1710`; `showErrorState` `:1712-1717`; `showEmptyState` `:1719-1721`; `showError` `:1723-1742`; `formatDate` `:1744-1751`; `goBack` `:1753-1755`; `showVendorToast` `:1757-1786`; `showResultModal` `:1788-1832`.
- `public/js/tour-guide-group-manager.js` (201 lines): `validateGroupAllocation` `public/js/tour-guide-group-manager.js:34-38`; `createTourGuideGroupButton` `:40-50`; `openTourGuideGroup` `:52-201`; `message` `:94-97`; `updateSum` `:100-105`; `setBusy` `:106-114`; `load` `:115-159`.
- `public/login.html` (201 lines): `beginSignIn` `public/login.html:118-126`; `unlockSignIn` `:128-136`; `redirectForRole` `:138-143`.
- `public/manager-assignments.html` (334 lines).
- `public/manager-guides.html` (308 lines).
- `public/manager-inbox.html` (225 lines).
- `public/manager-invoices.html` (420 lines).
- `public/manager-unassigned-tours.html` (296 lines).
- `public/manager-vendors.html` (450 lines).
- `public/manager.html` (323 lines).
- `public/manifest.json` (18 lines).
- `public/my-invoices.html` (352 lines).
- `public/set-password.html` (549 lines): `getPrefilledEmailFromUrl` `public/set-password.html:238-253`; `clearGuideRedirectCountdown` `:261-266`; `resetCopyButton` `:268-272`; `showCopySuccess` `:274-282`; `redirectToGuidePage` `:284-287`; `startGuideRedirectCountdown` `:289-303`; `showGuideWelcomeInterstitial` `:305-320`; `verifyCode` `:384-413`; `showError` `:537-543`.
- `public/sw.js` (134 lines): `isHashedAsset` `public/sw.js:59-62`; `isStaticImage` `:64-66`; `networkFirst` `:68-93`; `fetchAndFallback` `:95-100`; `cacheFirst` `:102-113`.
- `public/tour-details.html` (308 lines).
- `scripts/brand.js` (119 lines): `luminance` `scripts/brand.js:16-20`; `validateBrand` `:22-59`; `loadBrand` `:61-66`; `writeAppleIcon` `:68-107`; `chunk` `:88-98`.
- `scripts/deploy-guard.js` (21 lines).
- `scripts/post-build.js` (51 lines).
- `tailwind-input.css` (3 lines).
- `tailwind.config.js` (6 lines).
- `tests/apps-script-contract-characterization.test.js` (252 lines): `loadProxy` `tests/apps-script-contract-characterization.test.js:6-30`; `loadGuideInvoices` `:32-92`.
- `tests/bookeo-make.integration.test.js` (94 lines): `loadBookeo` `tests/bookeo-make.integration.test.js:13-31`; `guide` `:34-37`; `shiftChange` `:38-41`.
- `tests/create-demo-booking.test.js` (83 lines): `loadScript` `tests/create-demo-booking.test.js:5-29`.
- `tests/demo-inbox.test.js` (54 lines).
- `tests/demo-simulate.test.js` (21 lines).
- `tests/deploy-guard.test.js` (64 lines).
- `tests/e2e/set-password.spec.js` (161 lines): `expectPasswordFormUnavailable` `tests/e2e/set-password.spec.js:8-17`; `openExpiredState` `:19-25`.
- `tests/firestore-rules.test.js` (483 lines): `seed` `tests/firestore-rules.test.js:68-72`; `cost` `:76-83`.
- `tests/guide-availability-warning.test.js` (76 lines).
- `tests/guide-availability.integration.test.js` (197 lines): `request` `tests/guide-availability.integration.test.js:12-15`; `guide` `:16-20`; `opportunity` `:21-24`; `states` `:25-28`; `confirmedClosure` `:150-157`.
- `tests/guide-dashboard.real.test.js` (194 lines): `buildDashboardDom` `tests/guide-dashboard.real.test.js:3-25`; `createGuideDashboardModule` `:27-91`.
- `tests/helpers/fake-firestore.js` (61 lines): `createFakeFirestore`, in-memory Firestore for the manager screens.
- `tests/helpers/load-real-module.js` (97 lines): `compileModuleSource` `tests/helpers/load-real-module.js:6-16`; `loadModuleFromSource` `:18-86`; `loadRealModule` `:88-92`.
- `tests/login.real.test.js` (159 lines): `buildLoginDom` `tests/login.real.test.js:8-17`; `createLoginModule` `:19-55`; `href` `:26-28`; `href` `:29-32`; `submitLoginForm` `:57-66`.
- `tests/manager-assignment-characterization.test.js` (108 lines): `setup` `tests/manager-assignment-characterization.test.js:6-38`.
- `tests/manager-guide-invitation.real.test.js` (182 lines): shifts stay marked as not invited until Calendar confirms.
- `tests/manager-invoices-accounting.real.test.js` (105 lines): the manager sees a failed accounting email and can resend it.
- `tests/manager-unassigned-tours.real.test.js` (124 lines): `buildManagerDom` `tests/manager-unassigned-tours.real.test.js:3-5`; `createManagerUnassignedModule` `:7-55`.
- `tests/official-invoice-pdf.test.js` (60 lines): the browser download of an invoice.
- `tests/retry-utils.test.js` (185 lines).
- `tests/tour-details.real.test.js` (471 lines): `dataUrlFor` `tests/tour-details.real.test.js:7-9`; `buildTourDetailsDom` `:11-26`; `createCallableMocks` `:28-57`; `createTourDetailsModule` `:59-130`; `createBaseState` `:132-153`; `setFormValues` `:155-158`; `setVendorCards` `:160-162`; `submitVendorCosts` `:164-173`.
- `tests/tour-guide-group-manager.test.js` (84 lines): `setup` `tests/tour-guide-group-manager.test.js:4-17`.
- `tests/tour-guide-groups.integration.test.js` (87 lines).
- `vite.config.js` (53 lines): `transformIndexHtml` `vite.config.js:17-27`.
<!-- ia_lab:fin indice -->

## Build, run, and test

<!-- ia_lab:generado comandos -->
- Tests: `npm test` (Cloud Functions + web), `npm run test:emulators` (Firestore rules and integration, needs the Firestore emulator).
- Command-line options in the code: `--sync`.
- Configuration keys read by the code: `ACCOUNTING_EMAIL`, `API_KEY`, `APPS_SCRIPT_API_KEY`, `APPS_SCRIPT_URL`, `APP_URL`, `FIRESTORE_EMULATOR_HOST`, `HOSTING_URL`, `MANAGER_EMAIL`, `RL_COUNT`, `RL_WINDOW_START`, `SECOND_TURN_ALERT_EMAIL`, `SECOND_TURN_LOOKAHEAD_DAYS`, `SECOND_TURN_PAX_THRESHOLD`, `TOUR_EMAIL_CALLER_SERVICE_ACCOUNT`.
<!-- ia_lab:fin comandos -->

`npm run build` runs `brand:sync` (validates `brand.config.json`, writes
`functions/brand.generated.json`), then Tailwind, `vite build`, and
`scripts/post-build.js` (writes `dist/manifest.json` from the brand and
copies the brand's icon). `firebase deploy` runs the build itself; for the
live demo it also runs `scripts/deploy-guard.js` first, which stops a deploy
that would lose something already published (see docs/SETUP.md). `npm run dev` runs a Vite dev server against the
Firebase emulators (`firebase emulators:start`); see docs/SETUP.md for the
full local setup, including the parts of the demo that cannot be exercised
without a deployed Apps Script Web App. `npm test` runs the Functions Vitest suite
(`functions/__tests__/`) and the root Jest suite (`tests/`) except the
emulator tests, which `npm run test:emulators` runs against the Firestore
emulator; `playwright.config.js` targets the Hosting
emulator and needs the emulators running by hand (see "Known limitations"
below).

## Data formats, inputs and outputs

- **`brand.config.json`** (repository root): an object with the fields
  `name`, `tagline`, `logo`, `primaryColor` (default `#0f5c4d`),
  `accentColor` (default `#b45309`), and `contactEmail` (default
  `hello@example.com`; `tagline` defaults to "Operations platform for tour
  companies"; `name` has no default). `logo` is a path relative to
  `public/`. Validated by `validateBrand`/`loadBrand`
  (`scripts/brand.js:22-59`, `scripts/brand.js:61-66`); an invalid or
  missing field fails the build with the matching
  `brand.config.json: "<field>" ...` message (required name, 1-40
  characters; tagline at most 80 characters; logo file must exist; each
  color must be `#rrggbb`; a JSON parse failure gives
  `brand.config.json: invalid JSON`; a malformed email gives
  `"contactEmail" is not an email address`). Contrast is only checked
  against white text/background, never black: `primaryColor` needs a
  4.5:1 ratio against white, `accentColor` a 3:1 ratio against white
  (`luminance`, `scripts/brand.js:16-20,42-52`).
- **`functions/demo-data/seed.json`**: fixed, hand-written demo dataset —
  a `manager` object (`id`, `name`, `email`), a `tours` array (each item
  with `id`, `title` only), `guides`/`vendors` arrays (each item with
  `id`, `name`, `email`), and a `bookings` array (each item with `id`,
  `tourId`, `dayOffset`, `slot`, `pax`, and an optional `guideId`). Read
  and validated once a night, by the nightly reset, via `buildDemoState`
  (`functions/src/demo-reset.js:131-161`, `functions/src/demo-reset.js:163-185`, `functions/src/demo-reset.js:187-229`, `functions/src/demo-reset.js:231-233`, `functions/src/demo-reset.js:235-238`, `functions/src/demo-reset.js:240-398`): every row is checked in full,
  in this order, before duplicates are considered — `id` must match
  `^[A-Za-z0-9_-]{1,100}$` (`ID_RE`, `functions/src/demo-reset.js:21,125-129`);
  `guides`/`vendors` rows need an `email` ending in `@example.com`;
  `tours` rows need a non-empty `title` (dropped otherwise, logged `seed:
  tour <id> without title discarded`); `bookings` rows need a `dayOffset`
  integer from -30 to 60, a `tourId` naming a tour kept so far, a `slot`
  that is a key of `SLOT_TIMES` (`MAÑANA`/`T1`/`T2`/`T3`), and a `pax`
  integer from 1 to 99; a later duplicate `id` is dropped and logged
  (`seed: duplicate <list> id <id>, kept the first`). A booking's
  `guideId` that names no kept guide is logged (`seed: booking <id>
  unknown guide <guideId>`) but the booking is still created, without a
  guide. If `manager.id` is not `demo-manager` or `manager.email` does not
  end in `@example.com`, the whole nightly reset is aborted and nothing
  else is rebuilt that night (`managerIsValid`,
  `functions/src/demo-reset.js:22,235-238,579-582`). A dropped row is
  never used for anything else, including as the kept copy of a later
  duplicate. Dates are computed as `today + dayOffset` in `Europe/Madrid`.
- **`demo_meta` documents**: `demo_meta/simulate` has a `timestamps` array
  of millisecond epoch numbers, one per simulated booking in the last
  rolling hour, trimmed on each call (`functions/src/demo-simulate.js:57-73`);
  `demo_meta/reset` has `startedAt`/`finishedAt` Firestore timestamps
  (`finishedAt` is `null` while a reset is running), used as the nightly
  reset's overlap lock (`functions/src/demo-reset.js:558-568`, `functions/src/demo-reset.js:570-573`, `functions/src/demo-reset.js:575-597`).
- **`demo_bookings` documents**: one per simulated booking — the fields
  of `pickSimulatedBooking`'s return value (`tour`, `date`, `time`,
  `pax`), plus `status` (`pending`/`confirmed`), `createdAt`,
  `managerUid`, and `eventId` once the Apps Script event exists
  (`functions/src/demo-simulate.js:18-33,55-73,112`).
- **Cloud Functions callables used by the frontend**, by concern
  (`functions/index.js` is the only place that decides what is actually
  deployed): demo-only — `demoSignIn` (`{ role }` → `{ token }`),
  `requestPasswordReset` (`{ email }`), `simulateBooking` (no arguments →
  `{ tour, date, time, pax }`); guide sign-up — `assignGuideClaims`
  (called with a direct `fetch`, not `httpsCallable`, from
  `public/js/completar-registro.js`); availability/trades —
  `changeGuideAfternoonAvailability`, `createTradeOffer`,
  `claimTradeOffer`, `cancelTradeOffer`; vendor costs and guide groups —
  `appendVendorCosts`, `getTourGuideGroup`, `saveTourGuideGroup`,
  `retryTourGuideGroupCalendar`; guide invoices —
  `manualGenerateGuideInvoices`, `refreshGuideInvoice`,
  `managerApproveInvoice`, `managerRejectInvoice`, `resendAccountingEmail`,
  `getOfficialInvoicePdf`,
  `guideApproveReport`, `guideRejectReport`, `uploadOfficialInvoice`,
  `managerSendToGuide`; the Apps Script proxy —
  `proxyValidateTour`, `proxyAddGuideToEvent`, `proxyRemoveGuideFromEvent`,
  `proxyGetEventDetails`, `proxyGetAssignedTours`,
  `proxyGetAssignedToursForGuide`, `proxyGetUnassignedTours`,
  `proxyGetGuideAssignmentCount`, `proxyGetVendorCosts`,
  `proxyCheckTicketHashes`, `proxyUploadSingleVendorTicket`,
  `proxyWriteVendorCostsToSheet` (`functions/src/proxy-appsscript.js`).
  These names, and the Apps Script contract below, are part of §7's
  invariants: they do not change.
- *`demo_inbox` documents*: fields `to`, `subject`, `text`, `html`,
  `source`, `sendAt`, `createdAt`, and `attachments` (file names only) when the
  email has any, written by `sendDemoMail`/
  `writeBookingEmails` (`functions/src/demo-mail.js`); read only by the
  manager, through `public/js/demo-inbox.js`.
- *Apps Script Web App* (`Código.js`): JSON in/out over HTTPS, see the
  endpoint list in `docs/ARCHITECTURE.md`'s "Cloud Functions ↔ Apps Script
  contract"; `resetDemoCalendar` and `createDemoBooking` are the two the
  demo-only code depends on.
- *Firestore collections*: `guides`, `shifts` (as a `guides/{id}/shifts`
  subcollection), `vendors`, `vendor_costs`, `vendor_ticket_hashes`,
  `vendor_arrival_alerts`, `guide_invoices`, `trade_offers`,
  `second_turn_alerts`, `tour_guide_groups`, `guide_availability_requests`,
  `guide_availability_notifications`, `notifications`, `config`
  (`config/salary_table`), `demo_inbox`, `demo_meta`, `demo_bookings`, and
  the Bookeo-only `bookeo_blocks` (unused by this build, since
  `bookeo-rate-limiting.js` is not exported). See `docs/ARCHITECTURE.md`'s
  "Firestore schema" for the full field shapes and access rules.

## Invariants and security boundaries

- The brand's default name ("Crewtrail", case-insensitively) must not
  appear anywhere under `public/`, `src/`, `functions/` (other than the
  generated, gitignored `brand.generated.json`), `scripts/`, the Apps
  Script files, `vite.config.js`, `firebase.json`, or any `package.json` —
  only in `brand.config.json` and in documentation.
- No production identifier, secret, or real person's data may appear in
  the published repository: no hard-coded Firebase project IDs, Apps
  Script `scriptId`, Calendar/Drive/Sheet IDs, API keys, or email
  addresses outside `@example.com`/`@example.org`/`@example.net`.
  The only exception is the live demo's Firebase project ID, already public
  in its address, in `publicar.json`: without it the publishing lock does
  not know which project to protect.
  `public/js/firebase-config.js` carries no configuration values at all —
  it loads them at runtime from `/__/firebase/init.json` (Hosting) or
  `/firebase-config.local.json` (local dev, gitignored), and only those
  two sources.
- The Apps Script project only requests the `calendar.app.created`,
  `drive.file`, and `script.external_request` OAuth scopes
  (`appsscript.json`); its code must never call `CalendarApp`, `DriveApp`,
  `SpreadsheetApp`, `GmailApp`, `MailApp`, or `ScriptApp.newTrigger`. Every
  request to it is authenticated by an `apiKey` value checked
  server-side in `Código.js` against the `API_KEY` script property; every
  endpoint except `createDemoBooking` gets it as a GET query parameter,
  while `createDemoBooking` sends it in the JSON body of a POST
  (`createCallAppsScript`, `functions/src/shared.js:49-92`). If Google
  rejects the reduced OAuth scope on first deploy, this build does not
  fall back to a broader one; deployment simply stops.
- Nothing in this build sends real email: every path that used to call an
  email provider or Firebase Auth's own email sending writes to
  `demo_inbox` instead (`functions/src/demo-mail.js`); no `BREVO_API_KEY`,
  `api.brevo.com`, `@sendgrid/mail`, `GmailApp`, or `MailApp` may appear
  under `functions/` or in the Apps Script.
- `demo_inbox` and `demo_meta` are readable only by the `role == 'manager'`
  claim and are never written to from the browser (`firestore.rules`); all
  writes go through Cloud Functions with the Admin SDK.
- `simulateBooking` requires the `role == 'manager'` claim and enforces a
  20-per-rolling-hour, site-wide rate limit inside a Firestore transaction
  on `demo_meta/simulate` (`functions/src/demo-simulate.js`); callers
  without the claim get `permission-denied`, callers past the limit get
  `resource-exhausted`.
- The nightly reset (`resetDemo`, `functions/src/demo-reset.js`) only
  deletes non-seed Firebase Auth accounts when it is running in the
  Firebase project named by the `DEMO_FIREBASE_PROJECT_ID` deploy
  parameter; in any other project it leaves every account untouched and
  logs that it did so. It also refuses to run a second overlapping
  execution: a `demo_meta/reset` lock held for less than 15 minutes makes a
  concurrent run log `reset already running` and exit without writing
  anything.
- The Bookeo/Make HTTP endpoints (`bookeo-rate-limiting.js`,
  `bookeo-make-results.js`) and the FCM push code
  (`functions/src/push-notifications.js`, removed) must stay out of
  `functions/index.js`'s exports; this build never calls Bookeo, Make,
  Brevo, or any external service other than its own Apps Script Web App.
- Each classic-script file under `public/js/` keeps its own names inside
  one wrapping function and publishes only its page's object (or, in a module
  file, only what it explicitly exports) — no bare top-level constant or
  function name that could collide with another script loaded on the same
  page.
- The frontend stays plain HTML/JS with no framework, bundled with Vite,
  and the modular Firebase JS SDK (10.x) — no jQuery, React, or similar;
  the demo data stays a fixed, hand-written `seed.json`, never generated
  with `@faker-js/faker` or any other dependency.
- `functions/index.js` exports exactly 7 scheduled (`onSchedule`)
  functions, by name: `generateGuideInvoices`, `checkUploadDeadlines`,
  `checkMissingCosts`, `checkSecondTurnAlerts`, `expireTradeOffers`,
  `generateMonthlyShifts`, `resetDemo`; `resetDemo`'s own schedule is
  fixed at `0 3 * * *` in `Europe/Madrid` (`functions/src/demo-reset.js:612-618`).
  No other scheduled function may be exported, and this one's cron
  expression and time zone must not change without updating this
  invariant.
- `demoSignIn` only ever mints a custom token for `uid` `demo-manager` (role
  `manager`) or the seed's first guide, `demo-guide-1` by default (role
  `guide`); any other `role` value is rejected with `invalid-argument`
  (`functions/src/demo-auth.js:25-39`). Firebase's `createCustomToken`
  itself refuses the reserved claims `aud`, `exp`, `iat`, `iss`, `sub`,
  `nonce`, `firebase`, and `user_id`, so no custom claim added to this
  call may use those names.
- `simulateBooking`'s random booking always comes from `SLOT_TIMES`
  (`MAÑANA` 12:00, `T1` 17:15, `T2` 18:15, `T3` 19:15,
  `functions/src/bookeo-rate-limiting.js:49-54`), a date from tomorrow up
  to 14 days ahead in `Europe/Madrid`, and 2 to 12 guests
  (`pickSimulatedBooking`, `functions/src/demo-simulate.js:18-33`).
- The root package is named `tour-operations-platform` and the Functions
  package `tour-operations-functions` (`package.json:2`,
  `functions/package.json:2`); both pin `engines.node` to `22`.

## Known limitations

- The mobile app (Capacitor) and its FCM push notifications are out of
  scope for this build; the web app has no push notifications of its own.
- The Bookeo/Make webhook integration (`bookeo-rate-limiting.js`,
  `bookeo-make-results.js`) is not exported from `functions/index.js`, so
  it is not deployed; `sync-cancellations.js`'s scheduled job is not
  exported either, but its `manualSyncCancellations` callable is, even
  though no page under `public/js/` calls it. The two ways this build
  actually creates a booking are `simulateBooking` and the nightly
  reset's own seed bookings (`applyDemoState`,
  `functions/src/demo-reset.js:298-366`).
- There is no purely local way to seed the Firestore emulators: `resetDemo`
  always calls the deployed Apps Script Web App first and aborts before
  touching Firestore if that call fails, and the local `firebase.json`
  does not configure the Pub/Sub emulator needed to trigger an `onSchedule`
  function by hand (see docs/SETUP.md).
- Firestore security rules, the real deployment, the Apps Script Web App,
  and the service worker's offline behavior cannot be exercised by the
  project's own automated tests; they need a deployed or emulated Firebase
  project and a browser (see `tests/firestore-rules.test.js` and
  `playwright.config.js`, both run by hand, not by the acceptance tests).
- GitHub dependency advisories opened after this build is published are
  out of scope; only the vulnerabilities known at the time of this change
  were addressed.

## Version history

<!-- ia_lab:generado historial -->
- ENC-20261105-03 — v3: public build with a configurable brand and its own demo (one-click sign-in, demo inbox, "Simulate booking", seed data with a nightly reset, Apps Script with minimal permissions).
<!-- ia_lab:fin historial -->

<!-- ia_lab: ENC-20261105-03 -->
