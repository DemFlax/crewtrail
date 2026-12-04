// Un guía puede realizar un solo tour por tarde; T1/T2/T3 forman un bloque.
const AFTERNOON_SLOTS = ['T1', 'T2', 'T3'];
const VALID_STATES = new Set(['LIBRE', 'ASIGNADO', 'NO_DISPONIBLE']);

function classifyAfternoonStates(states) {
  if (states.includes('ASIGNADO')) return 'assignedCount';
  if (states.length !== AFTERNOON_SLOTS.length || states.some(state => !VALID_STATES.has(state))) return 'unknownCount';
  return states.every(state => state === 'LIBRE') ? 'availableCount' : 'unavailableCount';
}

async function getAfternoonGuideAvailability(db, fecha) {
  const guides = await db.collection('guides').where('estado', '==', 'activo').get();
  const result = { totalGuides: guides.size, availableCount: 0, assignedCount: 0,
    unavailableCount: 0, unknownCount: 0 };
  if (guides.empty) return result;

  const refs = guides.docs.flatMap(guide => AFTERNOON_SLOTS.map(slot =>
    db.collection('guides').doc(guide.id).collection('shifts').doc(`${fecha}_${slot}`)
  ));
  const snapshots = await db.getAll(...refs);
  const byPath = new Map(snapshots.map(snapshot => [snapshot.ref.path, snapshot]));

  for (const guide of guides.docs) {
    const states = AFTERNOON_SLOTS.map(slot => {
      const snapshot = byPath.get(`guides/${guide.id}/shifts/${fecha}_${slot}`);
      return snapshot && snapshot.exists ? snapshot.data()?.estado : undefined;
    });
    // La asignación tiene prioridad incluso si los demás turnos siguen libres.
    result[classifyAfternoonStates(states)]++;
  }
  return result;
}

module.exports = { getAfternoonGuideAvailability, classifyAfternoonStates };
