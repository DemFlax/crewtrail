const { webcrypto } = require('crypto');
const { loadRealModule } = require('./helpers/load-real-module');

// Note: the filtering helper is internal to tour-details.js.
// We cover it through the observable submit flow instead of refactoring production code.

function dataUrlFor(text) {
  return `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`;
}

function buildTourDetailsDom() {
  document.head.innerHTML = '';
  document.body.innerHTML = `
    <div id="loadingState" class="hidden"><span></span></div>
    <div id="errorState" class="hidden"></div>
    <div id="guestsList"></div>
    <div id="vendorsAccordion"></div>
    <div id="vendorCostsBody"></div>
    <div id="vendorCostsChevron"></div>
    <form id="vendorCostsForm">
      <input id="numPaxInput" />
      <textarea id="postTourFeedback"></textarea>
      <button type="submit">Guardar Costes</button>
    </form>
  `;
}

function createCallableMocks() {
  const callableMocks = {
    proxyValidateTour: jest.fn(async () => ({ data: {} })),
    proxyGetAssignedToursForGuide: jest.fn(async () => ({ data: { assignments: [] } })),
    proxyGetEventDetails: jest.fn(async () => ({ data: {} })),
    proxyUploadSingleVendorTicket: jest.fn(async (payload) => {
      const vendor = JSON.parse(payload.vendorData);
      return {
        data: {
          vendorId: vendor.vendorId,
          vendorName: vendor.vendorName,
          importe: vendor.importe,
          driveUrl: `https://drive.test/${vendor.vendorId}`,
          driveFileId: `file-${vendor.vendorId}`
        }
      };
    }),
    proxyCheckTicketHashes: jest.fn(async () => ({
      data: {
        existingDocId: null,
        existingVendorIds: [],
        duplicates: []
      }
    })),
    proxyWriteVendorCostsToSheet: jest.fn(async () => ({ data: {} })),
    appendVendorCosts: jest.fn(async () => ({ data: {} }))
  };

  return callableMocks;
}

function createTourDetailsModule() {
  const firestoreMocks = {
    collection: jest.fn((_db, ...segments) => ({ path: segments.join('/') })),
    addDoc: jest.fn(async () => ({ id: 'vendor-cost-doc-1' })),
    serverTimestamp: jest.fn(() => 'server-ts'),
    getDocs: jest.fn(async () => ({ empty: true, docs: [], forEach: () => {} })),
    query: jest.fn((...args) => ({ type: 'query', args })),
    where: jest.fn((...args) => ({ type: 'where', args })),
    doc: jest.fn((_db, ...segments) => ({ path: segments.join('/') })),
    getDoc: jest.fn(async () => ({
      exists: () => true,
      data: () => ({ estado: 'activo', nombre: 'Guide Name', email: 'guide@example.com' })
    }))
  };

  const authMocks = {
    onAuthStateChanged: jest.fn(() => jest.fn())
  };

  const callableMocks = createCallableMocks();
  const functionsMocks = {
    getFunctions: jest.fn(() => ({ app: 'functions' })),
    httpsCallable: jest.fn((_instance, name) => callableMocks[name])
  };

  const module = loadRealModule('public/js/tour-details.js', {
    appendCode: `
      export const __test = {
        handleVendorCostsSubmit,
        renderVendorCostsForm,
        setVendorCards: (value) => { vendorCards = value; },
        getVendorCards: () => vendorCards,
        setVendorsList: (value) => { vendorsList = value; },
        setAllTours: (value) => { allTours = value; },
        setCurrentTourIndex: (value) => { currentTourIndex = value; },
        setCurrentUser: (value) => { currentUser = value; },
        setGuideId: (value) => { guideId = value; },
        resetUiState: () => {
          uploadedFileNames = new Set();
          currentOpenCard = null;
        }
      };
    `,
    browserGlobals: {
      crypto: webcrypto,
      atob: (input) => Buffer.from(input, 'base64').toString('binary'),
      btoa: (input) => Buffer.from(input, 'binary').toString('base64')
    },
    overrides: {
      './firebase-config.js': {
        auth: { app: 'mock-auth' },
        db: { app: 'mock-db' }
      },
      'firebase/auth': authMocks,
      'firebase/firestore': firestoreMocks,
      'firebase/functions': functionsMocks,
      './retry-utils.js': {
        withRetry: async (fn, _opts) => await fn(),
        classifyError: () => 'no-retry',
        refreshAuthToken: async () => {}
      }
    }
  });

  return {
    module,
    firestoreMocks,
    authMocks,
    functionsMocks,
    callableMocks
  };
}

function createBaseState(module) {
  module.__test.resetUiState();
  module.__test.setGuideId('guide-1');
  module.__test.setCurrentUser({
    displayName: 'Guide Name',
    email: 'guide@example.com'
  });
  module.__test.setAllTours([
    {
      fecha: '2026-03-01',
      slot: 'T1',
      startTime: '10:00',
      tourName: 'Tapas Tour'
    }
  ]);
  module.__test.setCurrentTourIndex(0);
  module.__test.setVendorsList([
    { id: 'v1', nombre: 'Vendor 1' },
    { id: 'v2', nombre: 'Vendor 2' },
    { id: 'v3', nombre: 'Vendor 3' }
  ]);
}

function setFormValues({ pax = '8', feedback = '' } = {}) {
  document.getElementById('numPaxInput').value = pax;
  document.getElementById('postTourFeedback').value = feedback;
}

function setVendorCards(module, cards) {
  module.__test.setVendorCards(cards);
}

async function submitVendorCosts(module, { fecha = '2026-03-01', slot = 'T1' } = {}) {
  const form = document.getElementById('vendorCostsForm');
  const event = {
    preventDefault: jest.fn(),
    target: form
  };

  await module.__test.handleVendorCostsSubmit(event, fecha, slot);
  return event;
}

describe('tour-details real module', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
    jest.clearAllMocks();
    buildTourDetailsDom();
    global.window = window;
    global.document = document;
    global.localStorage = window.localStorage;
    global.crypto = webcrypto;
    global.atob = global.atob || ((input) => Buffer.from(input, 'base64').toString('binary'));
    localStorage.clear();
    window.history.replaceState({}, '', '/tour-details.html');
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('filtra vendors ya registrados y solo sube los vendors nuevos cuando existe existingDocId', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '10', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' },
      v2: { amount: '20', compressedBase64: dataUrlFor('ticket-v2'), photoPreview: '', photoName: 'v2.jpg' },
      v3: { amount: '30', compressedBase64: dataUrlFor('ticket-v3'), photoPreview: '', photoName: 'v3.jpg' }
    });
    callableMocks.proxyCheckTicketHashes
      .mockResolvedValueOnce({
        data: {
          existingDocId: 'existing-doc-1',
          existingVendorIds: ['v1', 'v2'],
          duplicates: []
        }
      })
      .mockResolvedValueOnce({
        data: {
          existingDocId: 'existing-doc-1',
          existingVendorIds: ['v1', 'v2'],
          duplicates: []
        }
      });

    await submitVendorCosts(module);

    expect(callableMocks.proxyUploadSingleVendorTicket).toHaveBeenCalledTimes(1);
    expect(JSON.parse(callableMocks.proxyUploadSingleVendorTicket.mock.calls[0][0].vendorData).vendorId).toBe('v3');
    expect(callableMocks.appendVendorCosts).toHaveBeenCalledWith({
      existingDocId: 'existing-doc-1',
      vendors: [
        {
          vendorId: 'v3',
          vendorName: 'Vendor 3',
          importe: 30,
          ticketUrl: 'https://drive.test/v3',
          driveFileId: 'file-v3'
        }
      ]
    });
    expect(firestoreMocks.addDoc).not.toHaveBeenCalled();
  });

  test('si todos los vendors ya estaban registrados muestra mensaje informativo y detiene el flujo', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '10', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' },
      v2: { amount: '20', compressedBase64: dataUrlFor('ticket-v2'), photoPreview: '', photoName: 'v2.jpg' }
    });
    callableMocks.proxyCheckTicketHashes.mockResolvedValueOnce({
      data: {
        existingDocId: 'existing-doc-1',
        existingVendorIds: ['v1', 'v2'],
        duplicates: []
      }
    });

    await submitVendorCosts(module);

    expect(document.body.textContent).toContain('All selected vendors were already registered. There are no new vendors to save.');
    expect(callableMocks.proxyUploadSingleVendorTicket).not.toHaveBeenCalled();
    expect(callableMocks.appendVendorCosts).not.toHaveBeenCalled();
    expect(firestoreMocks.addDoc).not.toHaveBeenCalled();
  });

  test('si existingDocId es null no filtra vendors y todos pasan al upload', async () => {
    const { module, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '10', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' },
      v2: { amount: '20', compressedBase64: dataUrlFor('ticket-v2'), photoPreview: '', photoName: 'v2.jpg' }
    });
    callableMocks.proxyCheckTicketHashes.mockResolvedValueOnce({
      data: {
        existingDocId: null,
        existingVendorIds: [],
        duplicates: []
      }
    });

    await submitVendorCosts(module);

    expect(callableMocks.proxyUploadSingleVendorTicket).toHaveBeenCalledTimes(2);
    expect(callableMocks.proxyUploadSingleVendorTicket.mock.calls.map((call) => JSON.parse(call[0].vendorData).vendorId))
      .toEqual(['v1', 'v2']);
  });

  test('vendor con importe mayor que 0 y foto presente pasa validación y guarda correctamente', async () => {
    const { module, firestoreMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8', feedback: 'Todo bien' });
    setVendorCards(module, {
      v1: { amount: '14.5', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' }
    });

    await submitVendorCosts(module);

    expect(firestoreMocks.addDoc).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Costs saved successfully');
  });

  test('vendor con importe 0 se excluye silenciosamente del envío', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '0', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' },
      v2: { amount: '15', compressedBase64: dataUrlFor('ticket-v2'), photoPreview: '', photoName: 'v2.jpg' }
    });

    await submitVendorCosts(module);

    expect(callableMocks.proxyUploadSingleVendorTicket).toHaveBeenCalledTimes(1);
    expect(JSON.parse(callableMocks.proxyUploadSingleVendorTicket.mock.calls[0][0].vendorData).vendorId).toBe('v2');
    const savedDoc = firestoreMocks.addDoc.mock.calls[0][1];
    expect(savedDoc.vendors).toEqual([
      {
        vendorId: 'v2',
        vendorName: 'Vendor 2',
        importe: 15,
        ticketUrl: 'https://drive.test/v2',
        driveFileId: 'file-v2'
      }
    ]);
  });

  test('vendor con importe mayor que 0 pero sin foto produce error de validación', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '12', compressedBase64: null, photoPreview: '', photoName: '' }
    });

    await submitVendorCosts(module);

    expect(document.body.textContent).toContain('Vendor 1: ticket photo missing');
    expect(callableMocks.proxyCheckTicketHashes).not.toHaveBeenCalled();
    expect(callableMocks.proxyUploadSingleVendorTicket).not.toHaveBeenCalled();
    expect(firestoreMocks.addDoc).not.toHaveBeenCalled();
  });

  test('cuando existingDocId es null usa addDoc con la estructura correcta de vendor_costs', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '6', feedback: 'Buen servicio' });
    setVendorCards(module, {
      v1: { amount: '10.5', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' }
    });
    callableMocks.proxyCheckTicketHashes.mockResolvedValueOnce({
      data: {
        existingDocId: null,
        existingVendorIds: [],
        duplicates: []
      }
    });

    await submitVendorCosts(module);

    expect(callableMocks.appendVendorCosts).not.toHaveBeenCalled();
    expect(firestoreMocks.addDoc).toHaveBeenCalledTimes(1);
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      { path: 'vendor_costs' },
      expect.objectContaining({
        shiftId: '2026-03-01_T1',
        guideId: 'guide-1',
        guideName: 'Guide Name',
        fecha: '2026-03-01',
        slot: 'T1',
        tourDescription: 'Tapas Tour',
        numPax: 6,
        totalVendors: 10.5,
        postTourFeedback: 'Buen servicio',
        salarioCalculado: 0,
        editedByManager: false,
        editHistory: [],
        createdAt: 'server-ts',
        updatedAt: 'server-ts'
      })
    );
  });

  test('cuando existingDocId está presente usa appendVendorCostsFn y no addDoc', async () => {
    const { module, firestoreMocks, callableMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v3: { amount: '25', compressedBase64: dataUrlFor('ticket-v3'), photoPreview: '', photoName: 'v3.jpg' }
    });
    module.__test.setVendorsList([{ id: 'v3', nombre: 'Vendor 3' }]);
    callableMocks.proxyCheckTicketHashes.mockResolvedValueOnce({
      data: {
        existingDocId: 'existing-doc-9',
        existingVendorIds: [],
        duplicates: []
      }
    });

    await submitVendorCosts(module);

    expect(callableMocks.appendVendorCosts).toHaveBeenCalledWith({
      existingDocId: 'existing-doc-9',
      vendors: [
        {
          vendorId: 'v3',
          vendorName: 'Vendor 3',
          importe: 25,
          ticketUrl: 'https://drive.test/v3',
          driveFileId: 'file-v3'
        }
      ]
    });
    expect(firestoreMocks.addDoc).not.toHaveBeenCalled();
  });

  test('un guía del grupo ve sus 18 pax y no puede escribir los 53 del evento', async () => {
    const { module, firestoreMocks } = createTourDetailsModule();
    module.__test.setGuideId('guide-1');
    module.__test.setAllTours([{ eventId: 'big-tour' }]);
    module.__test.setCurrentTourIndex(0);
    for (const id of ['vendorCostsSection', 'vendorCostsHeader']) {
      const element = document.createElement('div'); element.id = id; document.body.appendChild(element);
    }
    firestoreMocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({
      estado: 'ASIGNADO', eventId: 'big-tour', groupTour: true, groupPax: 18, groupTotalPax: 53
    }) });
    await module.__test.renderVendorCostsForm('2026-11-12', 'T1', [{ pax: 53 }]);
    expect(document.getElementById('numPaxInput').value).toBe('18');
    expect(document.getElementById('numPaxInput').readOnly).toBe(true);
    expect(document.getElementById('group-pax-notice').textContent).toContain('event total: 53');
  });

  test('los pax de un subgrupo anterior no se aplican a otro evento', async () => {
    const { module, firestoreMocks } = createTourDetailsModule();
    module.__test.setGuideId('guide-1');
    module.__test.setAllTours([{ eventId: 'different-tour' }]);
    module.__test.setCurrentTourIndex(0);
    for (const id of ['vendorCostsSection', 'vendorCostsHeader']) {
      const element = document.createElement('div'); element.id = id; document.body.appendChild(element);
    }
    firestoreMocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({
      estado: 'ASIGNADO', eventId: 'big-tour', groupTour: true, groupPax: 18, groupTotalPax: 53
    }) });
    await module.__test.renderVendorCostsForm('2026-11-12', 'T1', [{ pax: 5 }]);
    expect(document.getElementById('numPaxInput').value).toBe('5');
    expect(document.getElementById('numPaxInput').readOnly).toBe(false);
    expect(document.getElementById('group-pax-notice')).toBeNull();
  });

  test('calcula totalVendors con importes decimales y lo guarda redondeado a 2 decimales', async () => {
    const { module, firestoreMocks } = createTourDetailsModule();
    createBaseState(module);
    setFormValues({ pax: '8' });
    setVendorCards(module, {
      v1: { amount: '10.12', compressedBase64: dataUrlFor('ticket-v1'), photoPreview: '', photoName: 'v1.jpg' },
      v2: { amount: '20.13', compressedBase64: dataUrlFor('ticket-v2'), photoPreview: '', photoName: 'v2.jpg' }
    });

    await submitVendorCosts(module);

    expect(firestoreMocks.addDoc).toHaveBeenCalledTimes(1);
    expect(firestoreMocks.addDoc.mock.calls[0][1].totalVendors).toBe(30.25);
  });
});
