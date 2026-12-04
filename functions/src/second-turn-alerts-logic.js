function normalizePax(tour) {
  const pax = tour.totalPax ?? tour.pax ?? tour.numPax ?? tour.paxCount ?? 0;
  return Number(pax) || 0;
}

function groupToursByDateSlot(tours) {
  const toursByDateSlot = new Map();
  const seenEvents = new Set();

  for (const tour of tours) {
    const fecha = tour.fecha || tour.date;
    const slot = tour.slot;
    if (!fecha || !slot) continue;
    // Calendar devuelve una fila por guía. Los pax pertenecen al evento.
    if (tour.eventId) {
      if (seenEvents.has(tour.eventId)) continue;
      seenEvents.add(tour.eventId);
    }

    const key = `${fecha}_${slot}`;
    const pax = normalizePax(tour);
    const prev = toursByDateSlot.get(key) || 0;
    toursByDateSlot.set(key, prev + pax);
  }

  return toursByDateSlot;
}

function decideSlotsForDate(fecha, toursByDateSlot, PAX_THRESHOLD) {
  const paxT1 = toursByDateSlot.get(`${fecha}_T1`) || 0;
  const paxT2 = toursByDateSlot.get(`${fecha}_T2`) || 0;

  if (paxT1 >= PAX_THRESHOLD && paxT2 === 0) {
    return {
      slotA: 'T1',
      slotB: 'T2',
      paxA: paxT1
    };
  }

  if (paxT2 >= PAX_THRESHOLD && paxT1 === 0) {
    return {
      slotA: 'T2',
      slotB: 'T1',
      paxA: paxT2
    };
  }

  return null;
}

function formatDateForSubject(fecha) {
  if (!fecha) return '';
  const parts = String(fecha).split('-');
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1]}`;
  }
  return String(fecha);
}

function formatDateForBody(fecha) {
  if (!fecha) return '';
  const parts = String(fecha).split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return String(fecha);
}

module.exports = {
  normalizePax,
  groupToursByDateSlot,
  decideSlotsForDate,
  formatDateForSubject,
  formatDateForBody
};
