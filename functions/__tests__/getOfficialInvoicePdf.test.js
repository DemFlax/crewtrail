const fs = require('fs');
const path = require('path');
const Module = require('module');

const functionsMock = require('../__mocks__/firebase-functions');

const DRIVE_FILE = { base64: 'JVBERi0=', mimeType: 'application/pdf', fileName: 'ANA_PRUEBA_2026-12_FACTURA.pdf' };

let invoices;
const axiosPost = vi.fn();

function loadGuideInvoices() {
  const filename = path.resolve(__dirname, '../src/guide-invoices.js');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  const overrides = {
    axios: { post: axiosPost },
    './vendor-costs': { sendEmail: vi.fn(), getEmailTemplate: (html) => html, calculateSalary: vi.fn() },
    './push-notifications': { sendPushToGuide: vi.fn() },
    'firebase-functions': { logger: functionsMock.logger },
    'firebase-functions/v2/https': { onCall: functionsMock.onCall, HttpsError: functionsMock.HttpsError },
    'firebase-functions/v2/scheduler': { onSchedule: functionsMock.onSchedule },
    'firebase-functions/params': { defineSecret: (name) => ({ value: () => `test-${name}` }) },
    'firebase-admin/firestore': {
      getFirestore: () => ({
        collection: (name) => ({
          doc: (id) => ({
            get: async () => {
              const data = name === 'guide_invoices' ? invoices[id] : undefined;
              return { exists: data !== undefined, data: () => data };
            }
          })
        })
      }),
      FieldValue: {}
    }
  };
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => overrides[request] ?? baseRequire(request);
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return testModule.exports;
}

const { getOfficialInvoicePdf } = loadGuideInvoices();

const manager = { token: { role: 'manager' } };
const guide = (guideId) => ({ token: { role: 'guide', guideId } });
const open = (auth, data = { invoiceId: 'inv-1' }) => getOfficialInvoicePdf({ auth, data });

describe('getOfficialInvoicePdf', () => {
  beforeEach(() => {
    invoices = { 'inv-1': { guideId: 'guide1', status: 'APPROVED', officialInvoicePdfUrl: 'file-1' } };
    axiosPost.mockReset().mockResolvedValue({ data: DRIVE_FILE });
  });

  it.each([
    ['the guide who owns the invoice', guide('guide1')],
    ['the manager', manager]
  ])('returns the PDF to %s', async (_label, auth) => {
    await expect(open(auth)).resolves.toEqual({ base64: DRIVE_FILE.base64, fileName: DRIVE_FILE.fileName });
    expect(axiosPost.mock.calls[0][1]).toMatchObject({ action: 'downloadGuideInvoice', fileId: 'file-1' });
  });

  it.each([
    ['another guide', guide('guide2'), 'permission-denied'],
    ['a guide without a guideId', guide(undefined), 'permission-denied'],
    ['a user without a role', { token: {} }, 'permission-denied'],
    ['someone who is not signed in', null, 'unauthenticated']
  ])('rejects %s without asking Drive for the file', async (_label, auth, code) => {
    await expect(open(auth)).rejects.toMatchObject({ code });
    expect(axiosPost).not.toHaveBeenCalled();
  });

  it('does not match a guide without guideId against an invoice without guideId', async () => {
    invoices['inv-1'] = { officialInvoicePdfUrl: 'file-1' };
    await expect(open(guide(undefined))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(axiosPost).not.toHaveBeenCalled();
  });

  it('ignores a file chosen by the client', async () => {
    await open(guide('guide1'), { invoiceId: 'inv-1', fileId: 'someone-else' });
    expect(axiosPost.mock.calls[0][1].fileId).toBe('file-1');
  });

  it.each([
    ['invoiceFileUrl', 'https://drive.google.com/file/d/old-file/view'],
    ['pdfDriveId', 'old-file']
  ])('opens older invoices that keep the file in %s', async (field, value) => {
    invoices['inv-1'] = { guideId: 'guide1', [field]: value };
    await open(guide('guide1'));
    expect(axiosPost.mock.calls[0][1].fileId).toBe('old-file');
  });

  it.each([
    ['the invoiceId is missing', {}, 'invalid-argument'],
    ['the invoiceId is not text', { invoiceId: { a: 1 } }, 'invalid-argument'],
    ['the invoice does not exist', { invoiceId: 'nope' }, 'not-found']
  ])('explains the error when %s', async (_label, data, code) => {
    await expect(open(manager, data)).rejects.toMatchObject({ code });
  });

  it('explains that the invoice has no PDF', async () => {
    invoices['inv-1'] = { guideId: 'guide1' };
    await expect(open(manager)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('fails instead of returning an empty PDF when Apps Script answers with a web page', async () => {
    axiosPost.mockResolvedValue({ data: '<html>Google error</html>' });
    await expect(open(manager)).rejects.toMatchObject({ code: 'internal' });
  });

  it('fails, without exposing internal details, when Drive does not return the file', async () => {
    axiosPost.mockResolvedValue({ data: { error: true, message: 'internal-drive-detail' } });
    const error = await open(manager).catch((e) => e);
    expect(error.code).toBe('internal');
    expect(error.message).not.toContain('internal-drive-detail');
  });
});
