'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { getBrand } = require('./brand');
const { sendDemoMail } = require('./demo-mail');
const { APP_URL } = require('./shared');
const { validGuides } = require('./demo-reset');

function readSeed() {
  const seedPath = path.join(__dirname, '..', 'demo-data', 'seed.json');
  if (!fs.existsSync(seedPath)) return null;
  return JSON.parse(fs.readFileSync(seedPath, 'utf8'));
}

function firstGuideId() {
  const seed = readSeed();
  const guides = seed ? validGuides(seed) : [];
  return guides[0]?.id || 'demo-guide-1';
}

const demoSignIn = onCall({ region: 'us-central1' }, async (request) => {
  const role = request.data?.role;
  if (role !== 'manager' && role !== 'guide') {
    throw new HttpsError('invalid-argument', 'Choose a demo role.');
  }
  const guideId = firstGuideId();
  const uid = role === 'manager' ? 'demo-manager' : guideId;
  const claims = role === 'manager' ? { role: 'manager' } : { role: 'guide', guideId };
  try {
    const token = await getAuth().createCustomToken(uid, claims);
    return { token };
  } catch (error) {
    throw new HttpsError('internal', 'Could not sign in to the demo. Try again.');
  }
});

function demoAccountEmails() {
  const seed = readSeed();
  if (!seed) return new Set();
  return new Set([seed.manager?.email, ...(seed.guides || []).map(guide => guide.email)]
    .filter(Boolean).map(email => email.trim().toLowerCase()));
}

const requestPasswordReset = onCall({ region: 'us-central1' }, async (request) => {
  const rawEmail = request.data?.email;
  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (!email) {
    throw new HttpsError('invalid-argument', 'Enter your email.');
  }
  try {
    if (demoAccountEmails().has(email.toLowerCase())) {
      throw new HttpsError('failed-precondition', 'Demo accounts cannot change their password.');
    }
    const firebaseLink = await getAuth().generatePasswordResetLink(email);
    let link = firebaseLink;
    if (request.data?.invitation === true) {
      const oobCode = new URL(firebaseLink).searchParams.get('oobCode');
      if (!oobCode) throw new Error('Reset link has no action code');
      const directLink = new URL('/set-password.html', process.env.HOSTING_URL || APP_URL);
      directLink.searchParams.set('mode', 'resetPassword');
      directLink.searchParams.set('oobCode', oobCode);
      link = directLink.toString();
    }
    const brand = getBrand().name;
    await sendDemoMail(getFirestore(), {
      to: email,
      subject: `Reset your ${brand} password`,
      text: `Use this link to reset your ${brand} password: ${link}`,
      source: 'password-reset'
    });
    return { message: 'Reset link sent to the demo inbox.' };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (error.code === 'auth/user-not-found') throw new HttpsError('not-found', 'No account exists with this email');
    if (error.code === 'auth/invalid-email') throw new HttpsError('invalid-argument', 'Invalid email');
    throw new HttpsError('internal', 'Could not create a reset link. Try again.');
  }
});

module.exports = { demoSignIn, requestPasswordReset };
