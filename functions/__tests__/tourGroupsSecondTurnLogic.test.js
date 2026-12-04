const { groupToursByDateSlot } = require('../src/second-turn-alerts-logic');

test('53 pax con tres guías cuenta una sola vez para alertas de segundo turno', () => {
  const tour = { eventId: 'big-tour', fecha: '2026-11-12', slot: 'T1', totalPax: 53 };
  const result = groupToursByDateSlot([{ ...tour, guideEmail: 'a' }, { ...tour, guideEmail: 'b' }, { ...tour, guideEmail: 'c' }]);
  expect(result.get('2026-11-12_T1')).toBe(53);
});
test('eventos distintos del mismo turno suman sus pax, incluidos tours sin eventId', () => {
  const result = groupToursByDateSlot([
    { eventId: 'one', fecha: '2026-11-12', slot: 'T1', totalPax: 5 },
    { eventId: 'two', fecha: '2026-11-12', slot: 'T1', totalPax: 7 },
    { fecha: '2026-11-12', slot: 'T1', pax: 3 }
  ]);
  expect(result.get('2026-11-12_T1')).toBe(15);
});
