# Crewtrail — local setup and deployment

Back to the [README](../README.md) · [Español](SETUP.es.md)

## Running it locally

1. Install dependencies: `npm install` in the repository root and in
   `functions/`.
2. Copy `.firebaserc.example` to `.firebaserc` and copy
   `public/firebase-config.local.example.json` to
   `public/firebase-config.local.json`; put the same project ID in both
   files (the emulators separate data by project, so the browser and the
   Cloud Functions have to agree on which project they are using — a real
   Firebase project is not required for the emulators). The `apiKey`,
   `appId`, and `messagingSenderId` in `firebase-config.local.json` can stay
   as the example values.
3. Start the emulators, passing that same project ID:
   ```
   firebase emulators:start --project your-project-id
   ```
   This serves Cloud Functions on port 5001, Firestore on port 8082,
   Firebase Auth on port 9099, Hosting on port 5000, and the Emulator UI.
   The Hosting emulator serves the `dist/` folder as-is (`firebase.json`'s
   `hosting.public`), so it only has something to serve after `npm run
   build`.
4. In another terminal, run `npm run dev` to start a Vite dev server. This
   is the one that talks to the running emulators: `public/js/firebase-
   config.js` connects to the Auth, Firestore, and Functions emulators only
   when the page is served by the Vite dev server on `localhost`/`127.0.0.1`
   (`import.meta.env.DEV`). One call bypasses the Functions emulator even in
   this mode: `public/js/completar-registro.js` calls `assignGuideClaims`
   with a direct `fetch` to
   `https://us-central1-<projectId>.cloudfunctions.net/...`, so that one
   request always needs a real deployed `assignGuideClaims` function (or a
   stub) to complete the guide sign-up flow locally.
5. The emulators start empty, and there is no purely-local way to fill them:
   the only function that writes the seed data, `resetDemo`, always calls
   the deployed Apps Script Web App's `resetDemoCalendar` action first and
   aborts without touching Firestore if that call fails
   (`functions/src/demo-reset.js:428-441`) — without `APPS_SCRIPT_URL` and
   `APPS_SCRIPT_API_KEY` pointing at a real deployed Web App,
   `callAppsScript` throws `APPS_SCRIPT_URL not configured`
   (`functions/src/shared.js:64`). `firebase.json` also does not configure
   the Pub/Sub emulator that the Functions emulator needs to load an
   `onSchedule` function, and the Emulator UI has no action to run one on
   demand. The seed data is loaded by the nightly `resetDemo` run on the
   deployed project, or by triggering that same deployed function once by
   hand right after the first deploy (see "Deployment summary" below),
   which needs the demo Apps Script Web App and its two secrets.
6. Run the tests: `npm test` runs the Cloud Functions tests and the web
   tests; `npm run test:emulators` runs the Firestore rules and integration
   tests against the Firestore emulator (needs `firebase-tools` and Java 11+).

A production build (`npm run build`, served by the Hosting emulator or real
Hosting) does not read `firebase-config.local.json` directly: at runtime,
`loadFirebaseConfig` (`public/js/firebase-config.js:6`) first tries
`/__/firebase/init.json`, which Firebase Hosting and its emulator serve
automatically for the project they are running as, and only falls back to
`/firebase-config.local.json` if that request fails.

## Deployment summary

1. Create a Firebase project on the Blaze plan and enable Authentication,
   Firestore, and Hosting.
2. Grant the Cloud Functions service account the **Service Account Token
   Creator** role (needed to mint demo sign-in tokens).
3. Create the Apps Script project with `clasp`, set the `API_KEY` script
   property first, then run `setupDemo()` once from the Apps Script editor
   (it creates the demo calendar, Drive folders, and Sheets spreadsheet, and
   refuses to run if `API_KEY` is not set yet), and deploy it as a Web App.
4. Set the `APPS_SCRIPT_URL` and `APPS_SCRIPT_API_KEY` Cloud Functions
   secrets to that Web App's URL and API key. `firebase deploy` also asks
   for the `MAKE_WEBHOOK_URL` secret, used only by the production booking
   integration, which the demo does not run: any placeholder value works.
5. Deploy (this also runs `npm run build`):
   ```
   firebase deploy
   ```
   `firebase deploy` will also ask for the `DEMO_FIREBASE_PROJECT_ID`
   Cloud Functions parameter: the Firebase project ID of this demo
   deployment. The nightly reset only deletes non-seed Firebase Auth
   accounts when it is running in that project; otherwise it leaves every
   account untouched.
6. Trigger the nightly reset function once by hand so the demo starts with
   data instead of waiting for its first scheduled run.

## Publishing the live demo

Only for the maintainers of https://crewtrail-demo.web.app. Every
`firebase deploy` to that project first runs `scripts/deploy-guard.js`, which
compares the new version with the published one and stops if something would
be lost. The comparison is done by a release tool that is not part of this
repository; without it, the live demo cannot be published. `publicar.json`
says what is compared. The website states its commit in `/publicado.json`;
functions and rules are recorded as `empezado/<part>/<date>` (started) and
`publicado/<part>/<date>` (finished) tags, which must not be moved or deleted.
Deploys to any other Firebase project skip all
of this. The Apps Script project is not covered.

## Branding

The name, tagline, logo, colors, and contact email shown across the app come
from `brand.config.json` at the repository root. `npm run build` (via
`npm run brand:sync`) validates it and refuses to build with a clear error
message if a value is missing or invalid — see `scripts/brand.js` for the
exact checks and messages (required name, tagline length, a logo file that
exists under `public/`, colors in `#rrggbb` with enough contrast against
white, and a well-formed contact email).

