const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = require('../__mocks__/axios');

const APPS_SCRIPT_URL = 'https://script.example.test/macros/s/deployment-id/exec';
const APPS_SCRIPT_API_KEY = 'apps-script-test-key';
const secretValues = { APPS_SCRIPT_URL, APPS_SCRIPT_API_KEY };

function loadCommonJsModule(moduleRelativePath, { overrides = {} } = {}) {
  const filename = path.resolve(__dirname, moduleRelativePath);
  const source = fs.readFileSync(filename, 'utf8');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);

  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (Object.prototype.hasOwnProperty.call(overrides, request)) {
      return overrides[request];
    }
    return baseRequire(request);
  };

  testModule._compile(source, filename);
  return testModule.exports;
}

const guideInvoicesModule = loadCommonJsModule('../src/guide-invoices.js', {
  overrides: {
    axios: axiosMock,
    './vendor-costs': {
      sendEmail: vi.fn(async () => true),
      getEmailTemplate: (html) => html,
      calculateSalary: vi.fn(async () => 0)
    },
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v2/https': {
      onCall: functionsMock.onCall,
      onRequest: functionsMock.onRequest,
      HttpsError: functionsMock.HttpsError
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: functionsMock.onSchedule
    },
    'firebase-functions/params': {
      defineSecret: (name) => ({
        value: () => secretValues[name] ?? 'test-secret'
      })
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue
    },
    './push-notifications': {
      sendPushToGuide: vi.fn(() => Promise.resolve())
    }
  }
});

const deleteFromGoogleDrive = guideInvoicesModule.__private.deleteFromGoogleDrive;

function allLoggedText() {
  return JSON.stringify([
    ...functionsMock.logger.info.mock.calls,
    ...functionsMock.logger.warn.mock.calls,
    ...functionsMock.logger.error.mock.calls
  ]);
}

function mockFetchResponse({ ok = true, status = 200, body }) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status,
    headers: new Map([['content-type', 'application/json']]),
    text: async () => body
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('deleteFromGoogleDrive', () => {
  beforeEach(() => {
    adminMock.resetFirebaseAdminMock();
    adminMock.getFirestore.mockClear();
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    secretValues.APPS_SCRIPT_URL = APPS_SCRIPT_URL;
    secretValues.APPS_SCRIPT_API_KEY = APPS_SCRIPT_API_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks Apps Script to delete the file with the API key, without touching Firestore or logging secrets', async () => {
    const fetchMock = mockFetchResponse({ body: JSON.stringify({ success: true }) });

    const result = await deleteFromGoogleDrive('file-123');

    expect(result).toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(APPS_SCRIPT_URL);
    expect(JSON.parse(options.body)).toEqual({
      action: 'deleteGuideInvoice',
      apiKey: APPS_SCRIPT_API_KEY,
      fileId: 'file-123'
    });
    expect(adminMock.getFirestore.mock.calls).toHaveLength(0);
    expect(allLoggedText()).toContain('file-123');
    expect(allLoggedText()).not.toContain(APPS_SCRIPT_URL);
    expect(allLoggedText()).not.toContain(APPS_SCRIPT_API_KEY);
  });

  it('throws the Apps Script error without touching Firestore or logging the URL', async () => {
    mockFetchResponse({ body: JSON.stringify({ success: false, error: 'Drive unavailable' }) });

    await expect(deleteFromGoogleDrive('file-123')).rejects.toThrow('Drive unavailable');

    expect(adminMock.getFirestore.mock.calls).toHaveLength(0);
    expect(functionsMock.logger.error.mock.calls).toHaveLength(1);
    expect(allLoggedText()).not.toContain(APPS_SCRIPT_URL);
  });

  it('throws when Apps Script rejects the API key, without logging it', async () => {
    mockFetchResponse({
      body: JSON.stringify({ success: false, error: 'Invalid API key', code: 'UNAUTHORIZED' })
    });

    await expect(deleteFromGoogleDrive('file-123')).rejects.toThrow('Invalid API key');

    expect(allLoggedText()).not.toContain(APPS_SCRIPT_API_KEY);
  });

  it('fails before calling Apps Script when APPS_SCRIPT_URL is empty', async () => {
    const fetchMock = mockFetchResponse({ body: '{}' });
    secretValues.APPS_SCRIPT_URL = '';

    await expect(deleteFromGoogleDrive('file-123')).rejects.toThrow('APPS_SCRIPT_URL not configured');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(adminMock.getFirestore.mock.calls).toHaveLength(0);
  });
});
