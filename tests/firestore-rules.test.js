/**
 * @jest-environment node
 *
 * Firestore security rules tests.
 *
 * Requires firestore emulator running on localhost:8082.
 * Run via:
 *   firebase emulators:exec --only firestore "npx jest tests/firestore-rules.test.js --testEnvironment=node"
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  Timestamp
} = require('firebase/firestore');

const PROJECT_ID = 'demo-firestore-rules';
const RULES_PATH = path.join(__dirname, '..', 'firestore.rules');

let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
      host: 'localhost',
      port: 8082
    }
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

// ========== HELPERS ==========
const managerCtx = () =>
  testEnv.authenticatedContext('manager-uid', { role: 'manager' });

const guideCtx = (guideId) =>
  testEnv.authenticatedContext(`${guideId}-uid`, {
    role: 'guide',
    guideId
  });

const unauthCtx = () => testEnv.unauthenticatedContext();

async function seed(pathStr, data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), pathStr), data);
  });
}

// ========== SHIFTS SUBCOLLECTION ==========
describe('pax de grupos con varios guías', () => {
  async function cost(pax) {
    return setDoc(doc(guideCtx('guide1').firestore(), 'vendor_costs/group-cost'), {
      shiftId: '2026-11-12_T1', guideId: 'guide1', guideName: 'Guía de prueba',
      fecha: '2026-11-12', slot: 'T1', tourDescription: 'Grupo grande', numPax: pax,
      vendors: [{ vendorId: 'v1', importe: 10 }], totalVendors: 10,
      salarioCalculado: 0, editedByManager: false, editHistory: []
    });
  }
  beforeEach(async () => {
    await seed('guides/guide1/shifts/2026-11-12_T1', {
      estado: 'ASIGNADO', fecha: '2026-11-12', slot: 'T1', eventId: 'big-tour',
      groupTour: true, groupPax: 18, groupTotalPax: 53
    });
  });
  it('acepta solo los 18 pax del subgrupo', async () => { await assertSucceeds(cost(18)); });
  it('impide guardar los 53 pax del evento como pax de un guía', async () => { await assertFails(cost(53)); });
  it('impide manipular el reparto desde el turno del guía', async () => {
    await assertFails(updateDoc(doc(guideCtx('guide1').firestore(), 'guides/guide1/shifts/2026-11-12_T1'), { groupPax: 53 }));
  });
  it('la coordinación y los reintentos son privados del backend', async () => {
    await assertFails(getDoc(doc(guideCtx('guide1').firestore(), 'tour_guide_groups/group')));
    await assertFails(setDoc(doc(managerCtx().firestore(), 'tour_guide_groups/group'), { eventId: 'big-tour' }));
  });
});

describe('shifts: guide transitions', () => {
  const SHIFT_PATH = 'guides/guide1/shifts/2026-05-01_T1';

  it('blocks direct guide afternoon closure: must use the protected callable', async () => {
    await seed(SHIFT_PATH, {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide1').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, { estado: 'NO_DISPONIBLE', updatedAt: serverTimestamp() })
    );
  });

  it('blocks direct guide afternoon reopening: must use the protected callable', async () => {
    await seed(SHIFT_PATH, {
      estado: 'NO_DISPONIBLE',
      fecha: '2026-05-01',
      slot: 'T1',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide1').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, { estado: 'LIBRE', updatedAt: serverTimestamp() })
    );
  });

  it('BLOCKS guide ASIGNADO → LIBRE (must use trades)', async () => {
    await seed(SHIFT_PATH, {
      estado: 'ASIGNADO',
      fecha: '2026-05-01',
      slot: 'T1',
      eventId: 'abc123',
      tourName: 'Tour gastro Madrid',
      startTime: '17:15',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide1').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, { estado: 'LIBRE', updatedAt: serverTimestamp() })
    );
  });

  it.each([['LIBRE', 'NO_DISPONIBLE'], ['NO_DISPONIBLE', 'LIBRE']])('preserves direct morning changes %s → %s', async (before, after) => {
    const path = 'guides/guide1/shifts/2026-05-01_MAÑANA';
    await seed(path, { estado: before, fecha: '2026-05-01', slot: 'MAÑANA', updatedAt: Timestamp.now() });
    await assertSucceeds(updateDoc(doc(guideCtx('guide1').firestore(), path), { estado: after, updatedAt: serverTimestamp() }));
  });

  it('BLOCKS guide ASIGNADO → NO_DISPONIBLE', async () => {
    await seed(SHIFT_PATH, {
      estado: 'ASIGNADO',
      fecha: '2026-05-01',
      slot: 'T1',
      eventId: 'abc123',
      tourName: 'Tour',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide1').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, { estado: 'NO_DISPONIBLE', updatedAt: serverTimestamp() })
    );
  });

  it('BLOCKS guide from writing to another guide shift', async () => {
    await seed(SHIFT_PATH, {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide2').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, { estado: 'NO_DISPONIBLE', updatedAt: serverTimestamp() })
    );
  });

  it('BLOCKS guide from injecting extra fields like eventId', async () => {
    await seed(SHIFT_PATH, {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1',
      updatedAt: Timestamp.now()
    });
    const ref = doc(guideCtx('guide1').firestore(), SHIFT_PATH);
    await assertFails(
      updateDoc(ref, {
        estado: 'NO_DISPONIBLE',
        eventId: 'fake-event',
        tourName: 'Fake tour',
        updatedAt: serverTimestamp()
      })
    );
  });

  it('allows manager LIBRE → ASIGNADO with eventId/tourName', async () => {
    await seed(SHIFT_PATH, {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1',
      updatedAt: Timestamp.now()
    });
    const ref = doc(managerCtx().firestore(), SHIFT_PATH);
    await assertSucceeds(
      updateDoc(ref, {
        estado: 'ASIGNADO',
        eventId: 'real-event',
        tourName: 'Real tour',
        startTime: '17:15',
        updatedAt: serverTimestamp()
      })
    );
  });

  it('allows manager ASIGNADO → LIBRE (desasignar)', async () => {
    await seed(SHIFT_PATH, {
      estado: 'ASIGNADO',
      fecha: '2026-05-01',
      slot: 'T1',
      eventId: 'abc',
      tourName: 'Tour',
      updatedAt: Timestamp.now()
    });
    const ref = doc(managerCtx().firestore(), SHIFT_PATH);
    await assertSucceeds(
      updateDoc(ref, {
        estado: 'LIBRE',
        updatedAt: serverTimestamp()
      })
    );
  });
});

describe('guide availability internals', () => {
  it.each(['guide_availability_requests', 'guide_availability_notifications'])('blocks client access to %s', async collection => {
    const path = `${collection}/operation`;
    await seed(path, { status: 'pending' });
    await assertFails(getDoc(doc(guideCtx('guide1').firestore(), path)));
    await assertFails(updateDoc(doc(managerCtx().firestore(), path), { status: 'applied' }));
  });
});

describe('demo inbox and metadata', () => {
  for (const collectionName of ['demo_inbox', 'demo_meta']) {
    it(`${collectionName} can be read only by a manager`, async () => {
      const path = `${collectionName}/example`;
      await seed(path, { value: 'demo' });
      await assertSucceeds(getDoc(doc(managerCtx().firestore(), path)));
      await assertFails(getDoc(doc(guideCtx('guide1').firestore(), path)));
      await assertFails(getDoc(doc(unauthCtx().firestore(), path)));
    });

    it(`${collectionName} rejects browser writes for every role`, async () => {
      const path = `${collectionName}/example`;
      await seed(path, { value: 'demo' });
      for (const context of [managerCtx(), guideCtx('guide1'), unauthCtx()]) {
        const db = context.firestore();
        await assertFails(setDoc(doc(db, `${collectionName}/new`), { value: 'spoofed' }));
        await assertFails(updateDoc(doc(db, path), { value: 'changed' }));
        await assertFails(deleteDoc(doc(db, path)));
      }
    });
  }
});

// ========== GUIDE INVOICES ==========
describe('guide_invoices', () => {
  const path = 'guide_invoices/REPORT_guide1_2026-12';

  beforeEach(async () => {
    await seed(path, { guideId: 'guide1', status: 'WAITING_INVOICE_UPLOAD', officialInvoicePdfUrl: 'file-1' });
  });

  it('allows the guide who owns the invoice and the manager to read it', async () => {
    await assertSucceeds(getDoc(doc(guideCtx('guide1').firestore(), path)));
    await assertSucceeds(getDoc(doc(managerCtx().firestore(), path)));
  });

  it('BLOCKS other guides and unauthenticated users from reading it', async () => {
    await assertFails(getDoc(doc(guideCtx('guide2').firestore(), path)));
    await assertFails(getDoc(doc(unauthCtx().firestore(), path)));
  });

  // The server opens the file named here with the app's Google account: a guide who could
  // change it would be able to read other files of the app.
  it.each(['officialInvoicePdfUrl', 'invoiceFileUrl', 'pdfDriveId'])(
    'BLOCKS a guide from choosing the file of their invoice through %s',
    async (field) => {
      await assertFails(updateDoc(doc(guideCtx('guide1').firestore(), path), { [field]: 'another-file' }));
    }
  );

  // Approving, rejecting and uploading go through Cloud Functions, which check each step.
  it.each([
    ['approving it', { status: 'APPROVED' }],
    ['skipping the report review', { status: 'PENDING_MANAGER_VERIFICATION' }],
    ['extending the upload deadline', { uploadDeadline: new Date('2030-01-01') }],
    ['rewriting the rejection comments', { rejectionComments: 'none' }],
    ['touching the update date', { updatedAt: new Date() }]
  ])('BLOCKS a guide from changing their own invoice: %s', async (_name, change) => {
    await assertFails(updateDoc(doc(guideCtx('guide1').firestore(), path), change));
  });

  it('allows the manager to edit an invoice under review, but not an approved one', async () => {
    await seed(path, { guideId: 'guide1', status: 'MANAGER_REVIEW' });
    await assertSucceeds(updateDoc(doc(managerCtx().firestore(), path), { totalSalary: 100 }));
    await seed(path, { guideId: 'guide1', status: 'APPROVED' });
    await assertFails(updateDoc(doc(managerCtx().firestore(), path), { totalSalary: 200 }));
  });
});

// ========== TRADE OFFERS ==========
describe('trade_offers', () => {
  const path = 'trade_offers/offer-1';
  const clients = [
    ['guide who owns the offer', () => guideCtx('guide1')],
    ['guide who does not own the offer', () => guideCtx('guide2')],
    ['manager', () => managerCtx()],
    ['unauthenticated user', () => unauthCtx()]
  ];

  // The app only reads offers through queries, which the rules evaluate as list, not get.
  const openOffers = (client) =>
    query(collection(client.firestore(), 'trade_offers'), where('status', '==', 'OPEN'));

  beforeEach(async () => {
    await seed(path, { status: 'OPEN', offerGuideId: 'guide1' });
  });

  it('allows guides and managers to read offers', async () => {
    await assertSucceeds(getDoc(doc(guideCtx('guide2').firestore(), path)));
    await assertSucceeds(getDoc(doc(managerCtx().firestore(), path)));
    await assertSucceeds(getDocs(openOffers(guideCtx('guide2'))));
    await assertSucceeds(getDocs(openOffers(managerCtx())));
  });

  it('BLOCKS unauthenticated reads', async () => {
    await assertFails(getDoc(doc(unauthCtx().firestore(), path)));
    await assertFails(getDocs(openOffers(unauthCtx())));
  });

  it.each(clients)('BLOCKS direct writes by a %s (must use the callables)', async (_role, client) => {
    const db = client().firestore();
    await assertFails(setDoc(doc(db, 'trade_offers/offer-2'), { status: 'OPEN', offerGuideId: 'guide1' }));
    await assertFails(updateDoc(doc(db, path), { status: 'CANCELLED' }));
    await assertFails(deleteDoc(doc(db, path)));
  });
});

// ========== CONFIG WHITELIST ==========
describe('/config access', () => {
  beforeEach(async () => {
    await seed('config/salary_table', { ranges: [{ minPax: 1, maxPax: 5, pagoNeto: 40 }] });
    await seed('config/future_secret_doc', { token: 'do-not-read' });
  });

  it('BLOCKS guide from reading /config/salary_table', async () => {
    // Policy: salary table is manager-only (guides see their salary via invoice)
    const ref = doc(guideCtx('guide1').firestore(), 'config/salary_table');
    await assertFails(getDoc(ref));
  });

  it('BLOCKS guide from reading any /config doc', async () => {
    const ref = doc(guideCtx('guide1').firestore(), 'config/future_secret_doc');
    await assertFails(getDoc(ref));
  });

  it('allows manager to read /config/salary_table', async () => {
    const ref = doc(managerCtx().firestore(), 'config/salary_table');
    await assertSucceeds(getDoc(ref));
  });

  it('BLOCKS unauthenticated read of /config', async () => {
    const ref = doc(unauthCtx().firestore(), 'config/salary_table');
    await assertFails(getDoc(ref));
  });
});

// ========== UNDEFINED COLLECTIONS ==========
describe('fallback deny-all', () => {
  it('denies read to undefined collection', async () => {
    await seed('random_new_collection/doc1', { some: 'data' });
    const ref = doc(managerCtx().firestore(), 'random_new_collection/doc1');
    await assertFails(getDoc(ref));
  });

  it('denies write to undefined collection', async () => {
    const ref = doc(managerCtx().firestore(), 'another_random_col/doc');
    await assertFails(setDoc(ref, { hacked: true }));
  });
});

// ========== SYSTEM COLLECTIONS (explicit deny) ==========
describe('system collections', () => {
  it('blocks client write to second_turn_alerts', async () => {
    const ref = doc(managerCtx().firestore(), 'second_turn_alerts/test');
    await assertFails(setDoc(ref, { spoofed: true }));
  });

  it('blocks client write to vendor_arrival_alerts', async () => {
    const ref = doc(managerCtx().firestore(), 'vendor_arrival_alerts/test');
    await assertFails(setDoc(ref, { spoofed: true }));
  });
});

// ========== EXISTING BEHAVIOR (regression safety) ==========
describe('regression: known good behaviors must keep working', () => {
  it('guide can read own shifts subcollection', async () => {
    await seed('guides/guide1/shifts/2026-05-01_T1', {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1'
    });
    const ref = doc(guideCtx('guide1').firestore(), 'guides/guide1/shifts/2026-05-01_T1');
    await assertSucceeds(getDoc(ref));
  });

  it('guide CANNOT read another guide shifts', async () => {
    await seed('guides/guide1/shifts/2026-05-01_T1', {
      estado: 'LIBRE',
      fecha: '2026-05-01',
      slot: 'T1'
    });
    const ref = doc(guideCtx('guide2').firestore(), 'guides/guide1/shifts/2026-05-01_T1');
    await assertFails(getDoc(ref));
  });

  it('guide can read/write own fcmTokens', async () => {
    const ref = doc(guideCtx('guide1').firestore(), 'guides/guide1/fcmTokens/tk1');
    await assertSucceeds(setDoc(ref, { token: 'abc' }));
  });

  it('guide cannot write to another guide fcmTokens', async () => {
    const ref = doc(guideCtx('guide2').firestore(), 'guides/guide1/fcmTokens/tk1');
    await assertFails(setDoc(ref, { token: 'abc' }));
  });

  it('vendor_costs create by guide with whitelisted fields succeeds', async () => {
    const ref = doc(guideCtx('guide1').firestore(), 'vendor_costs/cost1');
    await assertSucceeds(
      setDoc(ref, {
        shiftId: '2026-05-01_T1',
        guideId: 'guide1',
        guideName: 'Maria',
        fecha: '2026-05-01',
        slot: 'T1',
        tourDescription: 'Tour',
        numPax: 4,
        vendors: [{ vendorId: 'v1', vendorName: 'Bar', importe: 10 }],
        totalVendors: 10,
        salarioCalculado: 0,
        editedByManager: false,
        editHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    );
  });

  it('vendor_costs create BLOCKED if guide injects salarioCalculado manipulated', async () => {
    const ref = doc(guideCtx('guide1').firestore(), 'vendor_costs/cost1');
    await assertFails(
      setDoc(ref, {
        shiftId: '2026-05-01_T1',
        guideId: 'guide1',
        guideName: 'Maria',
        fecha: '2026-05-01',
        slot: 'T1',
        tourDescription: 'Tour',
        numPax: 4,
        vendors: [{ vendorId: 'v1', vendorName: 'Bar', importe: 10 }],
        totalVendors: 10,
        salarioCalculado: 9999, // ← malicious injection
        editedByManager: false,
        editHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    );
  });
});
