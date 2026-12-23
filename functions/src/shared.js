const axios = require('axios');
const { logger } = require('firebase-functions');

const APP_URL = process.env.APP_URL || 'http://127.0.0.1:5000';
const MANAGER_EMAIL = process.env.MANAGER_EMAIL || 'manager@example.com';

function sanitizeSecret(value) {
  if (typeof value === 'string') return value.trim();
  return String(value || '').trim();
}

// Google sometimes hangs or answers 500 for a while, and the next request works.
// Normal reads take up to 8 seconds. All the attempts fit in the 60 seconds of a function.
const ESPERAS_MS = [12000, 12000, 25000];
const PAUSA_MS = 1000;

// Only for reads: a change could be already done when Google hangs, and repeating it would do it twice.
async function conReintento(leer) {
  for (let intento = 0; ; intento++) {
    try {
      return await leer(ESPERAS_MS[intento]);
    } catch (error) {
      const status = error.response?.status ?? error.status;
      const rechazada = status >= 400 && status < 500 && status !== 429;
      if (rechazada || intento === ESPERAS_MS.length - 1) throw error;
      // Not the message: it can carry the address, and the key with it.
      logger.warn('Apps Script read failed, trying again', { attempt: intento + 1, status, reason: error.code || error.name });
      await new Promise((resolve) => setTimeout(resolve, PAUSA_MS));
    }
  }
}

function leerConAxios(url, config) {
  return conReintento((ms) => axios.get(url, { ...config, timeout: ms, signal: AbortSignal.timeout(ms) }));
}

async function leerJson(url, textoError) {
  const datos = await conReintento(async (ms) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!response.ok) {
      throw Object.assign(new Error(`${textoError}: ${response.statusText}`), { status: response.status });
    }
    return response.json();
  });
  if (datos?.error) throw new Error(`${textoError}: ${datos.message || datos.error}`);
  return datos;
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
  conReintento,
  leerConAxios,
  leerJson,
  callAppsScript,
  createCallAppsScript
};
