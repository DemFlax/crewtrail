'use strict';

/** Store a demo message without contacting an email provider. */
async function sendDemoMail(db, { to, subject, text = '', html = '', source = 'functions', sendAt, attachments = [] } = {}) {
  const now = new Date();
  const ref = await db.collection('demo_inbox').add({
    to,
    subject,
    text,
    html,
    source,
    sendAt: sendAt === undefined || sendAt === null ? now : sendAt,
    createdAt: now,
    // Only the names: a PDF can exceed the 1 MiB limit of a Firestore document.
    ...(attachments.length > 0 && { attachments: attachments.map(({ filename }) => filename) })
  });
  return ref.id;
}

/** Write the two customer messages when a demo booking is created. */
async function writeBookingEmails(db, booking) {
  const start = booking.startTime || booking.start || booking.tourStart;
  const startDate = start && typeof start.toDate === 'function' ? start.toDate() : new Date(start);
  if (Number.isNaN(startDate.getTime())) throw new Error('A valid tour start is required');
  const to = booking.customerEmail || booking.email || booking.customer?.email;
  if (!to) throw new Error('A customer email is required');
  const name = booking.customerName || booking.customer?.name || 'guest';
  const tourName = booking.tourName || booking.tour?.name || 'the tour';
  const guideName = booking.guideName || booking.guide?.name || 'your guide';
  const city = booking.city || 'Madrid';
  const brand = require('./brand').getBrand().name;
  const time = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(startDate);
  const meetingPoint = booking.meetingPoint || 'Demo meeting point, Madrid';
  const meetingPointLink = booking.meetingPointLink || 'https://example.com/meeting-point';
  const reviewLink = booking.reviewLink || 'https://example.com/review';
  const guideContact = booking.guideContact ? `You can reach me at ${booking.guideContact}.\n` : '';
  const before = `Hi ${name},\n\nThis is ${guideName} from ${brand} (${city}). I'll be your guide tomorrow for your "${tourName}" experience at ${time}.\n\n${guideContact}Tour start time: ${time}\nPlease try to arrive about 10 minutes early so we can start right on time.\n\nMeeting point:\n${meetingPoint}\n\nYou can also find the meeting point here:\n${meetingPointLink}\n\nIf you haven't already, could you please let me know if you have any allergies or dietary restrictions? Just reply to this email.\n\nLooking forward to meeting you,\n\n${guideName}\n${brand}, ${city}`;
  const after = `Hi ${name},\n\nHope you had a great time yesterday!\nIt was great to meet you!\n\nIf you couldn't yesterday, may I ask you for a little bit of support for our small company? Your words are very valuable. If you can mention my name (${guideName}) in the review, that would be really helpful.\n\nYou can leave a short review here:\n${reviewLink}\n\nThanks!\n${guideName}\n${brand}, ${city}`;
  const escape = (value) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const html = (value) => `<p>${escape(value).replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>')}</p>`;
  const hour = 60 * 60 * 1000;
  const first = await sendDemoMail(db, { to, subject: `Tomorrow's tour in ${city} - ${brand}`, text: before, html: html(before), source: 'booking-before', sendAt: new Date(startDate.getTime() - 18 * hour) });
  const second = await sendDemoMail(db, { to, subject: 'Hope you had a great time yesterday', text: after, html: html(after), source: 'booking-after', sendAt: new Date(startDate.getTime() + 12 * hour) });
  return [first, second];
}

module.exports = { sendDemoMail, writeBookingEmails };
