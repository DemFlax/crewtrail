const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const { conReintento, leerJson } = require('../src/shared');

function cargar(relativa, overrides) {
  const filename = path.resolve(__dirname, relativa);
  const modulo = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  modulo.filename = filename;
  modulo.paths = Module._nodeModulePaths(path.dirname(filename));
  modulo.require = (request) => Object.hasOwn(overrides, request) ? overrides[request] : baseRequire(request);
  modulo._compile(fs.readFileSync(filename, 'utf8'), filename);
  return modulo.exports;
}

const colgado = () => Object.assign(new Error('timeout of 12000ms exceeded'), { code: 'ECONNABORTED' });
const errorHttp = (status) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });

// Runs the promise to its end without waiting for the real pauses.
async function terminar(promesa) {
  const fin = promesa.then((valor) => ({ valor }), (error) => ({ error }));
  await vi.runAllTimersAsync();
  return fin;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T08:00:00Z'));
  adminMock.resetFirebaseAdminMock();
  Object.values(functionsMock.logger).forEach((fn) => fn.mockClear && fn.mockClear());
  process.env.APPS_SCRIPT_URL = 'https://apps-script.test/exec';
  process.env.APPS_SCRIPT_API_KEY = 'clave';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.APPS_SCRIPT_URL;
  delete process.env.APPS_SCRIPT_API_KEY;
});

describe('conReintento', () => {
  it.each([['hangs', colgado()], ['answers 500', errorHttp(500)], ['answers 429', errorHttp(429)]])(
    'reads again when Apps Script %s', async (_, error) => {
      const leer = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('bien');
      expect(await terminar(conReintento(leer))).toEqual({ valor: 'bien' });
      expect(leer).toHaveBeenCalledTimes(2);
    });

  it('gives up after three attempts and always fits in the 60 seconds of the functions', async () => {
    const error = colgado();
    const leer = vi.fn().mockRejectedValue(error);
    const inicio = Date.now();
    expect(await terminar(conReintento(leer))).toEqual({ error });
    expect(leer).toHaveBeenCalledTimes(3);
    const esperas = leer.mock.calls.map(([ms]) => ms);
    expect(esperas.reduce((a, b) => a + b, 0) + Date.now() - inicio).toBeLessThanOrEqual(55000);
    // Normal reads take up to 8 seconds: none of the attempts can cut them short.
    expect(Math.min(...esperas)).toBeGreaterThanOrEqual(10000);
  });

  it('does not repeat a request that Apps Script rejects', async () => {
    const leer = vi.fn().mockRejectedValue(errorHttp(403));
    expect((await terminar(conReintento(leer))).error.message).toContain('403');
    expect(leer).toHaveBeenCalledTimes(1);
  });
});

describe('leerJson', () => {
  it('repeats the read after a 500 and keeps the error text when all fail', async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 500, statusText: 'Internal Server Error' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tours: [1] }) });
    vi.stubGlobal('fetch', fetch);
    expect(await terminar(leerJson('https://x.test', 'Apps Script Error'))).toEqual({ valor: { tours: [1] } });
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    fetch.mockResolvedValue({ ok: false, status: 500, statusText: 'Internal Server Error' });
    expect((await terminar(leerJson('https://x.test', 'Apps Script Error'))).error.message).toBe('Apps Script Error: Internal Server Error');
  });
});

describe('leerJson with an error of Apps Script itself', () => {
  it('fails without repeating instead of taking it as an empty answer', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ error: true, code: 'RATE_LIMITED', message: 'Too many requests' }) }));
    vi.stubGlobal('fetch', fetch);
    expect((await terminar(leerJson('https://x.test', 'Apps Script Error'))).error.message).toBe('Apps Script Error: Too many requests');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never logs the address, which carries the key', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => { throw new TypeError(`Failed to parse URL from ${url}`); }));
    const aviso = vi.spyOn(require('firebase-functions').logger, 'warn').mockImplementation(() => {});
    await terminar(leerJson('mal?apiKey=CLAVE', 'Apps Script Error'));
    expect(aviso).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(aviso.mock.calls)).not.toContain('CLAVE');
    aviso.mockRestore();
  });
});

describe('proxies of Apps Script', () => {
  const axios = { get: vi.fn(), post: vi.fn() };
  const manager = { auth: { uid: 'm', token: { role: 'manager' } } };
  const fechas = { startDate: '2026-12-01', endDate: '2026-12-31' };
  let proxies;

  beforeEach(() => {
    axios.get.mockReset();
    axios.post.mockReset();
    const deps = { axios, 'firebase-functions': { logger: functionsMock.logger } };
    const shared = cargar('../src/shared.js', deps);
    proxies = cargar('../src/proxy-appsscript.js', { ...deps, './shared': shared,
      'firebase-functions/v1': { runWith: () => ({ https: { onCall: (handler) => handler } }) },
      'firebase-functions/v2/https': { HttpsError: functionsMock.HttpsError },
      'firebase-admin/firestore': { getFirestore: adminMock.getFirestore, FieldValue: adminMock.FieldValue } });
  });

  it.each([
    ['proxyValidateTour', { fecha: '2026-12-26', slot: 'T2' }],
    ['proxyGetEventDetails', { eventId: 'e1' }],
    ['proxyGetAssignedTours', fechas],
    ['proxyGetUnassignedTours', fechas],
    ['proxyGetGuideAssignmentCount', fechas],
    ['proxyGetAssignedToursForGuide', { ...fechas, guideEmail: 'ana@example.com' }],
    ['proxyGetVendorCosts', fechas]
  ])('%s reads again when Apps Script hangs', async (nombre, datos) => {
    axios.get.mockRejectedValueOnce(colgado()).mockResolvedValueOnce({ data: { success: true } });
    expect(await terminar(proxies[nombre](datos, manager))).toEqual({ valor: { success: true } });
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(axios.get.mock.calls[1][0]).toBe(axios.get.mock.calls[0][0]);
    // axios stops counting when the headers arrive: the signal also cuts a body that never ends.
    axios.get.mock.calls.forEach(([, config]) => {
      expect(config.timeout).toBeGreaterThan(0);
      expect(config.signal).toBeInstanceOf(AbortSignal);
    });
  });

  it.each([
    ['proxyAddGuideToEvent'],
    ['proxyRemoveGuideFromEvent']
  ])('%s never repeats a change: Google could have done it before hanging', async (nombre) => {
    axios.get.mockRejectedValue(colgado());
    expect((await terminar(proxies[nombre]({ eventId: 'e1', guideEmail: 'ana@example.com' }, manager))).error).toBeDefined();
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['proxyValidateTour', { fecha: '2026-12-26', slot: 'T2' }],
    ['proxyGetEventDetails', { eventId: 'e1' }],
    ['proxyGetAssignedTours', fechas],
    ['proxyGetUnassignedTours', fechas],
    ['proxyGetGuideAssignmentCount', fechas],
    ['proxyGetAssignedToursForGuide', { ...fechas, guideEmail: 'ana@example.com' }],
    ['proxyGetVendorCosts', { ...fechas, vendorName: 'Test Bar' }]
  ])('%s sends every value encoded', async (nombre, datos) => {
    const parametros = async (peticion) => {
      axios.get.mockReset().mockResolvedValue({ data: { success: true } });
      await terminar(proxies[nombre](peticion, manager));
      return new URL(axios.get.mock.calls[0][0]).searchParams;
    };
    const nombres = [...(await parametros(datos)).keys()];
    for (const campo of Object.keys(datos)) {
      const valor = `${datos[campo]}&x=1#`;
      const enviados = await parametros({ ...datos, [campo]: valor });
      expect([...enviados.keys()]).toEqual(nombres);
      expect(enviados.get(campo)).toBe(valor);
    }
  });

  it('callAppsScript never repeats, because it also makes changes', async () => {
    const shared = cargar('../src/shared.js', { axios, 'firebase-functions': { logger: functionsMock.logger } });
    axios.get.mockRejectedValue(colgado());
    expect((await terminar(shared.createCallAppsScript()('addGuideToEvent', { eventId: 'e1' }))).error).toBeDefined();
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a read when Apps Script answers with its own error', async () => {
    axios.get.mockResolvedValue({ data: { error: true, code: 'UNAUTHORIZED', message: 'Unauthorized' } });
    expect((await terminar(proxies.proxyGetUnassignedTours(fechas, manager))).error.message).toBe('Unauthorized');
    expect(axios.get).toHaveBeenCalledTimes(1);
  });
});

describe('checkMissingCosts', () => {
  it('sends each reminder only once after repeating the read', async () => {
    const sendEmail = vi.fn(async () => true);
    const consulta = (docs) => ({ where() { return this; }, limit() { return this; }, get: async () => ({ empty: !docs.length, docs }) });
    const db = { collection: (nombre) => consulta(nombre === 'guides' ? [{ id: 'g1' }] : []) };
    const cron = cargar('../src/cron-vendor-checks.js', {
      'firebase-functions/v2/scheduler': { onSchedule: (opcion, handler) => Object.assign(handler, { opcion }) },
      'firebase-functions': { logger: functionsMock.logger },
      'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => process.env[name] }) },
      'firebase-admin/firestore': { getFirestore: () => db, FieldValue: adminMock.FieldValue },
      './vendor-costs': { sendEmail, getEmailTemplate: (html) => html }
    });
    const fetch = vi.fn().mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ assignments: [
        { guideEmail: 'ana@example.com', guideName: 'Ana Example', tourName: 'Test tour', slot: 'T1' }] }) });
    vi.stubGlobal('fetch', fetch);
    // Three attempts and the emails do not fit in the default 60 seconds.
    expect(cron.checkMissingCosts.opcion.timeoutSeconds).toBeGreaterThan(60);
    expect((await terminar(cron.checkMissingCosts())).error).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toBe('ana@example.com');
  });
});
