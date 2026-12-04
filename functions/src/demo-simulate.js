'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { getFirestore } = require('firebase-admin/firestore');
const { SLOT_TIMES } = require('./bookeo-rate-limiting');
const { callAppsScript } = require('./shared');
const { writeBookingEmails } = require('./demo-mail');
const { validTours } = require('./demo-reset');

function readDemoSeed() {
  const file = path.join(__dirname, '..', 'demo-data', 'seed.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function pickSimulatedBooking(seed, now, rand) {
  const tours = validTours(seed);
  if (!tours.length) throw new Error('A demo tour is required');
  const instant = new Date(now);
  if (Number.isNaN(instant.getTime())) throw new Error('A valid date is required');
  const draw = length => Math.min(length - 1, Math.floor(rand() * length));
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(instant);
  const day = new Date(`${today}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + 1 + draw(14));
  const slots = Object.values(SLOT_TIMES);
  const tour = tours[draw(tours.length)];
  return { tour: String(tour.title || tour.id), date: day.toISOString().slice(0, 10),
    time: slots[draw(slots.length)], pax: 2 + draw(11) };
}

function madridOffset(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Madrid', timeZoneName: 'shortOffset'
  }).formatToParts(new Date(`${date}T12:00:00Z`));
  const zone = parts.find(part => part.type === 'timeZoneName')?.value || 'GMT+1';
  const hours = Number(zone.match(/GMT([+-]\d+)/)?.[1] || 1);
  return `${hours >= 0 ? '+' : '-'}${String(Math.abs(hours)).padStart(2, '0')}:00`;
}

const simulateBooking = onCall({
  region: 'us-central1',
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}, async request => {
  if (request.auth?.token?.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager access required.');
  }
  const db = getFirestore();
  const now = new Date();
  const booking = pickSimulatedBooking(readDemoSeed(), now, Math.random);
  const bookingId = crypto.randomBytes(16).toString('hex');
  const bookingRef = db.collection('demo_bookings').doc(bookingId);
  const metaRef = db.collection('demo_meta').doc('simulate');
  const cutoff = now.getTime() - 60 * 60 * 1000;
  const existingBooking = await db.runTransaction(async tx => {
    const [meta, existing] = await Promise.all([tx.get(metaRef), tx.get(bookingRef)]);
    if (existing.exists) {
      const saved = existing.data();
      if (saved.status === 'confirmed') {
        return { tour: saved.tour, date: saved.date, time: saved.time, pax: saved.pax };
      }
      throw new HttpsError('already-exists', 'Booking already exists.');
    }
    const timestamps = (meta.data()?.timestamps || []).filter(value => Number(value) > cutoff);
    if (timestamps.length >= 20) {
      throw new HttpsError('resource-exhausted', 'Booking limit reached (20 per hour). Try again later.');
    }
    tx.set(metaRef, { timestamps: [...timestamps, now.getTime()] });
    tx.create(bookingRef, { ...booking, status: 'pending', createdAt: now, managerUid: request.auth.uid });
  });
  if (existingBooking) return existingBooking;

  const releaseBooking = async () => {
    await db.runTransaction(async tx => {
      const meta = await tx.get(metaRef);
      const timestamps = [...(meta.data()?.timestamps || [])];
      const index = timestamps.indexOf(now.getTime());
      if (index >= 0) timestamps.splice(index, 1);
      tx.set(metaRef, { timestamps });
      tx.delete(bookingRef);
    });
    throw new HttpsError('internal', 'Could not create the booking. Try again.');
  };

  let event;
  try {
    event = await callAppsScript('createDemoBooking', { ...booking, bookingId });
  } catch (firstError) {
    // An explicit Apps Script error undoes right away; an ambiguous failure
    // (timeout/network, no response) retries once with the same bookingId so
    // createDemoBooking's idempotency check can find an already-created event.
    if (firstError.appsScriptError) {
      await releaseBooking();
    }
    try {
      event = await callAppsScript('createDemoBooking', { ...booking, bookingId });
    } catch (retryError) {
      await releaseBooking();
    }
  }

  // Only an object with success === true confirms the booking: a non-throwing
  // { success: false } (no error: true) or a non-JSON 200 response (e.g. an
  // HTML error/login page) is an explicit failure too, undone without retrying.
  if (!event || typeof event !== 'object' || event.success !== true) {
    await releaseBooking();
  }

  await bookingRef.update({ status: 'confirmed', eventId: event.eventId || null });
  const startTime = `${booking.date}T${booking.time}:00${madridOffset(booking.date)}`;
  try {
    await writeBookingEmails(db, {
      startTime, tourName: booking.tour, customerEmail: 'guest@example.com',
      customerName: 'Demo Guest', guideName: 'Demo Guide'
    });
  } catch (error) {
    // A mail failure must not undo a confirmed reservation.
  }
  return booking;
});

module.exports = { pickSimulatedBooking, readDemoSeed, simulateBooking };
