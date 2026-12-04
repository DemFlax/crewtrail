/** @jest-environment node */
const { initializeApp, deleteApp } = require('../functions/node_modules/firebase-admin/lib/app');
const { getFirestore, FieldValue } = require('../functions/node_modules/firebase-admin/lib/firestore');
const backendAdmin = require('../functions/node_modules/firebase-admin');
const { createTourGuideGroupsModule } = require('../functions/src/tour-guide-groups');
const { createShiftsModule } = require('../functions/src/shifts');
const { calculateSalary } = require('../functions/src/vendor-costs');
const { getAfternoonGuideAvailability } = require('../functions/src/afternoon-guide-availability');

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8082';
const target = { eventId: 'group-integration', fecha: '2026-11-12', slot: 'T1' };
let app, db, api, salaryApp;
const request = data => ({ auth: { uid: 'test-manager', token: { role: 'manager' } }, data: { ...target, ...data } });
beforeAll(() => {
  app = initializeApp({ projectId: 'demo-tour-guide-groups' }, 'tour-guide-groups-test');
  // Functions tiene su propia instalación de Admin SDK y su registro de apps.
  salaryApp = backendAdmin.initializeApp({ projectId: 'demo-tour-guide-groups' });
  db = getFirestore(app);
  api = createTourGuideGroupsModule({ onCall: (_options, handler) => handler,
    getFirestore: () => db, FieldValue, now: () => Date.parse('2026-10-06T10:00:00Z'),
    callAppsScript: async endpoint => endpoint === 'getAssignedTours' ? { assignments: [] }
      : endpoint === 'getUnassignedTours' ? { tours: [{ ...target, tourName: 'Grupo de prueba', startTime: '17:15', pax: 53 }] }
      : { success: true } });
});
beforeEach(async () => {
  for (const collection of ['guides', 'tour_guide_groups', 'vendor_costs', 'trade_offers', 'config']) {
    await db.recursiveDelete(db.collection(collection));
  }
  const batch = db.batch();
  batch.set(db.doc('config/salary_table'), { ranges: [{ minPax: 1, maxPax: 12, pagoNeto: 50 }] });
  for (const id of ['g1', 'g2', 'g3', 'g4']) {
    batch.set(db.doc(`guides/${id}`), { nombre: id, estado: 'activo', email: `${id}@example.com` });
    for (const slot of ['T1', 'T2', 'T3']) {
      batch.set(db.doc(`guides/${id}/shifts/${target.fecha}_${slot}`), { fecha: target.fecha, slot, estado: 'LIBRE' });
    }
  }
  await batch.commit();
}, 20000);
afterAll(async () => { await db.terminate(); await backendAdmin.firestore(salaryApp).terminate(); await deleteApp(app); await salaryApp.delete(); });

test('calculateSalary real cobra la tarifa de 12 con 18 o 53 sin alterar los pax de los gastos', async () => {
  expect(await calculateSalary(12)).toBe(50);
  expect(await calculateSalary(18)).toBe(50);
  expect(await calculateSalary(53)).toBe(50);
}, 20000);

test('Firestore real aplica tres asignaciones atómicas y la modificación a cuatro guías', async () => {
  let state = await api.getTourGuideGroup(request());
  await api.saveTourGuideGroup(request({ revision: state.revision,
    assignments: [{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g3', pax: 17 }] }));
  state = await api.getTourGuideGroup(request());
  expect(state.guides.filter(row => row.assigned)).toHaveLength(3);
  expect(await getAfternoonGuideAvailability(db, target.fecha)).toMatchObject({ assignedCount: 3, availableCount: 1 });
  await api.saveTourGuideGroup(request({ revision: state.revision,
    assignments: [{ guideId: 'g1', pax: 14 }, { guideId: 'g2', pax: 13 }, { guideId: 'g3', pax: 13 }, { guideId: 'g4', pax: 13 }] }));
  const snapshots = await db.getAll(...['g1', 'g2', 'g3', 'g4'].map(id => db.doc(`guides/${id}/shifts/${target.fecha}_T1`)));
  expect(snapshots.map(snap => snap.data().groupPax)).toEqual([14, 13, 13, 13]);
  expect(await getAfternoonGuideAvailability(db, target.fecha)).toMatchObject({ assignedCount: 4, availableCount: 0 });
}, 20000);

test('dos managers con el mismo formulario no pueden sobrescribirse el reparto', async () => {
  const state = await api.getTourGuideGroup(request());
  const results = await Promise.allSettled([
    api.saveTourGuideGroup(request({ revision: state.revision,
      assignments: [{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g3', pax: 17 }] })),
    api.saveTourGuideGroup(request({ revision: state.revision,
      assignments: [{ guideId: 'g1', pax: 14 }, { guideId: 'g2', pax: 13 }, { guideId: 'g3', pax: 13 }, { guideId: 'g4', pax: 13 }] }))
  ]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason.code).toBe('aborted');
  const final = await api.getTourGuideGroup(request());
  expect(final.guides.filter(row => row.assigned).reduce((sum, row) => sum + row.pax, 0)).toBe(53);
}, 20000);

test('liberar un turno normal funciona y liberar un subgrupo exige gestionar el reparto', async () => {
  const shifts = createShiftsModule({ getFirestore: () => db, FieldValue,
    onCall: (config, handler) => typeof config === 'function' ? config : handler });
  const ref = db.doc(`guides/g1/shifts/${target.fecha}_T1`);
  await ref.update({ estado: 'ASIGNADO', eventId: 'regular-tour', tourName: 'Tour normal' });
  const release = { auth: { uid: 'manager', token: { role: 'manager' } },
    data: { guideId: 'g1', fecha: target.fecha, turno: 'TARDE' } };
  await shifts.deleteShiftAssignment(release);
  expect((await ref.get()).data()).toMatchObject({ estado: 'LIBRE' });
  await ref.update({ estado: 'ASIGNADO', eventId: target.eventId, groupTour: true, groupPax: 18 });
  await expect(shifts.deleteShiftAssignment(release)).rejects.toMatchObject({ code: 'failed-precondition' });
  expect((await ref.get()).data()).toMatchObject({ estado: 'ASIGNADO', groupPax: 18 });
}, 20000);
