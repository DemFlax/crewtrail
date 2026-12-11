const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../Código.js'), 'utf8');

function loadAppsScript({ storedKey = 'test-key' } = {}) {
  const context = {
    Logger: { log: vi.fn() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => storedKey }) },
    Utilities: { base64Encode: () => 'base64-bytes' },
    Drive: {
      Files: {
        get: vi.fn((fileId, options) => (options.alt === 'media'
          ? { getBytes: () => [1, 2, 3] }
          : { id: fileId, name: 'invoice.pdf', mimeType: 'application/pdf' }))
      }
    },
    ContentService: { MimeType: { JSON: 'application/json' } }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.checkRateLimit_ = () => true;
  context.driveTrashFile_ = vi.fn();
  context.buildResponse = data => ({ text: JSON.stringify(data) });
  return context;
}

function post(context, body) {
  const response = context.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(response.text);
}

describe('Apps Script deleteGuideInvoice API key', () => {
  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['wrong', 'wrong-key']
  ])('rejects the request when the API key is %s, without trashing the file', (_label, apiKey) => {
    const context = loadAppsScript();

    const body = post(context, { action: 'deleteGuideInvoice', apiKey, fileId: 'file-123' });

    expect(body).toEqual({ success: false, error: 'Invalid API key', code: 'UNAUTHORIZED' });
    expect(context.driveTrashFile_).not.toHaveBeenCalled();
  });

  it('rejects an empty API key when the script property is not configured', () => {
    const context = loadAppsScript({ storedKey: null });

    const body = post(context, { action: 'deleteGuideInvoice', apiKey: '', fileId: 'file-123' });

    expect(body.code).toBe('UNAUTHORIZED');
    expect(context.driveTrashFile_).not.toHaveBeenCalled();
  });

  it('trashes the file when the API key matches', () => {
    const context = loadAppsScript();

    const body = post(context, { action: 'deleteGuideInvoice', apiKey: 'test-key', fileId: 'file-123' });

    expect(body).toEqual({ success: true, message: 'Archivo eliminado correctamente' });
    expect(context.driveTrashFile_).toHaveBeenCalledWith('file-123');
  });
});

describe('Apps Script downloadGuideInvoice API key', () => {
  it('rejects an empty API key when the script property is not configured', () => {
    const context = loadAppsScript({ storedKey: null });

    const body = post(context, { action: 'downloadGuideInvoice', apiKey: '', fileId: 'file-123' });

    expect(body).toEqual({ error: true, message: 'Unauthorized' });
    expect(context.Drive.Files.get).not.toHaveBeenCalled();
  });

  it('keeps returning the file when the API key matches', () => {
    const context = loadAppsScript();

    const body = post(context, { action: 'downloadGuideInvoice', apiKey: 'test-key', fileId: 'file-123' });

    expect(body).toEqual({ base64: 'base64-bytes', mimeType: 'application/pdf', fileName: 'invoice.pdf' });
    expect(context.Drive.Files.get).toHaveBeenCalledWith('file-123', { fields: 'id,name,mimeType' });
  });
});
