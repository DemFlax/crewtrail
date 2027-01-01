const fs = require('fs');
const path = require('path');
const Module = require('module');

const functionsMock = require('../__mocks__/firebase-functions');

const ACCOUNTING_EMAIL = 'accounting@example.test';
const axiosPost = vi.fn();
const sendEmail = vi.fn();
let invoice;

function loadGuideInvoices() {
  const filename = path.resolve(__dirname, '../src/guide-invoices.js');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  const doc = {
    get: async () => ({ exists: true, data: () => ({ ...invoice }) }),
    update: async (changes) => Object.assign(invoice, changes)
  };
  const overrides = {
    axios: { post: axiosPost },
    './vendor-costs': { sendEmail, getEmailTemplate: (html) => html, calculateSalary: vi.fn() },
    './push-notifications': { sendPushToGuide: vi.fn() },
    'firebase-functions': { logger: functionsMock.logger },
    'firebase-functions/v2/https': { onCall: functionsMock.onCall, HttpsError: functionsMock.HttpsError },
    'firebase-functions/v2/scheduler': { onSchedule: functionsMock.onSchedule },
    'firebase-functions/params': { defineSecret: (name) => ({ value: () => `test-${name}` }) },
    'firebase-admin/firestore': {
      getFirestore: () => ({ collection: () => ({ doc: () => doc }) }),
      FieldValue: { serverTimestamp: () => 'now', increment: (n) => n }
    }
  };
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => overrides[request] ?? baseRequire(request);
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return testModule.exports;
}

process.env.ACCOUNTING_EMAIL = ACCOUNTING_EMAIL;
const { managerApproveInvoice, resendAccountingEmail } = loadGuideInvoices();
delete process.env.ACCOUNTING_EMAIL;

const call = (callable) => callable({ auth: { token: { role: 'manager' } }, data: { invoiceId: 'inv-1' } });
const accountingEmails = () =>
  sendEmail.mock.calls.map(([email]) => email).filter((email) => email.to === ACCOUNTING_EMAIL);

// Accounting may have no access to the private folder: the attachment is its only way to the invoice.
describe('accounting email with the guide invoice', () => {
  beforeEach(() => {
    invoice = {
      guideId: 'guide1', guideName: 'Ana Prueba', guideEmail: 'ana@example.test', guideDni: '00000000T',
      month: '2026-12', totalSalary: 320, officialInvoicePdfUrl: 'file-1'
    };
    sendEmail.mockReset().mockResolvedValue(true);
    axiosPost.mockReset().mockResolvedValue({ data: { base64: 'JVBERi0=', fileName: 'factura.pdf' } });
  });

  it.each([
    ['on approval', 'PENDING_MANAGER_VERIFICATION', managerApproveInvoice],
    ['when sent again', 'APPROVED', resendAccountingEmail]
  ])('attaches the PDF and does not link to Drive %s', async (_label, status, callable) => {
    invoice.status = status;

    await call(callable);

    expect(accountingEmails()).toHaveLength(1);
    expect(accountingEmails()[0].attachments).toEqual([{ content: 'JVBERi0=', filename: 'factura.pdf' }]);
    expect(accountingEmails()[0].html).not.toContain('drive.google.com');
    expect(invoice.accountingEmailSent).toBe(true);
  });

  it('approves but marks the email as not sent when the PDF cannot be attached', async () => {
    invoice.status = 'PENDING_MANAGER_VERIFICATION';
    axiosPost.mockRejectedValue(new Error('Drive down'));

    const result = await call(managerApproveInvoice);

    expect(accountingEmails()).toHaveLength(0);
    expect(invoice).toMatchObject({ status: 'APPROVED', accountingEmailSent: false });
    expect(result).toMatchObject({ success: true, accountingEmailSent: false });
    expect(result.warning).toMatch(/Reenviar/);
  });

  it('marks the email as not sent when the email provider rejects it on approval', async () => {
    invoice.status = 'PENDING_MANAGER_VERIFICATION';
    sendEmail.mockResolvedValue(false);

    await expect(call(managerApproveInvoice)).resolves.toMatchObject({ accountingEmailSent: false });
    expect(invoice.accountingEmailSent).toBe(false);
  });

  it('reports the failure when the email provider rejects it on resend', async () => {
    invoice.status = 'APPROVED';
    sendEmail.mockResolvedValue(false);

    await expect(call(resendAccountingEmail)).rejects.toMatchObject({ code: 'internal' });
    expect(invoice.accountingEmailSent).toBe(false);
  });
});
