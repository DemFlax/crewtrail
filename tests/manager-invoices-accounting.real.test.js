const fs = require('node:fs');
const path = require('node:path');
const { loadRealModule } = require('./helpers/load-real-module');
const { createFakeFirestore } = require('./helpers/fake-firestore');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'manager-invoices.html'), 'utf8');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function openScreen(invoice, approveResult) {
  document.documentElement.innerHTML = new DOMParser().parseFromString(html, 'text/html').documentElement.innerHTML;
  window.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  window.TourConfig = { DATOS: { franjas: [] } };
  const firestore = createFakeFirestore({
    'guide_invoices/inv-1': {
      guideId: 'guide1', guideName: 'Ana Prueba', month: '2026-12', totalSalary: 320, tours: [],
      officialInvoicePdfUrl: 'file-1', ...invoice
    }
  });
  const user = { getIdTokenResult: async () => ({ claims: { role: 'manager' } }) };
  loadRealModule('public/js/manager-invoices.js', {
    overrides: {
      './firebase-config.js': { auth: {}, db: firestore.db },
      './manager-menu.js': { initMenu: () => {} },
      './manager-i18n.js': { initManagerI18n: () => {}, t: (key) => key, syncLang: () => {} },
      './tour-config-loader.js': { loadTourConfig: async () => {} },
      './official-invoice-pdf.js': { downloadOfficialInvoice: jest.fn() },
      'firebase/firestore': { ...firestore.sdk, orderBy: () => ({ field: 'month', op: '>=', value: '' }) },
      'firebase/auth': { onAuthStateChanged: (_auth, callback) => callback(user), signOut: jest.fn() },
      'firebase/functions': {
        getFunctions: () => ({}),
        httpsCallable: () => async () => ({ data: approveResult })
      }
    }
  });
  await settle();
  await window.openEditModal('inv-1');
}

// Hidden by itself or by any of its containers inside the invoice window.
function isShown(element) {
  for (let node = element; node && node.id !== 'edit-modal'; node = node.parentElement) {
    if (node.classList.contains('hidden') || node.style.display === 'none') return false;
  }
  return Boolean(element);
}

describe('accounting email on the manager invoices screen', () => {
  it('lets the manager send the email again after opening an approved invoice directly', async () => {
    await openScreen({ status: 'APPROVED', accountingEmailSent: false });

    expect(isShown(document.getElementById('resend-accounting-btn'))).toBe(true);
  });

  it.each([
    ['warns that accounting did not get the invoice', false, 'approvedAccountingFailed'],
    ['confirms that accounting got the invoice', true, 'invoices.approveSuccess']
  ])('%s', async (_label, accountingEmailSent, message) => {
    await openScreen({ status: 'PENDING_MANAGER_VERIFICATION' }, { success: true, accountingEmailSent });

    document.getElementById('approve-invoice-btn').click();
    await settle();

    expect(document.getElementById('toast').textContent).toBe(message);
  });
});
