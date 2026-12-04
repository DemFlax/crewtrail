const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');

function loadProxy() {
  const filename = path.resolve(__dirname, '../functions/src/proxy-appsscript.js');
  const calls = [];
  const axios = {
    get: jest.fn(async url => { calls.push({ method: 'GET', url }); return { data: { success: true, marker: 'response' } }; }),
    post: jest.fn(async (url, body) => { calls.push({ method: 'POST', url, body }); return { data: { success: true, marker: 'response' } }; })
  };
  const direct = jest.fn(async (action, data) => { calls.push({ method: 'action', action, data }); return { success: true, marker: 'response' }; });
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const loaded = new Module(filename, module);
  const original = Module.createRequire(filename);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded.require = name => {
    if (name === 'axios') return axios;
    if (name === 'firebase-functions/v1') return { runWith: () => ({ https: { onCall: handler => handler } }) };
    if (name === 'firebase-functions/v2/https') return { HttpsError };
    if (name === 'firebase-functions') return { logger: { info() {}, warn() {}, error() {} } };
    if (name === 'firebase-admin/firestore') return { getFirestore: () => ({}), FieldValue: {} };
    if (name === './shared') return { callAppsScript: direct, sanitizeSecret: value => value };
    return original(name);
  };
  loaded._compile(`const process = { env: { APPS_SCRIPT_URL: 'https://example.com/script', APPS_SCRIPT_API_KEY: 'invented-key' } };\n${fs.readFileSync(filename, 'utf8')}`, filename);
  return { proxy: loaded.exports, calls, axios, direct };
}

function loadGuideInvoices() {
  const filename = path.resolve(__dirname, '../functions/src/guide-invoices.js');
  const calls = [];
  const fetchCalls = [];
  const axios = {
    post: jest.fn(async (url, body, config) => {
      calls.push({ method: 'POST', url, body, config });
      if (body?.action === 'downloadGuideInvoice') {
        return { data: { success: true, base64: 'fake-base64-content', mimeType: 'application/pdf' } };
      }
      return { data: { success: true, fileId: 'drive-file-123', fileName: 'factura.pdf', fileUrl: 'https://example.com/file' } };
    })
  };
  const mockFetch = jest.fn(async (url, opts) => {
    fetchCalls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      text: async () => JSON.stringify({ success: true, fileId: 'drive-file-123' })
    };
  });
  process.__injectedFetch = mockFetch;
  global.fetch = mockFetch;
  globalThis.fetch = mockFetch;
  if (typeof window !== 'undefined') window.fetch = mockFetch;

  const systemDebugLogs = new Map();
  const db = {
    collection: jest.fn(name => ({
      doc: jest.fn(id => ({
        id,
        path: `${name}/${id}`,
        set: jest.fn(async data => { systemDebugLogs.set(id, { ...systemDebugLogs.get(id), ...data }); }),
        update: jest.fn(async data => { systemDebugLogs.set(id, { ...systemDebugLogs.get(id), ...data }); })
      }))
    }))
  };
  const loaded = new Module(filename, module);
  const original = Module.createRequire(filename);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded.require = name => {
    if (name === 'axios') return axios;
    if (name === 'firebase-functions/v2/https') return { onCall: (_opts, h) => h, HttpsError: class extends Error {} };
    if (name === 'firebase-functions/v2/scheduler') return { onSchedule: (_opts, h) => h };
    if (name === 'firebase-functions') return { logger: { info() {}, warn() {}, error() {} } };
    if (name === 'firebase-functions/params') return { defineSecret: name => ({ value: () => name === 'APPS_SCRIPT_URL' ? 'https://example.com/script' : 'invented-key' }) };
    if (name === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'timestamp' } };
    if (name === './shared') return { APP_URL: '', MANAGER_EMAIL: '' };
    if (name === './vendor-costs') return { sendEmail: async () => {}, getEmailTemplate: h => h, calculateSalary: async () => 0 };
    if (name === './push-notifications') return { sendPushToGuide: async () => {} };
    return original(name);
  };
  const wrapper = vm.runInThisContext(`(function (exports, require, module, __filename, __dirname, fetch) {\n${fs.readFileSync(filename, 'utf8')}\n})`, filename);
  wrapper.call(loaded.exports, loaded.exports, loaded.require.bind(loaded), loaded, filename, path.dirname(filename), mockFetch);
  return {
    uploadToGoogleDrive: loaded.exports.__private.uploadToGoogleDrive,
    downloadFromGoogleDrive: loaded.exports.__private.downloadFromGoogleDrive,
    deleteFromGoogleDrive: loaded.exports.__private.deleteFromGoogleDrive,
    calls,
    axios,
    fetchMock: mockFetch,
    fetchCalls,
    systemDebugLogs
  };
}

const manager = { auth: { token: { role: 'manager' } } };
const dates = { startDate: '2026-10-01', endDate: '2026-10-31' };

test.each([
  ['proxyValidateTour', { fecha: '2026-10-12', slot: 'T1' }, null, { fecha: '2026-10-12', slot: 'T1' }],
  ['proxyGetEventDetails', { eventId: 'event-example' }, 'getEventDetails', { eventId: 'event-example' }],
  ['proxyGetAssignedTours', dates, 'getAssignedTours', dates],
  ['proxyGetUnassignedTours', { ...dates, debug: true }, 'getUnassignedTours', { ...dates, debug: '1' }],
  ['proxyGetGuideAssignmentCount', dates, 'getGuideAssignmentCount', dates],
  ['proxyGetAssignedToursForGuide', { ...dates, guideEmail: 'guide@example.com' }, 'getAssignedTours', { ...dates, guideEmail: 'guide@example.com' }],
  ['proxyGetVendorCosts', { vendorName: 'Invented Vendor', ...dates }, 'getVendorCosts', { vendorName: 'Invented Vendor', ...dates }]
])('%s preserves its GET contract and forwards results and errors', async (name, input, endpoint, parameters) => {
  const { proxy, calls, axios } = loadProxy();
  expect(await proxy[name](input, manager)).toMatchObject({ success: true, marker: 'response' });
  const request = new URL(calls[0].url);
  expect(calls[0].method).toBe('GET');
  expect(request.searchParams.get('apiKey')).toBe('invented-key');
  if (endpoint) expect(request.searchParams.get('endpoint')).toBe(endpoint);
  else expect(request.searchParams.has('endpoint')).toBe(false);
  for (const [key, value] of Object.entries(parameters)) {
    expect(request.searchParams.get(key)).toBe(value);
  }
  axios.get.mockResolvedValueOnce({ data: { error: true, message: 'Invalid API key' } });
  await expect(proxy[name](input, manager)).rejects.toMatchObject({ code: 'internal' });
});

test.each([
  ['proxyAddGuideToEvent', 'addGuideToEvent'],
  ['proxyRemoveGuideFromEvent', 'removeGuideFromEvent']
])('%s preserves its action contract', async (name, action) => {
  const { proxy, direct } = loadProxy();
  const input = { eventId: 'event-example', guideEmail: 'guide@example.com' };
  expect(await proxy[name](input, manager)).toMatchObject({ marker: 'response' });
  expect(direct).toHaveBeenCalledWith(action, input);
  direct.mockRejectedValueOnce(new Error('Invalid API key'));
  await expect(proxy[name](input, manager)).rejects.toMatchObject({ code: 'internal' });
});

test('writeVendorCostsToSheet preserves its POST payload and response handling', async () => {
  const { proxy, calls, axios } = loadProxy();
  const input = { fecha: '2026-10-12', slot: 'T1', guideName: 'Ariadna Sol', numPax: 4, vendorsData: [{ vendorId: 'invented' }] };
  expect(await proxy.proxyWriteVendorCostsToSheet(input, manager)).toMatchObject({ marker: 'response' });
  expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://example.com/script', body: {
    endpoint: 'writeVendorCostsToSheet', apiKey: 'invented-key', fecha: input.fecha,
    slot: input.slot, guideName: input.guideName, numPax: 4,
    vendorsData: JSON.stringify(input.vendorsData)
  } });
  axios.post.mockResolvedValueOnce({ data: { error: true, message: 'Invalid API key' } });
  await expect(proxy.proxyWriteVendorCostsToSheet(input, manager)).rejects.toMatchObject({ code: 'internal' });
});

test('uploadSingleVendorTicket preserves its POST payload and response handling', async () => {
  const { proxy, calls, axios } = loadProxy();
  const guide = { auth: { token: { role: 'guide', guideId: 'guide-one' } } };
  const input = { shiftId: '2026-10-12_T1', monthFolder: '2026-10',
    existingDocId: 'invented-document', vendorData: { vendorId: 'invented-vendor' } };
  expect(await proxy.proxyUploadSingleVendorTicket(input, guide)).toMatchObject({ marker: 'response' });
  expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://example.com/script', body: {
    endpoint: 'uploadSingleVendorTicket', apiKey: 'invented-key',
    shiftId: input.shiftId, monthFolder: input.monthFolder,
    vendorData: JSON.stringify(input.vendorData)
  } });
  axios.post.mockResolvedValueOnce({ data: { error: true, message: 'Invalid API key' } });
  await expect(proxy.proxyUploadSingleVendorTicket(input, guide)).rejects.toMatchObject({ code: 'internal' });
});

test('uploadGuideInvoice preserves its POST payload and response handling', async () => {
  const { uploadToGoogleDrive, calls, axios } = loadGuideInvoices();
  const input = {
    guideId: 'guide-one',
    guideName: 'Ariadna Sol',
    month: '2026-10',
    invoiceNumber: 'INV-2026-10',
    pdfBase64: 'JVBERi0xLjQK'
  };
  const result = await uploadToGoogleDrive(input);
  expect(result).toMatchObject({
    fileId: 'drive-file-123',
    fileName: 'factura.pdf',
    fileUrl: 'https://example.com/file'
  });
  expect(calls[0]).toMatchObject({
    method: 'POST',
    url: 'https://example.com/script',
    body: {
      action: 'uploadGuideInvoice',
      apiKey: 'invented-key',
      guideId: input.guideId,
      guideName: input.guideName,
      month: input.month,
      invoiceNumber: input.invoiceNumber,
      pdfBase64: input.pdfBase64
    }
  });
  axios.post.mockResolvedValueOnce({ data: { success: false, error: 'Invalid API key' } });
  await expect(uploadToGoogleDrive(input)).rejects.toThrow('Invalid API key');
});

test('downloadGuideInvoice preserves its POST payload and response handling', async () => {
  const { downloadFromGoogleDrive, calls, axios } = loadGuideInvoices();
  const fileId = 'drive-file-download-123';

  const result = await downloadFromGoogleDrive(fileId);
  expect(result).toMatchObject({ success: true, base64: 'fake-base64-content' });
  expect(calls[0]).toMatchObject({
    method: 'POST',
    url: 'https://example.com/script',
    body: {
      action: 'downloadGuideInvoice',
      apiKey: 'invented-key',
      fileId
    },
    config: {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      timeout: 15000
    }
  });

  axios.post.mockResolvedValueOnce({
    data: { error: true, message: 'Drive download failed' }
  });
  await expect(downloadFromGoogleDrive(fileId)).rejects.toThrow('Drive download failed');
});

test('deleteGuideInvoice preserves its POST payload via fetch without apiKey and response handling', async () => {
  const { deleteFromGoogleDrive, fetchCalls, fetchMock } = loadGuideInvoices();
  const fileId = 'drive-file-delete-123';

  const result = await deleteFromGoogleDrive(fileId);
  expect(result).toMatchObject({ success: true, fileId: 'drive-file-123' });
  expect(fetchCalls[0].url).toBe('https://example.com/script');
  expect(fetchCalls[0].opts).toMatchObject({
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }
  });
  const payload = JSON.parse(fetchCalls[0].opts.body);
  expect(payload).toEqual({
    action: 'deleteGuideInvoice',
    fileId
  });
  expect(payload.apiKey).toBeUndefined();

  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    headers: new Map(),
    text: async () => JSON.stringify({ error: true, message: 'File deletion failed' })
  });
  await expect(deleteFromGoogleDrive(fileId)).rejects.toThrow('File deletion failed');

  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 500,
    headers: new Map(),
    text: async () => JSON.stringify({ message: 'Internal Server Error' })
  });
  await expect(deleteFromGoogleDrive(fileId)).rejects.toThrow('Internal Server Error');
});
