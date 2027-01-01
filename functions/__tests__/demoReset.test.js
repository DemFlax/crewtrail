const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function createFakeDb({ failWriteFor = null } = {}) {
  const store = new Map();
  const bulkWriterCalls = { count: 0 };
  function docRef(collectionPath, id) {
    const refPath = `${collectionPath}/${id}`;
    return {
      path: refPath,
      get: async () => ({ exists: store.has(refPath), data: () => store.get(refPath) }),
      update: async (data) => { store.set(refPath, { ...(store.get(refPath) || {}), ...data }); }
    };
  }
  const db = {
    collection: (name) => ({
      path: name,
      doc: (id) => docRef(name, id)
    }),
    recursiveDelete: async (ref) => {
      const base = ref.path;
      for (const key of [...store.keys()]) {
        if (key === base || key.startsWith(`${base}/`)) store.delete(key);
      }
    },
    bulkWriter: () => {
      bulkWriterCalls.count += 1;
      let onError = null;
      return {
        onWriteError: (fn) => { onError = fn; },
        // Mimics a real BulkWriter: set() returns a promise for that single
        // write, which rejects when onWriteError returns false (the retry is
        // not accepted) instead of silently resolving to undefined.
        set: (ref, data) => {
          if (failWriteFor && ref.path.includes(failWriteFor)) {
            const error = new Error(`write failed for ${ref.path}`);
            const retry = onError ? onError(error) : false;
            if (retry) { store.set(ref.path, data); return Promise.resolve(); }
            return Promise.reject(error);
          }
          store.set(ref.path, data);
          return Promise.resolve();
        },
        close: async () => {}
      };
    },
    runTransaction: async (callback) => {
      const tx = {
        get: async (ref) => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
        set: (ref, data) => { store.set(ref.path, data); }
      };
      return callback(tx);
    }
  };
  return { db, store, bulkWriterCalls };
}

function createFakeAuth({ failDeleteUids = new Set() } = {}) {
  const users = new Map();
  const deleteUsersCalls = [];
  return {
    users,
    deleteUsersCalls,
    getUser: async (uid) => { if (!users.has(uid)) throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' }); return users.get(uid); },
    createUser: async ({ uid, email, displayName }) => { const u = { uid, email, displayName }; users.set(uid, u); return u; },
    deleteUser: async (uid) => { users.delete(uid); },
    setCustomUserClaims: async (uid, claims) => { const u = users.get(uid); if (u) u.customClaims = claims; },
    listUsers: async (max = 1000, pageToken) => {
      const all = [...users.values()];
      const start = pageToken ? Number(pageToken) : 0;
      const page = all.slice(start, start + max);
      return { users: page, pageToken: start + max < all.length ? String(start + max) : undefined };
    },
    deleteUsers: async (uids = []) => {
      deleteUsersCalls.push(uids.length);
      let success = 0;
      const errors = [];
      for (const uid of uids) {
        if (failDeleteUids.has(uid)) { errors.push({ uid, error: 'simulated failure' }); continue; }
        if (users.delete(uid)) success += 1;
      }
      return { successCount: success, failureCount: errors.length, errors };
    }
  };
}

function loadDemoReset({ callAppsScript = async () => ({ success: true }), scheduleCalls = [] } = {}) {
  const filename = path.resolve(__dirname, '../src/demo-reset.js');
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const baseRequire = Module.createRequire(filename);
  const mails = [];
  testModule.require = (request) => {
    if (request === 'firebase-functions/v2/scheduler') return {
      onSchedule: (options, handler) => { scheduleCalls.push({ options, handler }); return handler; }
    };
    if (request === 'firebase-admin/firestore') return { getFirestore: () => { throw new Error('not used in tests'); } };
    if (request === 'firebase-admin/auth') return { getAuth: () => { throw new Error('not used in tests'); } };
    if (request === 'firebase-admin/app') return { getApp: () => { throw new Error('not used in tests'); } };
    if (request === 'firebase-functions') return { logger: { info: () => {}, warn: () => {} } };
    if (request === './bookeo-rate-limiting') return { SLOT_TIMES: { 'MAÑANA': '12:00', T1: '17:15', T2: '18:15', T3: '19:15' } };
    if (request === './shared') return { callAppsScript: async (...args) => callAppsScript(...args) };
    if (request === './demo-mail') return { writeBookingEmails: async (_db, booking) => { mails.push(booking); } };
    return baseRequire(request);
  };
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return { ...testModule.exports, mails };
}

describe('buildDemoState', () => {
  const seed = {
    manager: { id: 'demo-manager', name: 'Test Manager', email: 'manager@example.com' },
    guides: [
      { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
      { name: 'Guide Without Id', email: 'no-id@example.com' },
      { id: 'g-bad-email', name: 'Guide Bad Email', email: 'bad@localhost' },
      { id: 'demo-guide-1', name: 'Guide Dup', email: 'dup@example.com' }
    ],
    tours: [
      { id: 't1', title: 'Tapas Walk' },
      { id: 't1', title: 'Duplicate Tour' }
    ],
    vendors: [
      { id: 'v1', name: 'Vendor One', email: 'vendor-1@example.com' }
    ],
    bookings: [
      { id: 'b1', tourId: 't1', dayOffset: 0, slot: 'T1', pax: 2, guideId: 'demo-guide-1' },
      { id: 'b2', tourId: 't1', dayOffset: 5, slot: 'MAÑANA', pax: 3 },
      { tourId: 't1', dayOffset: 2, slot: 'T1', pax: 1 },
      { id: 'b3', tourId: 't1', slot: 'T1', pax: 1 },
      { id: 'b4', tourId: 't1', dayOffset: 90, slot: 'T1', pax: 1 },
      { id: 'b5', dayOffset: 3, slot: 'T1', pax: 1 },
      { id: 'b6', tourId: 'unknown-tour', dayOffset: 3, slot: 'T1', pax: 1 },
      { id: 'b1', tourId: 't1', dayOffset: 9, slot: 'T2', pax: 9 }
    ]
  };

  it('returns { users, docs, calendarEvents, warnings } and is deterministic regardless of the clock', () => {
    const { buildDemoState } = loadDemoReset();
    const state1 = buildDemoState(seed, '2031-03-28');
    const state2 = buildDemoState(JSON.parse(JSON.stringify(seed)), '2031-03-28');
    expect(state1).toEqual(state2);
    expect(Array.isArray(state1.users)).toBe(true);
    expect(Array.isArray(state1.calendarEvents)).toBe(true);
    expect(typeof state1.docs).toBe('object');
  });

  it('keeps the manager and valid guides with their claims, discarding invalid rows', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState(seed, '2031-03-28');
    expect(state.users).toEqual([
      { uid: 'demo-manager', email: 'manager@example.com', name: 'Test Manager', claims: { role: 'manager' } },
      { uid: 'demo-guide-1', email: 'guide-1@example.com', name: 'Guide One', claims: { role: 'guide', guideId: 'demo-guide-1' } }
    ]);
  });

  it('reports the exact seed: warnings in the precedence of the table, and discards those rows', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState(seed, '2031-03-28');
    expect(state.warnings).toEqual([
      'seed: guides[1] without id discarded',
      'seed: guides g-bad-email email must be @example.com',
      'seed: duplicate guides id demo-guide-1, kept the first',
      'seed: duplicate tours id t1, kept the first',
      'seed: bookings[2] without id discarded',
      'seed: booking b3 without dayOffset discarded',
      'seed: booking b4 dayOffset out of range',
      'seed: booking b5 without tourId discarded',
      'seed: booking b6 unknown tour unknown-tour',
      'seed: duplicate bookings id b1, kept the first'
    ]);
    const serialized = JSON.stringify(state);
    expect(serialized).not.toContain('Guide Without Id');
    expect(serialized).not.toContain('Guide Bad Email');
    expect(serialized).not.toContain('Duplicate Tour');
  });

  it('computes dates as today + dayOffset in Europe/Madrid', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState(seed, '2031-03-28');
    const event = state.calendarEvents.find(e => e.bookingId === 'b2');
    expect(event.date).toBe('2031-04-02');
    const otherDay = buildDemoState(seed, '2031-10-20').calendarEvents.find(e => e.bookingId === 'b2');
    expect(otherDay.date).toBe('2031-10-25');
  });

  it('writes a full LIBRE shift grid for every guide and ASIGNADO (not OCUPADO) for a booked shift', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState(seed, '2031-03-28');
    const assigned = state.docs['guides/demo-guide-1/shifts/2031-03-28_T1'];
    expect(assigned.estado).toBe('ASIGNADO');
    expect(assigned.bookingId).toBe('b1');
    const free = state.docs['guides/demo-guide-1/shifts/2031-04-10_T2'];
    expect(free).toEqual({ fecha: '2031-04-10', slot: 'T2', estado: 'LIBRE' });
    expect(state.docs['guides/demo-guide-1/shifts/2031-02-26_MAÑANA'].estado).toBe('LIBRE');
  });

  it('discards a booking with an unknown slot, out-of-range pax, or a tour without a title, and keeps a booking with an unknown guide (with a warning)', () => {
    const { buildDemoState } = loadDemoReset();
    const badSeed = {
      manager: seed.manager,
      guides: [{ id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' }],
      tours: [{ id: 't1', title: 'Tapas Walk' }, { id: 't2' }],
      bookings: [
        { id: 'slot-bad', tourId: 't1', dayOffset: 0, slot: 'T9', pax: 2 },
        { id: 'pax-bad', tourId: 't1', dayOffset: 0, slot: 'T1', pax: 0 },
        { id: 'pax-bad2', tourId: 't1', dayOffset: 0, slot: 'T1', pax: 100 },
        { id: 'ok-unknown-guide', tourId: 't1', dayOffset: 0, slot: 'T2', pax: 2, guideId: 'ghost' }
      ]
    };
    const state = buildDemoState(badSeed, '2031-03-28');
    expect(state.warnings).toEqual(expect.arrayContaining([
      'seed: tour t2 without title discarded',
      'seed: booking slot-bad unknown slot T9',
      'seed: booking pax-bad pax out of range',
      'seed: booking pax-bad2 pax out of range',
      'seed: booking ok-unknown-guide unknown guide ghost'
    ]));
    const kept = state.calendarEvents.map(e => e.bookingId);
    expect(kept).toEqual(['ok-unknown-guide']);
  });

  it('aborts with a single warning and no users, docs or calendarEvents when the manager is invalid', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState({ manager: { id: 'wrong', email: 'wrong@example.com' }, guides: [], tours: [], bookings: [] }, '2031-03-28');
    expect(state).toEqual({ users: [], docs: {}, calendarEvents: [], warnings: ['seed: manager invalid, reset aborted'] });
    const state2 = buildDemoState({ manager: { id: 'demo-manager', email: 'manager@example.org' }, guides: [], tours: [], bookings: [] }, '2031-03-28');
    expect(state2.warnings).toEqual(['seed: manager invalid, reset aborted']);
  });

  it('discards a row whose id does not match ^[A-Za-z0-9_-]{1,100}$ (spaces, a slash, or over 100 chars), with a "without id discarded" warning', () => {
    const { buildDemoState } = loadDemoReset();
    const badIdSeed = {
      manager: seed.manager,
      guides: [
        { id: ' g1 ', name: 'Spaced Id Guide', email: 'spaced@example.com' },
        { id: 'a/b', name: 'Slash Id Guide', email: 'slash@example.com' },
        { id: 'x'.repeat(101), name: 'Too Long Id Guide', email: 'long@example.com' },
        { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' }
      ],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      bookings: []
    };
    const state = buildDemoState(badIdSeed, '2031-03-28');
    expect(state.warnings).toEqual([
      'seed: guides[0] without id discarded',
      'seed: guides[1] without id discarded',
      'seed: guides[2] without id discarded'
    ]);
    const serialized = JSON.stringify(state);
    expect(serialized).not.toContain('Spaced Id Guide');
    expect(serialized).not.toContain('Slash Id Guide');
    expect(serialized).not.toContain('Too Long Id Guide');
  });

  it('creates guide_invoices for past guided bookings: the first guide gets a status the guide invoices page actually renders, and salario/totalSalary/salarioCalculado match config/salary_table for those pax', () => {
    const { buildDemoState } = loadDemoReset();
    // The guide invoices page never queries MANAGER_REVIEW (public/js/guide-invoices.js:381,393,405):
    // only these five are rendered somewhere on that page.
    const GUIDE_VISIBLE_INVOICE_STATUSES = ['PENDING_GUIDE_APPROVAL', 'WAITING_INVOICE_UPLOAD', 'UPLOAD_OVERDUE', 'APPROVED', 'REJECTED'];
    const pastSeed = {
      manager: seed.manager,
      guides: [
        { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
        { id: 'demo-guide-2', name: 'Guide Two', email: 'guide-2@example.com' }
      ],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      vendors: [{ id: 'v1', name: 'Vendor One', email: 'vendor-1@example.com' }],
      bookings: [
        { id: 'past-1', tourId: 't1', dayOffset: -5, slot: 'T1', pax: 4, guideId: 'demo-guide-1' },
        { id: 'past-2', tourId: 't1', dayOffset: -6, slot: 'T2', pax: 4, guideId: 'demo-guide-2' }
      ]
    };
    const state = buildDemoState(pastSeed, '2031-03-28');
    const invoice = state.docs['guide_invoices/REPORT_demo-guide-1_2031-03'];
    expect(invoice).toBeTruthy();
    expect(GUIDE_VISIBLE_INVOICE_STATUSES).toContain(invoice.status);
    expect(invoice.totalSalary).toBe(55); // config/salary_table: 4 pax -> pagoNeto 55
    expect(invoice.tours).toEqual([expect.objectContaining({
      bookingId: 'past-1', tourDescription: 'Tapas Walk', salario: 55
    })]);
    expect(invoice.createdAt).toBeInstanceOf(Date);
    expect(state.docs['vendor_costs/demo-cost-past-1'].salarioCalculado).toBe(55);
  });

  it('writes uploadDeadline and a guideApprovedAt 48h earlier for a WAITING_INVOICE_UPLOAD invoice', () => {
    const { buildDemoState } = loadDemoReset();
    const pastSeed = {
      manager: seed.manager,
      guides: [
        { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
        { id: 'demo-guide-2', name: 'Guide Two', email: 'guide-2@example.com' }
      ],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      bookings: [
        { id: 'past-1', tourId: 't1', dayOffset: -5, slot: 'T1', pax: 2, guideId: 'demo-guide-1' },
        { id: 'past-2', tourId: 't1', dayOffset: -6, slot: 'T2', pax: 2, guideId: 'demo-guide-2' }
      ]
    };
    const state = buildDemoState(pastSeed, '2031-03-28');
    const first = state.docs['guide_invoices/REPORT_demo-guide-1_2031-03'];
    const second = state.docs['guide_invoices/REPORT_demo-guide-2_2031-03'];
    // INVOICE_STATUS_ROTATION: index 0 -> PENDING_GUIDE_APPROVAL, index 1 -> WAITING_INVOICE_UPLOAD.
    expect(first.status).toBe('PENDING_GUIDE_APPROVAL');
    expect(second.status).toBe('WAITING_INVOICE_UPLOAD');
    expect(second.uploadDeadline).toBeInstanceOf(Date);
    expect(second.guideApprovedAt).toBeInstanceOf(Date);
    expect(second.guideApprovedAt.getTime()).toBe(second.uploadDeadline.getTime() - 48 * 60 * 60 * 1000);
  });

  it('writes officialInvoiceNumber/officialInvoiceUploadedAt and pdfDeleted (no real Drive file) for an APPROVED invoice, and rejectionComments for a REJECTED one', () => {
    const { buildDemoState } = loadDemoReset();
    const pastSeed = {
      manager: seed.manager,
      guides: [
        { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
        { id: 'demo-guide-2', name: 'Guide Two', email: 'guide-2@example.com' },
        { id: 'demo-guide-3', name: 'Guide Three', email: 'guide-3@example.com' },
        { id: 'demo-guide-4', name: 'Guide Four', email: 'guide-4@example.com' }
      ],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      bookings: [
        { id: 'past-1', tourId: 't1', dayOffset: -5, slot: 'T1', pax: 2, guideId: 'demo-guide-1' },
        { id: 'past-2', tourId: 't1', dayOffset: -6, slot: 'T2', pax: 2, guideId: 'demo-guide-2' },
        { id: 'past-3', tourId: 't1', dayOffset: -7, slot: 'T3', pax: 2, guideId: 'demo-guide-3' },
        { id: 'past-4', tourId: 't1', dayOffset: -8, slot: 'MAÑANA', pax: 2, guideId: 'demo-guide-4' }
      ]
    };
    const state = buildDemoState(pastSeed, '2031-03-28');
    // index 2 of INVOICE_STATUS_ROTATION -> APPROVED.
    const approved = state.docs['guide_invoices/REPORT_demo-guide-3_2031-03'];
    expect(approved.status).toBe('APPROVED');
    expect(approved.officialInvoiceNumber).toBeTruthy();
    expect(approved.officialInvoiceUploadedAt).toBeInstanceOf(Date);
    // No hay un PDF real en Drive para la demo: pdfDeleted (no invoiceFileUrl)
    // hace que renderPdfButton (public/js/guide-invoices.js) muestre el aviso en vez de
    // un enlace "Download PDF" activo que llevaria a un fichero inexistente.
    expect(approved.pdfDeleted).toBe(true);
    expect(approved.invoiceFileUrl).toBeUndefined();

    // index 3 of INVOICE_STATUS_ROTATION -> REJECTED.
    const rejected = state.docs['guide_invoices/REPORT_demo-guide-4_2031-03'];
    expect(rejected.status).toBe('REJECTED');
    expect(typeof rejected.rejectionComments).toBe('string');
    expect(rejected.rejectionComments.length).toBeGreaterThan(0);
  });

  it('publishes an OPEN trade_offer for a booking at or after the 3-day limit, none for one closer, with expiresAt 2 days before the shift at Madrid midnight', () => {
    const { buildDemoState } = loadDemoReset();
    const tradeSeed = {
      manager: seed.manager,
      guides: [{ id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' }],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      bookings: [
        { id: 'too-soon', tourId: 't1', dayOffset: 2, slot: 'T1', pax: 2, guideId: 'demo-guide-1' },
        { id: 'boundary', tourId: 't1', dayOffset: 3, slot: 'T1', pax: 2, guideId: 'demo-guide-1' },
        { id: 'later', tourId: 't1', dayOffset: 10, slot: 'T2', pax: 3, guideId: 'demo-guide-1' }
      ]
    };
    const state = buildDemoState(tradeSeed, '2031-03-28');
    expect(state.docs['trade_offers/demo-trade-too-soon']).toBeUndefined();

    const boundaryOffer = state.docs['trade_offers/demo-trade-boundary'];
    expect(boundaryOffer).toMatchObject({ status: 'OPEN', offerShiftDate: '2031-03-31' });
    // Turno el 2031-03-31 -> expira 2 dias antes, 2031-03-29 a las 00:00 en Madrid (UTC+1 fuera de horario de verano).
    expect(boundaryOffer.expiresAt.toISOString()).toBe('2031-03-28T23:00:00.000Z');

    const offer = state.docs['trade_offers/demo-trade-later'];
    expect(offer).toMatchObject({
      status: 'OPEN', offerGuideId: 'demo-guide-1', offerShiftSlot: 'T2', offerTourName: 'Tapas Walk', offerShiftDate: '2031-04-07'
    });
    expect(offer.expiresAt.toISOString()).toBe('2031-04-04T22:00:00.000Z');
  });

  it('writes config/salary_table with the demo salary ranges used to compute salaries', () => {
    const { buildDemoState } = loadDemoReset();
    const state = buildDemoState(seed, '2031-03-28');
    expect(state.docs['config/salary_table'].ranges).toEqual(expect.arrayContaining([
      expect.objectContaining({ minPax: 1, maxPax: 2, pagoNeto: 40 })
    ]));
  });
});

describe('applyDemoState', () => {
  it('wipes the demo collections and demo_inbox, writes with BulkWriter, recreates users and claims, and calls the Apps Script proxy', async () => {
    const { db, store, bulkWriterCalls } = createFakeDb();
    const auth = createFakeAuth();
    await auth.createUser({ uid: 'demo-guide-1', email: 'old@example.com' });
    store.set('guides/old-doc', { stale: true });
    store.set('demo_inbox/old-mail', { stale: true });

    const appsScriptCalls = [];
    const { applyDemoState } = loadDemoReset({ callAppsScript: async (...args) => { appsScriptCalls.push(args); return { success: true }; } });

    const state = {
      users: [{ uid: 'demo-guide-1', email: 'new@example.com', name: 'New Guide', claims: { role: 'guide', guideId: 'demo-guide-1' } }],
      docs: { 'guides/demo-guide-1': { nombre: 'New Guide' } },
      calendarEvents: [{
        id: 'demo-event-b1', bookingId: 'b1', tourId: 't1', tourTitle: 'Tapas Walk',
        date: '2031-03-30', slot: 'T1', startTime: '17:15', pax: 2,
        guideId: 'demo-guide-1', guideName: 'New Guide',
        customerName: 'Demo Guest b1', customerEmail: 'guest-b1@example.com'
      }],
      warnings: []
    };

    const deps = { db, auth, logger: { info: () => {}, warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await applyDemoState(deps, state);

    expect(store.has('guides/old-doc')).toBe(false);
    expect(store.has('demo_inbox/old-mail')).toBe(false);
    expect(store.get('guides/demo-guide-1')).toEqual({ nombre: 'New Guide' });
    expect(bulkWriterCalls.count).toBeGreaterThan(0);
    expect(auth.users.get('demo-guide-1')).toMatchObject({ email: 'new@example.com', customClaims: { role: 'guide', guideId: 'demo-guide-1' } });
    expect(appsScriptCalls).toHaveLength(1);
    expect(appsScriptCalls[0][0]).toBe('resetDemoCalendar');
    expect(appsScriptCalls[0][1].events).toContain('Tapas Walk');
  });

  it('only writes the two mailbox messages for bookings from the day after tomorrow onward', async () => {
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const { applyDemoState, mails } = loadDemoReset();
    const base = {
      id: 'x', bookingId: 'x', tourId: 't1', tourTitle: 'Tapas Walk', slot: 'T1', startTime: '17:15', pax: 2,
      guideId: null, guideName: null, customerName: 'Demo Guest x', customerEmail: 'guest-x@example.com'
    };
    const state = {
      users: [],
      docs: {},
      calendarEvents: [
        { ...base, id: 'demo-event-today', bookingId: 'today', date: '2031-03-28' },
        { ...base, id: 'demo-event-tomorrow', bookingId: 'tomorrow', date: '2031-03-29' },
        { ...base, id: 'demo-event-future', bookingId: 'future', date: '2031-03-30' }
      ],
      warnings: []
    };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await applyDemoState(deps, state);
    expect(mails.map(m => m.customerEmail)).toEqual(['guest-x@example.com']);
  });

  it('leaves Firestore untouched when the Apps Script call fails', async () => {
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    store.set('guides/old-doc', { stale: true });
    const errorLogs = [];
    const { applyDemoState } = loadDemoReset({ callAppsScript: async () => { throw new Error('Apps Script down'); } });
    const state = { users: [], docs: { 'guides/new-doc': { nombre: 'New' } }, calendarEvents: [], warnings: [] };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {}, error: (msg) => errorLogs.push(msg) }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await expect(applyDemoState(deps, state)).rejects.toThrow('Apps Script down');
    expect(store.has('guides/old-doc')).toBe(true);
    expect(store.has('guides/new-doc')).toBe(false);
    expect(errorLogs.some((m) => String(m).includes('resetDemoCalendar failed'))).toBe(true);
  });

  it('leaves Firestore untouched when the Apps Script responds with an error', async () => {
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    store.set('guides/old-doc', { stale: true });
    const { applyDemoState } = loadDemoReset({ callAppsScript: async () => ({ error: true, message: 'INVALID_REQUEST' }) });
    const state = { users: [], docs: { 'guides/new-doc': { nombre: 'New' } }, calendarEvents: [], warnings: [] };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {}, error: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await expect(applyDemoState(deps, state)).rejects.toThrow('INVALID_REQUEST');
    expect(store.has('guides/old-doc')).toBe(true);
    expect(store.has('guides/new-doc')).toBe(false);
  });

  it('does not swallow a BulkWriter write error', async () => {
    const { db } = createFakeDb({ failWriteFor: 'guides/broken' });
    const auth = createFakeAuth();
    const { applyDemoState } = loadDemoReset();
    const state = { users: [], docs: { 'guides/broken': { nombre: 'Broken' } }, calendarEvents: [], warnings: [] };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {}, error: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await expect(applyDemoState(deps, state)).rejects.toThrow('write failed for guides/broken');
  });

  it('links the real calendar eventId returned by resetDemoCalendar into the assigned shift and its trade_offer', async () => {
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    const { applyDemoState } = loadDemoReset({ callAppsScript: async () => ({ success: true, createdIds: ['evt-123'] }) });
    const state = {
      users: [],
      docs: {
        'guides/demo-guide-1/shifts/2031-03-30_T1': { fecha: '2031-03-30', slot: 'T1', estado: 'ASIGNADO' },
        'trade_offers/demo-trade-b1': { status: 'OPEN', offerGuideId: 'demo-guide-1', offerEventId: '' }
      },
      calendarEvents: [{
        id: 'demo-event-b1', bookingId: 'b1', tourId: 't1', tourTitle: 'Tapas Walk',
        date: '2031-03-30', slot: 'T1', startTime: '17:15', pax: 2,
        guideId: 'demo-guide-1', guideName: 'Guide One',
        customerName: 'Demo Guest b1', customerEmail: 'guest-b1@example.com'
      }],
      warnings: []
    };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await applyDemoState(deps, state);
    expect(store.get('guides/demo-guide-1/shifts/2031-03-30_T1').eventId).toBe('evt-123');
    expect(store.get('trade_offers/demo-trade-b1').offerEventId).toBe('evt-123');
  });

  it('empties the extra demo collections (e.g. trade_offers) even when state.docs has no document there', async () => {
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    store.set('trade_offers/stray-offer', { stale: true });
    store.set('second_turn_alerts/stray', { stale: true });
    const { applyDemoState } = loadDemoReset();
    const state = { users: [], docs: { 'guides/g1': { nombre: 'G' } }, calendarEvents: [], warnings: [] };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await applyDemoState(deps, state);
    expect(store.has('trade_offers/stray-offer')).toBe(false);
    expect(store.has('second_turn_alerts/stray')).toBe(false);
  });

  it('only deletes stray (non-seed) Auth accounts when projectId matches demoProjectId, and says so in the log otherwise', async () => {
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    await auth.createUser({ uid: 'stray-1', email: 'stray@example.com' });
    const { applyDemoState } = loadDemoReset();
    const state = { users: [{ uid: 'demo-manager', email: 'm@example.com', name: 'M', claims: { role: 'manager' } }], docs: {}, calendarEvents: [], warnings: [] };
    const logs = [];
    const baseDeps = { db, auth, logger: { info: (m) => logs.push(m), warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };

    await applyDemoState({ ...baseDeps, projectId: 'demo-project', demoProjectId: 'other-project' }, state);
    expect(auth.users.has('stray-1')).toBe(true);
    expect(logs).toContain('seed: not the demo Firebase project, Auth accounts left untouched');

    await applyDemoState({ ...baseDeps, projectId: 'demo-project', demoProjectId: 'demo-project' }, state);
    expect(auth.users.has('stray-1')).toBe(false);
    expect(auth.users.has('demo-manager')).toBe(true);
  });

  it('deletes more than 1000 stray Auth accounts in batches of 1000, and logs a failureCount with log.error', async () => {
    const { db } = createFakeDb();
    const auth = createFakeAuth({ failDeleteUids: new Set(['stray-500']) });
    for (let i = 0; i < 1200; i += 1) {
      await auth.createUser({ uid: `stray-${i}`, email: `stray-${i}@example.com` });
    }
    const { applyDemoState } = loadDemoReset();
    const state = { users: [{ uid: 'demo-manager', email: 'm@example.com', name: 'M', claims: { role: 'manager' } }], docs: {}, calendarEvents: [], warnings: [] };
    const errorLogs = [];
    const deps = {
      db, auth, logger: { info: () => {}, warn: () => {}, error: (msg, meta) => errorLogs.push({ msg, meta }) },
      bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z'),
      projectId: 'demo-project', demoProjectId: 'demo-project'
    };
    await applyDemoState(deps, state);
    expect(auth.deleteUsersCalls).toEqual([1000, 200]);
    expect(auth.users.has('stray-0')).toBe(false);
    expect(auth.users.has('stray-500')).toBe(true); // the simulated failure keeps the account
    expect(errorLogs).toEqual(expect.arrayContaining([
      expect.objectContaining({ msg: 'seed: failed to delete stray Auth accounts', meta: expect.objectContaining({ failureCount: 1 }) })
    ]));
  });

  it('sends resetDemoCalendar events with a [pax] title, a parseable description and the guide as attendee', async () => {
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const appsScriptCalls = [];
    const { applyDemoState } = loadDemoReset({ callAppsScript: async (...args) => { appsScriptCalls.push(args); return { success: true }; } });
    const state = {
      users: [],
      docs: {},
      calendarEvents: [{
        id: 'demo-event-b1', bookingId: 'b1', tourId: 't1', tourTitle: 'Tapas Walk',
        date: '2031-03-30', slot: 'T1', startTime: '17:15', pax: 4,
        guideId: 'demo-guide-1', guideName: 'Guide One', guideEmail: 'guide-1@example.com',
        bookingNumber: '10000000000000',
        customerName: 'Demo Guest b1', customerEmail: 'guest-b1@example.com'
      }],
      warnings: []
    };
    const deps = { db, auth, logger: { info: () => {}, warn: () => {} }, bulkWriter: () => db.bulkWriter(), now: () => new Date('2031-03-28T10:00:00Z') };
    await applyDemoState(deps, state);
    const [sentEvent] = JSON.parse(appsScriptCalls[0][1].events);
    expect(sentEvent.title).toBe('Tapas Walk [4]');
    expect(sentEvent.description.split('\n')).toEqual([
      '10000000000000', '4 adults', 'Demo Guest b1', 'guest-b1@example.com', 'Booking: b1'
    ]);
    expect(sentEvent.attendees).toEqual([{ email: 'guide-1@example.com', displayName: 'Guide One' }]);
  });
});

describe('resetDemo', () => {
  it('locks demo_meta/reset in a transaction and logs "reset already running" for a concurrent run, writing nothing else', async () => {
    const scheduleCalls = [];
    const appsScriptCalls = [];
    const { resetDemoHandler } = loadDemoReset({ scheduleCalls, callAppsScript: async (...args) => { appsScriptCalls.push(args); return { success: true }; } });
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    const logs = [];
    const logger = { info: (msg) => logs.push(msg), warn: () => {} };
    const now = () => new Date('2031-03-28T03:00:00Z');
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now };

    await db.runTransaction(async (tx) => {
      tx.set(db.collection('demo_meta').doc('reset'), { startedAt: now(), finishedAt: null });
    });

    await resetDemoHandler(deps);
    expect(logs).toContain('reset already running');
    expect([...store.keys()].filter((k) => !k.startsWith('demo_meta/'))).toHaveLength(0);
    expect(auth.users.size).toBe(0);
    expect(appsScriptCalls).toHaveLength(0);
  });

  it('lets a new run through once a lock older than 15 minutes is unfinished', async () => {
    const { resetDemoHandler } = loadDemoReset();
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const logs = [];
    const logger = { info: (msg) => logs.push(msg), warn: () => {}, error: () => {} };
    const started = new Date('2031-03-28T02:00:00Z');
    const now = () => new Date('2031-03-28T02:16:00Z');
    await db.runTransaction(async (tx) => {
      tx.set(db.collection('demo_meta').doc('reset'), { startedAt: started, finishedAt: null });
    });
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now };
    await resetDemoHandler(deps);
    expect(logs).not.toContain('reset already running');
    const meta = await db.collection('demo_meta').doc('reset').get();
    expect(meta.data().startedAt).toEqual(now());
  });

  it('releases the lock (sets finishedAt) even when applyDemoState fails, letting the next run through', async () => {
    const { resetDemoHandler } = loadDemoReset({ callAppsScript: async () => { throw new Error('Apps Script down'); } });
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const logs = [];
    const logger = { info: (msg) => logs.push(msg), warn: () => {}, error: () => {} };
    const now = () => new Date('2031-03-28T03:00:00Z');
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now };
    await expect(resetDemoHandler(deps)).rejects.toThrow('Apps Script down');
    const meta = await db.collection('demo_meta').doc('reset').get();
    expect(meta.data().finishedAt).toEqual(now());
    logs.length = 0;
    await expect(resetDemoHandler(deps)).rejects.toThrow('Apps Script down');
    expect(logs).not.toContain('reset already running');
  });

  it('does not set finishedAt in finally when a newer run has already taken the lock', async () => {
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const competingStartedAt = new Date('2031-03-28T03:05:00Z');
    const { resetDemoHandler } = loadDemoReset({
      // Simulates a second resetDemo execution grabbing the lock (and finishing)
      // while this run is still awaiting the Apps Script call.
      callAppsScript: async () => {
        await db.runTransaction(async (tx) => {
          tx.set(db.collection('demo_meta').doc('reset'), { startedAt: competingStartedAt, finishedAt: null });
        });
        return { success: true };
      }
    });
    const logger = { info: () => {}, warn: () => {}, error: () => {} };
    const now = () => new Date('2031-03-28T03:00:00Z');
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now };
    await resetDemoHandler(deps);
    const meta = await db.collection('demo_meta').doc('reset').get();
    expect(meta.data().startedAt).toEqual(competingStartedAt);
    expect(meta.data().finishedAt).toBeNull();
  });

  it('aborts without touching Firestore and logs "seed: manager invalid, reset aborted" for an invalid manager', async () => {
    // deps.readSeed overrides the seed instead of rewriting the real
    // functions/demo-data/seed.json file: Vitest runs test files in
    // parallel, so other tests reading that file at the same time must
    // never see a bad seed, and a cut process must never leave it damaged.
    const { resetDemoHandler } = loadDemoReset();
    const { db, store } = createFakeDb();
    const auth = createFakeAuth();
    const logs = [];
    const logger = { info: () => {}, warn: () => {}, error: (msg) => logs.push(msg) };
    const now = () => new Date('2031-03-28T03:00:00Z');
    const badSeed = { manager: { id: 'not-demo-manager', email: 'x@example.com' }, guides: [], tours: [], bookings: [] };
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now, readSeed: () => badSeed };
    await resetDemoHandler(deps);
    expect(logs).toContain('seed: manager invalid, reset aborted');
    expect([...store.keys()].filter((k) => !k.startsWith('demo_meta/'))).toHaveLength(0);
    const meta = await db.collection('demo_meta').doc('reset').get();
    expect(meta.data().finishedAt).toEqual(now());
  });

  it('forwards every buildDemoState warning to the Functions logger', async () => {
    const { resetDemoHandler } = loadDemoReset();
    const { db } = createFakeDb();
    const auth = createFakeAuth();
    const warnings = [];
    const logger = { info: () => {}, warn: (msg) => warnings.push(msg), error: () => {} };
    const now = () => new Date('2031-03-28T03:00:00Z');
    const seedWithDup = {
      manager: { id: 'demo-manager', name: 'Test Manager', email: 'manager@example.com' },
      guides: [
        { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
        { id: 'demo-guide-1', name: 'Guide One Dup', email: 'guide-1-dup@example.com' }
      ],
      tours: [{ id: 't1', title: 'Tapas Walk' }],
      bookings: []
    };
    const deps = { db, auth, logger, bulkWriter: () => db.bulkWriter(), now, readSeed: () => seedWithDup };
    await resetDemoHandler(deps);
    expect(warnings).toEqual(expect.arrayContaining([
      'seed: duplicate guides id demo-guide-1, kept the first'
    ]));
  });

  it('exports resetDemo as a "0 3 * * *" Europe/Madrid schedule', () => {
    const scheduleCalls = [];
    loadDemoReset({ scheduleCalls });
    expect(scheduleCalls).toHaveLength(1);
    expect(scheduleCalls[0].options).toMatchObject({ schedule: '0 3 * * *', timeZone: 'Europe/Madrid' });
  });
});
