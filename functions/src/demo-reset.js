'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineString } = require('firebase-functions/params');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getApp } = require('firebase-admin/app');
const { logger } = require('firebase-functions');
const { SLOT_TIMES } = require('./bookeo-rate-limiting');
const { callAppsScript } = require('./shared');
const { writeBookingEmails } = require('./demo-mail');
const { findSalaryRange } = require('./salary-range');

const RESET_LOCK_WINDOW_MS = 15 * 60 * 1000;
const FUTURE_EMAIL_OFFSET_DAYS = 2;
const SHIFT_DAY_MIN = -30;
const SHIFT_DAY_MAX = 60;
const SLOTS = ['MAÑANA', 'T1', 'T2', 'T3'];
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const MANAGER_INVALID_WARNING = 'seed: manager invalid, reset aborted';
const AUTH_DELETE_CHUNK = 1000;
// Collections the demo owns besides the ones in state.docs: emptied every
// night even when a visitor's actions left stray documents in them.
const EXTRA_DEMO_COLLECTIONS = [
  'trade_offers', 'second_turn_alerts', 'tour_guide_groups', 'demo_bookings',
  'notifications', 'guide_availability_requests', 'guide_availability_notifications',
  'vendor_arrival_alerts', 'vendor_ticket_hashes'
];
// A trade offer published on the shift is only valid 2 days or more before it
// (trades.js: calculateTradeExpiryTimestamp); one less day and it would be
// created already expired for a reset that runs at 03:00.
const TRADE_OFFER_MIN_DAY_OFFSET = 3;
// Demo-only salary table (written to config/salary_table on every reset) used
// both to seed that config doc and to compute the same salary buildDemoState
// writes into vendor_costs/guide_invoices, so they never drift apart.
const DEMO_SALARY_RANGES = [
  { minPax: 1, maxPax: 2, pagoNeto: 40 },
  { minPax: 3, maxPax: 5, pagoNeto: 55 },
  { minPax: 6, maxPax: 8, pagoNeto: 70 },
  { minPax: 9, maxPax: 12, pagoNeto: 90 }
];
// Rotates the guide_invoices demo invoices across every status the guide
// invoices page actually renders (my-invoices.html / guide-invoices.js),
// instead of leaving every one of them stuck on MANAGER_REVIEW.
const INVOICE_STATUS_ROTATION = ['PENDING_GUIDE_APPROVAL', 'WAITING_INVOICE_UPLOAD', 'APPROVED', 'REJECTED', 'MANAGER_REVIEW'];
// Project the public demo runs on; resetDemo only deletes stray (non-seed)
// Auth accounts when it is actually running there. Declared as a deploy
// parameter (never hard-coded, §4.3/§15 D-3): `firebase deploy` asks for it
// if it is missing, and it is left unset (or different) on every other
// Firebase project the adopted code gets deployed to.
const demoFirebaseProjectId = defineString('DEMO_FIREBASE_PROJECT_ID', {
  description: 'Project ID of the Firebase project that hosts the public demo. ' +
    'resetDemo only deletes Auth accounts that are not in demo-data/seed.json ' +
    'when it runs in this exact project; leave unset on any other project so ' +
    'resetDemo never deletes a real account there.'
});

// --- fechas en Europe/Madrid, sin depender del reloj del sistema -------------------

function normalizeToday(today) {
  if (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today)) return today;
  const date = today instanceof Date ? today : new Date(today);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

function sumDays(fecha, n) {
  const [year, month, day] = fecha.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + n));
  return result.toISOString().slice(0, 10);
}

function madridOffset(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Madrid', timeZoneName: 'shortOffset'
  }).formatToParts(new Date(`${date}T12:00:00Z`));
  const zone = parts.find(part => part.type === 'timeZoneName')?.value || 'GMT+1';
  const hours = Number(zone.match(/GMT([+-]\d+)/)?.[1] || 1);
  return `${hours >= 0 ? '+' : '-'}${String(Math.abs(hours)).padStart(2, '0')}:00`;
}

// Igual que getMadridMidnightDate de trades.js:161-168, pero para una hora
// local cualquiera (00:00, 03:00...), no solo medianoche: el desfase de
// Europe/Madrid se busca con un punto fijo sobre esa hora exacta, no sobre
// el mediodía del día, que puede caer al otro lado del cambio de hora.
function getTimeZoneOffsetMilliseconds(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value;
    return acc;
  }, {});
  const utcEquivalent = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second)
  );
  return utcEquivalent - date.getTime();
}

function madridInstant(date, time) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  for (let i = 0; i < 3; i += 1) {
    const offset = getTimeZoneOffsetMilliseconds(new Date(guess), 'Europe/Madrid');
    const adjusted = Date.UTC(year, month - 1, day, hour, minute, 0) - offset;
    if (Math.abs(adjusted - guess) < 1000) { guess = adjusted; break; }
    guess = adjusted;
  }
  return new Date(guess);
}

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// --- validacion de la semilla (seed.json), «Datos que edita el usuario» ------------

function rowId(row) {
  if (!row || row.id === undefined || row.id === null) return null;
  const id = String(row.id);
  return ID_RE.test(id) ? id : null;
}

function processNamedList(list, kind, warnings, { requireEmail }) {
  const items = Array.isArray(list) ? list : [];
  const seen = new Set();
  const kept = [];
  items.forEach((row, index) => {
    const id = rowId(row);
    if (id === null) {
      warnings.push(`seed: ${kind}[${index}] without id discarded`);
      return;
    }
    let email;
    if (requireEmail) {
      if (row.email === undefined || row.email === null || String(row.email).trim() === '') {
        warnings.push(`seed: ${kind} ${id} without email discarded`);
        return;
      }
      email = String(row.email).trim();
      if (!/@example\.com$/i.test(email)) {
        warnings.push(`seed: ${kind} ${id} email must be @example.com`);
        return;
      }
    }
    if (seen.has(id)) {
      warnings.push(`seed: duplicate ${kind} id ${id}, kept the first`);
      return;
    }
    seen.add(id);
    kept.push(requireEmail ? Object.assign({}, row, { id, email }) : Object.assign({}, row, { id }));
  });
  return kept;
}

function processTours(list, warnings) {
  const items = Array.isArray(list) ? list : [];
  const seen = new Set();
  const kept = [];
  items.forEach((row, index) => {
    const id = rowId(row);
    if (id === null) {
      warnings.push(`seed: tours[${index}] without id discarded`);
      return;
    }
    if (!row.title || String(row.title).trim() === '') {
      warnings.push(`seed: tour ${id} without title discarded`);
      return;
    }
    if (seen.has(id)) {
      warnings.push(`seed: duplicate tours id ${id}, kept the first`);
      return;
    }
    seen.add(id);
    kept.push(Object.assign({}, row, { id }));
  });
  return kept;
}

function processBookings(list, warnings, toursById) {
  const items = Array.isArray(list) ? list : [];
  const seen = new Set();
  const kept = [];
  items.forEach((row, index) => {
    const id = rowId(row);
    if (id === null) {
      warnings.push(`seed: bookings[${index}] without id discarded`);
      return;
    }
    if (row.dayOffset === undefined || row.dayOffset === null) {
      warnings.push(`seed: booking ${id} without dayOffset discarded`);
      return;
    }
    if (!Number.isInteger(row.dayOffset) || row.dayOffset < -30 || row.dayOffset > 60) {
      warnings.push(`seed: booking ${id} dayOffset out of range`);
      return;
    }
    if (row.tourId === undefined || row.tourId === null || String(row.tourId).trim() === '') {
      warnings.push(`seed: booking ${id} without tourId discarded`);
      return;
    }
    if (!toursById.has(row.tourId)) {
      warnings.push(`seed: booking ${id} unknown tour ${row.tourId}`);
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(SLOT_TIMES, row.slot)) {
      warnings.push(`seed: booking ${id} unknown slot ${row.slot}`);
      return;
    }
    if (!Number.isInteger(row.pax) || row.pax < 1 || row.pax > 99) {
      warnings.push(`seed: booking ${id} pax out of range`);
      return;
    }
    if (seen.has(id)) {
      warnings.push(`seed: duplicate bookings id ${id}, kept the first`);
      return;
    }
    seen.add(id);
    kept.push(Object.assign({}, row, { id }));
  });
  return kept;
}

function slug(id) {
  return String(id).toLowerCase().replace(/[^a-z0-9-]/g, '');
}

function managerIsValid(manager) {
  return !!manager && manager.id === 'demo-manager'
    && typeof manager.email === 'string' && /@example\.com$/i.test(manager.email.trim());
}

// --- collections besides functions/demo-data/seed.json rows, used elsewhere -------

function validTours(seed) {
  return processTours(seed?.tours, []);
}

function validGuides(seed) {
  return processNamedList(seed?.guides, 'guides', [], { requireEmail: true });
}

// --- buildDemoState(seed, today): funcion pura ------------------------------------

function buildDemoState(seed, today) {
  if (!managerIsValid(seed?.manager)) {
    return { users: [], docs: {}, calendarEvents: [], warnings: [MANAGER_INVALID_WARNING] };
  }

  const todayStr = normalizeToday(today);
  const warnings = [];

  const guides = processNamedList(seed?.guides, 'guides', warnings, { requireEmail: true });
  const vendors = processNamedList(seed?.vendors, 'vendors', warnings, { requireEmail: true });
  const tours = processTours(seed?.tours, warnings);
  const toursById = new Map(tours.map(t => [t.id, t]));
  const guidesById = new Map(guides.map(g => [g.id, g]));
  const bookings = processBookings(seed?.bookings, warnings, toursById);

  const manager = seed.manager;
  const managerEmail = String(manager.email).trim();
  const users = [
    { uid: manager.id, email: managerEmail, name: manager.name, claims: { role: 'manager' } },
    ...guides.map(g => ({ uid: g.id, email: g.email, name: g.name, claims: { role: 'guide', guideId: g.id } }))
  ];

  const docs = {};
  docs['config/salary_table'] = { ranges: DEMO_SALARY_RANGES };
  for (const g of guides) {
    docs[`guides/${g.id}`] = { nombre: g.name, email: g.email, estado: 'activo', defaultDisponibilidad: 'LIBRE', seedDemo: true };
  }
  for (const v of vendors) {
    docs[`vendors/${v.id}`] = { nombre: v.name, email: v.email, estado: 'activo' };
  }

  // Rejilla completa de turnos LIBRE para cada guia (calendarios no vacios).
  for (const g of guides) {
    for (let offset = SHIFT_DAY_MIN; offset <= SHIFT_DAY_MAX; offset += 1) {
      const fecha = sumDays(todayStr, offset);
      for (const slot of SLOTS) {
        docs[`guides/${g.id}/shifts/${fecha}_${slot}`] = { fecha, slot, estado: 'LIBRE' };
      }
    }
  }

  const calendarEvents = [];
  const invoiceAgg = new Map();
  let pastGuidedIndex = 0;
  let invoiceRotationIndex = 0;

  bookings.forEach((booking, index) => {
    const tour = toursById.get(booking.tourId);
    const fecha = sumDays(todayStr, booking.dayOffset);
    const startTime = SLOT_TIMES[booking.slot];
    let guide = null;
    if (booking.guideId) {
      guide = guidesById.get(booking.guideId) || null;
      if (!guide) warnings.push(`seed: booking ${booking.id} unknown guide ${booking.guideId}`);
    }

    calendarEvents.push({
      id: `demo-event-${booking.id}`,
      bookingId: booking.id,
      tourId: booking.tourId,
      tourTitle: tour.title,
      date: fecha,
      slot: booking.slot,
      startTime,
      pax: booking.pax,
      guideId: guide ? guide.id : null,
      guideName: guide ? guide.name : null,
      guideEmail: guide ? guide.email : null,
      bookingNumber: String(10000000000000 + index),
      customerName: `Demo Guest ${booking.id}`,
      customerEmail: `guest-${slug(booking.id)}@example.com`
    });

    if (guide) {
      docs[`guides/${guide.id}/shifts/${fecha}_${booking.slot}`] = {
        fecha, slot: booking.slot, estado: 'ASIGNADO', tourName: tour.title, startTime,
        bookingId: booking.id, tourId: booking.tourId, numPax: booking.pax, groupTour: false
      };

      if (booking.dayOffset >= TRADE_OFFER_MIN_DAY_OFFSET) {
        const expiresAt = madridInstant(sumDays(fecha, -2), '00:00');
        docs[`trade_offers/demo-trade-${booking.id}`] = {
          type: 'GIVEAWAY', status: 'OPEN',
          offerGuideId: guide.id, offerGuideName: guide.name, offerGuideEmail: guide.email,
          offerShiftDate: fecha, offerShiftSlot: booking.slot, offerEventId: '', offerTourName: tour.title,
          claimGuideId: null, claimGuideName: null, claimGuideEmail: null,
          claimShiftDate: null, claimShiftSlot: null, claimEventId: null, claimTourName: null,
          expiresAt, createdAt: madridInstant(todayStr, '03:00'), updatedAt: madridInstant(todayStr, '03:00'), completedAt: null
        };
      }

      if (booking.dayOffset < 0) {
        const vendor = vendors.length ? vendors[pastGuidedIndex % vendors.length] : null;
        pastGuidedIndex += 1;
        const importe = 20;
        const salaryRange = findSalaryRange(DEMO_SALARY_RANGES, booking.pax);
        const salario = salaryRange ? salaryRange.pagoNeto : 0;
        docs[`vendor_costs/demo-cost-${booking.id}`] = {
          shiftId: `${fecha}_${booking.slot}`, guideId: guide.id, guideName: guide.name, fecha, slot: booking.slot,
          tourDescription: tour.title, numPax: booking.pax,
          vendors: vendor ? [{ vendorId: vendor.id, vendorName: vendor.name, importe, driveFileId: null }] : [],
          totalVendors: vendor ? importe : 0, salarioCalculado: salario,
          editedByManager: false, editHistory: [],
          createdAt: madridInstant(fecha, startTime), updatedAt: madridInstant(fecha, startTime)
        };
        const month = fecha.slice(0, 7);
        const key = `${guide.id}_${month}`;
        if (!invoiceAgg.has(key)) invoiceAgg.set(key, { guide, month, tours: [] });
        invoiceAgg.get(key).tours.push({
          shiftId: `${fecha}_${booking.slot}`, bookingId: booking.id, tourId: booking.tourId,
          fecha, slot: booking.slot, tourDescription: tour.title, numPax: booking.pax, salario
        });
      }
    }
  });

  for (const { guide, month, tours: invoiceTours } of invoiceAgg.values()) {
    const totalSalary = invoiceTours.reduce((sum, t) => sum + t.salario, 0);
    const status = INVOICE_STATUS_ROTATION[invoiceRotationIndex % INVOICE_STATUS_ROTATION.length];
    invoiceRotationIndex += 1;
    const invoice = {
      invoiceId: `REPORT_${guide.id}_${month}`, guideId: guide.id, guideName: guide.name, guideEmail: guide.email,
      month, tours: invoiceTours, totalSalary, status, editedByManager: false,
      createdAt: madridInstant(`${month}-01`, '00:00')
    };
    if (status === 'WAITING_INVOICE_UPLOAD') {
      // uploadDeadline es 48h despues de que el guia aprobara el reporte
      // (functions/src/guide-invoices.js:753-760): se mantiene esa relacion
      // aunque la fecha de la demo sea proxima a hoy, no al pasado real.
      invoice.uploadDeadline = madridInstant(sumDays(todayStr, 2), '12:00');
      invoice.guideApprovedAt = new Date(invoice.uploadDeadline.getTime() - (48 * 60 * 60 * 1000));
    }
    if (status === 'APPROVED') {
      invoice.officialInvoiceNumber = `DEMO-${guide.id}-${month}`;
      invoice.officialInvoiceUploadedAt = madridInstant(`${month}-01`, '00:00');
      // No hay un PDF real en Drive para la demo: la pagina de facturas ya
      // sabe mostrar este caso (renderPdfButton, public/js/guide-invoices.js) como un
      // aviso, en vez de un enlace "Download PDF" activo que llevaria a un
      // error de Google Drive al no existir ese fichero.
      invoice.pdfDeleted = true;
    }
    if (status === 'REJECTED') invoice.rejectionComments = 'seed: demo invoice rejected for illustration purposes';
    docs[`guide_invoices/REPORT_${guide.id}_${month}`] = invoice;
  }

  return { users, docs, calendarEvents, warnings };
}

// --- applyDemoState(deps, state) --------------------------------------------------

function toAppsScriptEvent(event) {
  const offset = madridOffset(event.date);
  const start = `${event.date}T${event.startTime}:00${offset}`;
  const end = `${event.date}T${addMinutes(event.startTime, 90)}:00${offset}`;
  const description = [
    event.bookingNumber,
    `${event.pax} adults`,
    event.customerName,
    event.customerEmail,
    `Booking: ${event.bookingId}`
  ].join('\n');
  return {
    title: `${event.tourTitle} [${event.pax}]`,
    start,
    end,
    description,
    attendees: event.guideId ? [{ email: event.guideEmail, displayName: event.guideName }] : []
  };
}

async function applyDemoState(deps, state) {
  const db = deps.db;
  const auth = deps.auth;
  const log = deps.logger;
  const now = typeof deps.now === 'function' ? deps.now() : new Date();

  // 1. Pide primero al Apps Script: si falla, no se toca Firestore.
  const calendarEvents = (state.calendarEvents || []).map(toAppsScriptEvent);
  let response;
  try {
    response = await callAppsScript('resetDemoCalendar', { events: JSON.stringify(calendarEvents) });
  } catch (error) {
    log.error('seed: resetDemoCalendar failed, reset aborted', { error: error.message });
    throw error;
  }
  if (response && response.error) {
    const error = new Error(response.message || 'resetDemoCalendar failed');
    log.error('seed: resetDemoCalendar failed, reset aborted', { error: error.message });
    throw error;
  }

  // 2. Enlaza el eventId real del calendario con el turno asignado y con la
  // oferta de intercambio de ese turno (trades.js usa shift.eventId como
  // offerEventId, y lo necesita para mover al guía en el calendario al
  // reclamar la oferta: trades.js:457-465,632).
  const createdIds = Array.isArray(response?.createdIds) ? response.createdIds : [];
  const docs = Object.assign({}, state.docs || {});
  (state.calendarEvents || []).forEach((event, i) => {
    if (!event.guideId || !createdIds[i]) return;
    const key = `guides/${event.guideId}/shifts/${event.date}_${event.slot}`;
    if (docs[key]) docs[key] = Object.assign({}, docs[key], { eventId: createdIds[i] });
    const tradeKey = `trade_offers/demo-trade-${event.bookingId}`;
    if (docs[tradeKey]) docs[tradeKey] = Object.assign({}, docs[tradeKey], { offerEventId: createdIds[i] });
  });

  // 3. Borra las colecciones de la demo (incluidas las que un visitante deja con datos).
  const docEntries = Object.entries(docs);
  const collections = new Set(docEntries.map(([docPath]) => docPath.split('/')[0]));
  for (const extra of EXTRA_DEMO_COLLECTIONS) collections.add(extra);
  collections.add('demo_inbox');
  for (const collectionName of collections) {
    await db.recursiveDelete(db.collection(collectionName));
  }

  // 4. Escribe los documentos nuevos con BulkWriter, sin perder ni descartar errores:
  // con un BulkWriter real, onWriteError que devuelve false hace que la promesa de
  // ese set() se rechace; sin capturarla aqui, ese rechazo queda sin manejar.
  const writer = typeof deps.bulkWriter === 'function' ? deps.bulkWriter() : db.bulkWriter();
  let writeError = null;
  if (typeof writer.onWriteError === 'function') {
    writer.onWriteError((error) => { writeError = error; return false; });
  }
  const pendingWrites = [];
  for (const [docPath, data] of docEntries) {
    const segments = docPath.split('/');
    const id = segments.pop();
    const ref = db.collection(segments.join('/')).doc(id);
    pendingWrites.push(Promise.resolve(writer.set(ref, data)).catch(() => {}));
  }
  await writer.close();
  await Promise.all(pendingWrites);
  if (writeError) throw writeError;

  // 5. Vuelve a crear los usuarios de la demo con sus claims.
  const seedUids = new Set();
  for (const user of state.users || []) {
    const uid = user.uid;
    seedUids.add(uid);
    try {
      await auth.getUser(uid);
      await auth.deleteUser(uid);
    } catch (error) {
      // No existing demo account; nothing to remove.
    }
    await auth.createUser({ uid, email: user.email, displayName: user.name });
    await auth.setCustomUserClaims(uid, user.claims || {});
  }

  // 6. Borra las cuentas de Auth que no sean de la semilla, solo en el proyecto de la demo.
  if (deps.projectId && deps.demoProjectId && deps.projectId === deps.demoProjectId) {
    let pageToken;
    const stray = [];
    do {
      const page = await auth.listUsers(1000, pageToken);
      for (const u of page.users) if (!seedUids.has(u.uid)) stray.push(u.uid);
      pageToken = page.pageToken;
    } while (pageToken);
    for (let i = 0; i < stray.length; i += AUTH_DELETE_CHUNK) {
      const chunk = stray.slice(i, i + AUTH_DELETE_CHUNK);
      const result = await auth.deleteUsers(chunk);
      if (result && result.failureCount > 0) {
        log.error('seed: failed to delete stray Auth accounts', { failureCount: result.failureCount, errors: result.errors });
      }
    }
  } else {
    log.info('seed: not the demo Firebase project, Auth accounts left untouched');
  }

  // 7. Escribe en la bandeja los correos de las reservas futuras.
  const cutoff = sumDays(normalizeToday(now), FUTURE_EMAIL_OFFSET_DAYS);
  for (const event of state.calendarEvents || []) {
    if (event.date < cutoff) continue;
    await writeBookingEmails(db, {
      startTime: `${event.date}T${event.startTime}:00${madridOffset(event.date)}`,
      tourName: event.tourTitle,
      customerEmail: event.customerEmail,
      customerName: event.customerName,
      guideName: event.guideName || 'Demo Guide'
    });
  }
}

// --- resetDemo: tarea programada --------------------------------------------------

function readSeed() {
  const file = path.join(__dirname, '..', 'demo-data', 'seed.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function toMillis(value) {
  if (!value) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

async function resetDemoHandler(deps) {
  const db = deps.db;
  const log = deps.logger;
  const now = typeof deps.now === 'function' ? deps.now() : new Date();
  const nowMs = now.getTime();
  const metaRef = db.collection('demo_meta').doc('reset');
  const readSeedFn = typeof deps.readSeed === 'function' ? deps.readSeed : readSeed;

  let shouldRun = false;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(metaRef);
    const data = snap.exists ? snap.data() : null;
    const startedAtMs = data ? toMillis(data.startedAt) : null;
    const finishedAtMs = data ? toMillis(data.finishedAt) : null;
    const running = Boolean(startedAtMs) && !finishedAtMs && (nowMs - startedAtMs) < RESET_LOCK_WINDOW_MS;
    shouldRun = !running;
    if (shouldRun) {
      tx.set(metaRef, { startedAt: now, finishedAt: null });
    }
  });

  if (!shouldRun) {
    log.info('reset already running');
    return;
  }

  try {
    const seed = readSeedFn();
    const todayStr = normalizeToday(now);
    const state = buildDemoState(seed, todayStr);
    if (state.warnings.includes(MANAGER_INVALID_WARNING)) {
      log.error(MANAGER_INVALID_WARNING);
      return;
    }
    for (const warning of state.warnings) log.warn(warning);
    await applyDemoState(deps, state);
  } finally {
    const finishedAt = typeof deps.now === 'function' ? deps.now() : new Date();
    // Solo cierra el cerrojo que abrio esta misma ejecucion (compara startedAt
    // con el `now` que puso arriba): si otra ejecucion lo hubiera tomado de
    // nuevo entretanto, esta no le pisa su finishedAt.
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const data = snap.exists ? snap.data() : null;
      if (data && toMillis(data.startedAt) === nowMs) {
        tx.set(metaRef, { startedAt: data.startedAt, finishedAt });
      }
    });
  }
}

function buildProductionDeps() {
  return {
    db: getFirestore(),
    auth: getAuth(),
    logger,
    bulkWriter: () => getFirestore().bulkWriter(),
    now: () => new Date(),
    projectId: getApp().options.projectId,
    demoProjectId: demoFirebaseProjectId.value() || null
  };
}

const resetDemo = onSchedule({
  schedule: '0 3 * * *',
  timeZone: 'Europe/Madrid',
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}, async () => {
  await resetDemoHandler(buildProductionDeps());
});

module.exports = { buildDemoState, applyDemoState, resetDemoHandler, resetDemo, normalizeToday, sumDays, validTours, validGuides };
