const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../Código.js'), 'utf8');

// Who hangs from whom in Drive: file -> month -> year -> invoices folder.
const PARENTS = {
  'file-123': ['2026-12'],
  '2026-12': ['2026'],
  2026: ['invoices-folder'],
  'ticket-1': ['tickets-folder'],
  'loose-file': undefined
};

function loadAppsScript({ storedKey = 'test-key' } = {}) {
  const context = {
    Logger: { log: vi.fn() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => storedKey }) },
    Utilities: { base64Encode: () => 'base64-bytes' },
    Drive: {
      Files: {
        get: vi.fn((fileId, options) => (options.alt === 'media'
          ? { getBytes: () => [1, 2, 3] }
          : { parents: PARENTS[fileId], id: fileId, name: 'invoice.pdf', mimeType: 'application/pdf' }))
      }
    },
    ContentService: { MimeType: { JSON: 'application/json' } }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.checkRateLimit_ = () => true;
  context.driveTrashFile_ = vi.fn();
  context.demoId_ = () => 'invoices-folder';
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

  it.each([['in another folder', 'ticket-1'], ['without a folder', 'loose-file']])(
    'does not return a file %s, even with the API key',
    (_label, fileId) => {
      const context = loadAppsScript();

      const body = post(context, { action: 'downloadGuideInvoice', apiKey: 'test-key', fileId });

      expect(body).toEqual({ error: true, message: 'File is outside the invoices folder' });
      expect(context.Drive.Files.get).not.toHaveBeenCalledWith(fileId, { alt: 'media' });
    }
  );

  it('keeps returning the file when the API key matches', () => {
    const context = loadAppsScript();

    const body = post(context, { action: 'downloadGuideInvoice', apiKey: 'test-key', fileId: 'file-123' });

    expect(body).toEqual({ base64: 'base64-bytes', mimeType: 'application/pdf', fileName: 'invoice.pdf' });
    expect(context.Drive.Files.get).toHaveBeenCalledWith('file-123', { fields: 'id,name,mimeType' });
  });
});

describe('Apps Script uploadGuideInvoice', () => {
  it('keeps the uploaded invoice private', () => {
    const context = loadAppsScript();
    context.Drive.Permissions = { create: vi.fn() };
    context.getOrCreateInvoicesMonthFolder = () => '2026-12';
    context.driveUploadFile_ = () => ({ id: 'new-file', name: 'invoice.pdf' });
    context.Utilities.base64Decode = () => [1, 2, 3];

    const body = post(context, {
      action: 'uploadGuideInvoice', apiKey: 'test-key', guideId: 'guide1', month: '2026-12', pdfBase64: 'AQID'
    });

    expect(body).toMatchObject({ success: true, fileId: 'new-file' });
    expect(context.Drive.Permissions.create).not.toHaveBeenCalled();
  });
});
