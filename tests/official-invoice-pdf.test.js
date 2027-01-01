const fs = require('node:fs');
const path = require('node:path');
const { loadRealModule } = require('./helpers/load-real-module');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function load(call) {
  const httpsCallable = jest.fn(() => call);
  const module = loadRealModule('public/js/official-invoice-pdf.js', {
    overrides: { 'firebase/functions': { getFunctions: () => ({}), httpsCallable } }
  });
  return { ...module, httpsCallable };
}

describe('downloadOfficialInvoice', () => {
  let downloads;

  beforeEach(() => {
    downloads = [];
    URL.createObjectURL = jest.fn((blob) => {
      downloads.push({ blob });
      return 'blob:invoice';
    });
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      Object.assign(downloads[0], { href: this.href, name: this.download });
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('asks the server for the invoice and saves the PDF it returns', async () => {
    const call = jest.fn(async () => ({ data: { base64: btoa('%PDF-1.4'), fileName: 'factura.pdf' } }));
    const { downloadOfficialInvoice, httpsCallable } = load(call);

    await downloadOfficialInvoice('inv-1');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'getOfficialInvoicePdf');
    expect(call).toHaveBeenCalledWith({ invoiceId: 'inv-1' });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ href: 'blob:invoice', name: 'factura.pdf' });
    expect(downloads[0].blob.type).toBe('application/pdf');
    expect(downloads[0].blob.size).toBe(8);
  });

  it('lets the screen show the error and downloads nothing when the server refuses', async () => {
    const { downloadOfficialInvoice } = load(jest.fn(async () => { throw new Error('No autorizado'); }));

    await expect(downloadOfficialInvoice('inv-1')).rejects.toThrow('No autorizado');
    expect(downloads).toHaveLength(0);
  });
});

// Invoices are private in Drive, so a direct link would leave guides without access.
it.each(['public/js/guide-invoices.js', 'public/js/manager-invoices.js'])(
  '%s does not link to Drive',
  (file) => {
    expect(read(file)).not.toContain('drive.google.com');
  }
);
