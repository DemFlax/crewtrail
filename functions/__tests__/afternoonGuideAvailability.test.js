const { getAfternoonGuideAvailability } = require('../src/afternoon-guide-availability');

function database(guides) {
  const query = { get: vi.fn(async () => {
    const active = guides.filter(guide => guide.estado === 'activo');
    return { size: active.length, empty: active.length === 0, docs: active.map(guide => ({ id: guide.id })) };
  }) };
  const where = vi.fn(() => query);
  const db = { collection: vi.fn(() => ({ where,
    doc: id => ({ collection: () => ({ doc: shiftId => ({ id: shiftId, path: `guides/${id}/shifts/${shiftId}` }) }) })
  })), getAll: vi.fn(async (...refs) => refs.map(ref => {
    const id = ref.path.split('/')[1];
    const slot = ref.id.split('_')[1];
    const state = guides.find(guide => guide.id === id).states[slot];
    return { ref, exists: state !== undefined, data: () => ({ estado: state }) };
  })) };
  return { db, where };
}

describe('availability for a whole afternoon', () => {
  it.each([
    ['all free', { T1: 'LIBRE', T2: 'LIBRE', T3: 'LIBRE' }, 'availableCount'],
    ...['T1', 'T2', 'T3'].map(slot => [slot + ' assigned', {
      T1: 'LIBRE', T2: 'LIBRE', T3: 'LIBRE', [slot]: 'ASIGNADO'
    }, 'assignedCount']),
    ['assigned despite missing peers', { T1: 'ASIGNADO' }, 'assignedCount'],
    ['not available', { T1: 'NO_DISPONIBLE', T2: 'NO_DISPONIBLE', T3: 'NO_DISPONIBLE' }, 'unavailableCount'],
    ['partly unavailable', { T1: 'NO_DISPONIBLE', T2: 'LIBRE', T3: 'LIBRE' }, 'unavailableCount'],
    ['no documents', {}, 'unknownCount'],
    ['one missing document', { T1: 'LIBRE', T2: 'LIBRE' }, 'unknownCount'],
    ['invalid state', { T1: 'LIBRE', T2: 'OTHER', T3: 'LIBRE' }, 'unknownCount'],
    ['empty state', { T1: 'LIBRE', T2: '', T3: 'LIBRE' }, 'unknownCount']
  ])('classifies %s without counting a guide twice', async (name, states, countKey) => {
    const { db, where } = database([{ id: 'guide-1', estado: 'activo', states }]);
    const result = await getAfternoonGuideAvailability(db, '2026-09-25');
    expect(result).toEqual({ totalGuides: 1, availableCount: 0, assignedCount: 0,
      unavailableCount: 0, unknownCount: 0, [countKey]: 1 });
    expect(where).toHaveBeenCalledWith('estado', '==', 'activo');
  });

  it('counts only active guides and only the additional free afternoon', async () => {
    const free = { T1: 'LIBRE', T2: 'LIBRE', T3: 'LIBRE' };
    const { db } = database([
      { id: 'assigned', estado: 'activo', states: { ...free, T1: 'ASIGNADO' } },
      { id: 'free', estado: 'activo', states: free },
      { id: 'inactive', estado: 'inactivo', states: free }
    ]);
    expect(await getAfternoonGuideAvailability(db, '2026-09-25')).toEqual({ totalGuides: 2,
      assignedCount: 1, availableCount: 1, unavailableCount: 0, unknownCount: 0 });
  });

  it('does not read shifts or invent availability when there are no active guides', async () => {
    const { db } = database([]);
    expect((await getAfternoonGuideAvailability(db, '2026-09-25')).availableCount).toBe(0);
    expect(db.getAll).not.toHaveBeenCalled();
  });

  it('propagates a Firestore read failure instead of assuming guides are free', async () => {
    const { db } = database([{ id: 'guide-1', estado: 'activo', states: {} }]);
    db.getAll.mockRejectedValue(new Error('Firestore unavailable'));
    await expect(getAfternoonGuideAvailability(db, '2026-09-25')).rejects.toThrow('Firestore unavailable');
  });
});
