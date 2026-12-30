const { createShiftsModule } = require('../src/shifts');

function shiftsHarness() {
  const writes = [];
  const updates = [];
  const batch = {
    set: vi.fn((ref, data) => writes.push({ path: ref.path, data })),
    commit: vi.fn(async () => undefined)
  };
  const transaction = {
    getAll: vi.fn(async (...refs) => refs.map(ref => ({
      exists: true,
      data: () => ({ groupTour: false })
    }))),
    update: vi.fn((ref, data) => updates.push({ path: ref.path, data }))
  };
  const db = {
    batch: () => batch,
    collection: name => ({
      doc: id => ({
        collection: child => ({
          doc: shiftId => ({ path: `${name}/${id}/${child}/${shiftId}` })
        })
      })
    }),
    runTransaction: async callback => callback(transaction)
  };
  const api = createShiftsModule({
    onCall: handler => handler,
    getFirestore: () => db,
    FieldValue: {
      serverTimestamp: () => 'timestamp',
      delete: () => 'delete'
    }
  });
  return { api, batch, writes, transaction, updates };
}

describe('shift document characterization', () => {
  it('generates one document per date and current slot with the requested default state', async () => {
    const { api, batch, writes } = shiftsHarness();

    await expect(api.generateMonthShifts('guide-1', 2026, 1)).resolves.toBe(112);

    expect(batch.commit).toHaveBeenCalledOnce();
    expect(writes).toHaveLength(112);
    expect(writes.slice(0, 4)).toEqual([
      { path: 'guides/guide-1/shifts/2026-02-01_MAÑANA', data: expect.objectContaining({ fecha: '2026-02-01', slot: 'MAÑANA', estado: 'LIBRE' }) },
      { path: 'guides/guide-1/shifts/2026-02-01_T1', data: expect.objectContaining({ fecha: '2026-02-01', slot: 'T1', estado: 'LIBRE' }) },
      { path: 'guides/guide-1/shifts/2026-02-01_T2', data: expect.objectContaining({ fecha: '2026-02-01', slot: 'T2', estado: 'LIBRE' }) },
      { path: 'guides/guide-1/shifts/2026-02-01_T3', data: expect.objectContaining({ fecha: '2026-02-01', slot: 'T3', estado: 'LIBRE' }) }
    ]);
    expect(writes.at(-1).path).toBe('guides/guide-1/shifts/2026-02-28_T3');
    expect(writes[0].data).toMatchObject({ createdAt: 'timestamp', updatedAt: 'timestamp' });
  });

  it('preserves only explicit NO_DISPONIBLE as the generated default', () => {
    const { api } = shiftsHarness();

    expect(api.sanitizeDefaultDisponibilidad('NO_DISPONIBLE')).toBe('NO_DISPONIBLE');
    for (const value of [undefined, 'LIBRE', 'ASIGNADO', 'other']) {
      expect(api.sanitizeDefaultDisponibilidad(value)).toBe('LIBRE');
    }
  });

  it('releases the morning document or all afternoon documents using their existing keys', async () => {
    const { api, updates } = shiftsHarness();
    const manager = { auth: { token: { role: 'manager' } }, data: { guideId: 'guide-1', fecha: '2026-02-03' } };

    await expect(api.deleteShiftAssignment({ ...manager, data: { ...manager.data, turno: 'MAÑANA' } }))
      .resolves.toMatchObject({ success: true, slots: ['MAÑANA'] });
    expect(updates.splice(0)).toEqual([{
      path: 'guides/guide-1/shifts/2026-02-03_MAÑANA',
      data: expect.objectContaining({ estado: 'LIBRE', eventId: 'delete', tourName: 'delete', startTime: 'delete' })
    }]);

    await expect(api.deleteShiftAssignment({ ...manager, data: { ...manager.data, turno: 'T1' } }))
      .resolves.toMatchObject({ success: true, slots: ['T1', 'T2', 'T3'] });
    expect(updates.map(write => write.path)).toEqual([
      'guides/guide-1/shifts/2026-02-03_T1',
      'guides/guide-1/shifts/2026-02-03_T2',
      'guides/guide-1/shifts/2026-02-03_T3'
    ]);
    expect(updates.every(write => write.data.estado === 'LIBRE')).toBe(true);
  });
});
