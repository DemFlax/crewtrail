const axios = require('axios');

const APP_URL = process.env.APP_URL || 'http://127.0.0.1:5000';
const MANAGER_EMAIL = process.env.MANAGER_EMAIL || 'manager@example.com';

function sanitizeSecret(value) {
  if (typeof value === 'string') return value.trim();
  return String(value || '').trim();
}

function createCallAppsScript({
  getUrl = () => process.env.APPS_SCRIPT_URL,
  getApiKey = () => process.env.APPS_SCRIPT_API_KEY,
  requestConfig = {
    headers: { 'Content-Type': 'application/json' }
  }
} = {}) {
  return async function callAppsScript(endpoint, params) {
    // defineSecret().value() en v2 puede devolver trailing whitespace/newline.
    // Apps Script compara apiKey === storedKey de forma estricta, por lo que
    // cualquier whitespace rompe la autenticación → "Unauthorized".
    const appsScriptUrl = sanitizeSecret(getUrl());
    const appsScriptKey = sanitizeSecret(getApiKey());

    if (!appsScriptUrl) {
      throw new Error('APPS_SCRIPT_URL not configured');
    }

    if (!appsScriptKey) {
      throw new Error('APPS_SCRIPT_API_KEY not configured');
    }

    let response;
    if (endpoint === 'createDemoBooking') {
      response = await axios.post(appsScriptUrl, {
        action: endpoint, apiKey: appsScriptKey, ...params
      }, requestConfig);
    } else {
      const searchParams = new URLSearchParams({ endpoint, apiKey: appsScriptKey, ...params });
      response = await axios.get(`${appsScriptUrl}?${searchParams.toString()}`, requestConfig);
    }
    const result = response.data;

    if (result?.error) {
      const error = new Error(result.message || `Apps Script ${endpoint} failed`);
      // Marks an explicit Apps Script error so callers can tell it apart from a
      // thrown network/timeout failure (ambiguous: the event may still have been created).
      error.appsScriptError = true;
      throw error;
    }

    return result;
  };
}

const callAppsScript = createCallAppsScript();

async function deleteQueryBatch(db, query, resolve, reject) {
  try {
    const snapshot = await query.get();

    if (snapshot.size === 0) {
      resolve();
      return;
    }

    const batch = db.batch();
    snapshot.docs.forEach((doc) => {
      batch.delete(doc.ref);
    });

    await batch.commit();

    process.nextTick(() => {
      deleteQueryBatch(db, query, resolve, reject);
    });
  } catch (error) {
    reject(error);
  }
}

module.exports = {
  APP_URL,
  MANAGER_EMAIL,
  sanitizeSecret,
  deleteQueryBatch,
  callAppsScript,
  createCallAppsScript
};
