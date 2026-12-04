const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = require('../__mocks__/axios');

function restoreEnvVar(name, value) {
  if (typeof value === 'undefined') {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

function loadCommonJsModule(moduleRelativePath, { appendCode = '', overrides = {} } = {}) {
  const filename = path.resolve(__dirname, moduleRelativePath);
  const source = fs.readFileSync(filename, 'utf8') + (appendCode ? `\n${appendCode}\n` : '');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (Object.prototype.hasOwnProperty.call(overrides, request)) return overrides[request];
    return baseRequire(request);
  };
  testModule._compile(source, filename);
  return testModule.exports;
}

function createProxyAppsScriptModule() {
  return loadCommonJsModule('../src/proxy-appsscript.js', {
    overrides: {
      axios: axiosMock,
      'firebase-functions': { logger: functionsMock.logger },
      'firebase-functions/v1': {
        runWith: () => ({ https: { onCall: (handler) => handler } })
      },
      'firebase-functions/v2/https': { HttpsError: functionsMock.HttpsError },
      'firebase-admin/firestore': {
        getFirestore: adminMock.getFirestore,
        FieldValue: adminMock.FieldValue
      }
    }
  });
}

describe('proxy-appsscript secret sanitize', () => {
  const originalAppsScriptUrl = process.env.APPS_SCRIPT_URL;
  const originalAppsScriptApiKey = process.env.APPS_SCRIPT_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    axiosMock.post.mock.calls = [];
    restoreEnvVar('APPS_SCRIPT_URL', originalAppsScriptUrl);
    restoreEnvVar('APPS_SCRIPT_API_KEY', originalAppsScriptApiKey);
  });

  afterAll(() => {
    restoreEnvVar('APPS_SCRIPT_URL', originalAppsScriptUrl);
    restoreEnvVar('APPS_SCRIPT_API_KEY', originalAppsScriptApiKey);
  });

  it('sanitizes APPS_SCRIPT_URL and APPS_SCRIPT_API_KEY before axios.post', async () => {
    process.env.APPS_SCRIPT_URL = 'https://apps-script.test/exec\r\n';
    process.env.APPS_SCRIPT_API_KEY = 'test-api-key\r\n';
    axiosMock.post.mockImplementation(async () => ({ data: { success: true } }));
    const proxyModule = createProxyAppsScriptModule();

    await proxyModule.proxyWriteVendorCostsToSheet(
      { fecha: '2026-04-24', slot: 'T1', guideName: 'Guide Test', vendorsData: [] },
      { auth: { token: { role: 'guide' } } }
    );

    const [url, payload] = axiosMock.post.mock.calls[0];
    expect(url).toBe('https://apps-script.test/exec');
    expect(payload.apiKey).toBe('test-api-key');
    expect(url).not.toContain('\r');
    expect(url).not.toContain('\n');
    expect(payload.apiKey).not.toContain('\r');
    expect(payload.apiKey).not.toContain('\n');
  });
});
