const fs = require('fs');
const path = require('path');
const Module = require('module');

function loadModule(caller) {
  const filename = path.resolve(__dirname, '../src/tour-email-guides.js');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  const onRequest = vi.fn((options, handler) => ({ options, handler }));
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => request === 'firebase-functions/v2/https'
    ? { onRequest } : baseRequire(request);
  const previous = process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT;
  try {
    if (caller === undefined) delete process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT;
    else process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT = caller;
    testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
    return testModule.exports;
  } finally {
    if (previous === undefined) delete process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT;
    else process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT = previous;
  }
}

function response() {
  return { set: vi.fn().mockReturnThis(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
}

describe('Firestore profiles for tour emails', () => {
  const serviceAccounts = [
    'apps-script@example.com',
    '123456789-compute@example.com',
    'project@example.com'
  ];
  const exampleAccountPattern = /^[a-z0-9][a-z0-9._-]*@example\.com$/;
  it('keeps the function private when no caller is configured', () => {
    expect(loadModule().getTourEmailGuides.options).toMatchObject({ invoker: 'private', cors: false });
  });

  it.each(serviceAccounts)('restricts invocation to the configured service account: %s', (caller) => {
    expect(loadModule().invocationOptions(caller, exampleAccountPattern).invoker).toEqual([caller]);
  });

  it.each(['allUsers', 'allAuthenticatedUsers', `serviceAccount:${serviceAccounts[0]}`])
    ('rejects unsafe or invalid invoker configuration: %s', (caller) => {
      expect(() => loadModule().invocationOptions(caller, exampleAccountPattern)).toThrow('must be a service account email');
    });

  it('rejects an ordinary example address with the production validator', () => {
    expect(() => loadModule('manager@example.com')).toThrow('must be a service account email');
  });

  it('projects email contact fields without serializing identity, address or banking data', async () => {
    const get = vi.fn(async () => ({ docs: [{
      id: 'guide-1',
      data: () => ({ nombre: ' Guide Test ', email: ' GUIDE@EXAMPLE.COM ', estado: 'inactivo',
        dni: 'private-id', cuenta_bancaria: 'private-bank', telefono: ' +34 600 000 000 ', direccion: 'private-address' })
    }] }));
    const select = vi.fn(() => ({ get }));
    const collection = vi.fn(() => ({ select }));
    const handler = loadModule().createTourEmailGuidesHandler({ getDb: () => ({ collection }) });
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(collection).toHaveBeenCalledWith('guides');
    expect(select).toHaveBeenCalledWith('nombre', 'email', 'estado', 'telefono');
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ guides: [{ guideId: 'guide-1', name: 'Guide Test', email: 'guide@example.com', status: 'inactivo', phone: '+34 600 000 000' }] });
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('private-');
  });

  it('reads registrations, edits, deactivations and reactivations afresh', async () => {
    const rows = [];
    const get = vi.fn(async () => ({ docs: rows.map((row) => ({ id: row.id, data: () => row })) }));
    const handler = loadModule().createTourEmailGuidesHandler({
      getDb: () => ({ collection: () => ({ select: () => ({ get }) }) })
    });
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.json).toHaveBeenLastCalledWith({ guides: [] });
    rows.push({ id: 'new-guide', nombre: 'New Guide', email: 'new@example.com', estado: 'activo' });
    await handler({ method: 'GET' }, res);
    expect(res.json.mock.lastCall[0].guides[0].name).toBe('New Guide');
    rows[0].nombre = 'Corrected Guide';
    rows[0].estado = 'inactivo';
    rows[0].telefono = '+34 600 000 001';
    await handler({ method: 'GET' }, res);
    expect(res.json.mock.lastCall[0].guides[0]).toMatchObject({ name: 'Corrected Guide', status: 'inactivo', phone: '+34 600 000 001' });
    rows[0].estado = 'activo';
    await handler({ method: 'GET' }, res);
    expect(res.json.mock.lastCall[0].guides[0].status).toBe('activo');
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('does not invent a name or active status for incomplete profiles', async () => {
    const handler = loadModule().createTourEmailGuidesHandler({
      getDb: () => ({ collection: () => ({ select: () => ({ get: async () => ({
        docs: [{ id: 'incomplete', data: () => ({ email: 'incomplete@example.com' }) }]
      }) }) }) })
    });
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.json.mock.lastCall[0].guides[0]).toMatchObject({ name: '', status: '', phone: '' });
  });

  it('rejects writes without accessing Firestore', async () => {
    const getDb = vi.fn();
    const handler = loadModule().createTourEmailGuidesHandler({ getDb });
    const res = response();
    await handler({ method: 'POST' }, res);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(res.set).toHaveBeenCalledWith('Allow', 'GET');
    expect(getDb).not.toHaveBeenCalled();
  });

  it('returns a retryable error without leaking error details or returning an empty directory', async () => {
    const log = { error: vi.fn() };
    const handler = loadModule().createTourEmailGuidesHandler({ getDb() { throw new Error('private-profile-content'); }, log });
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: 'GUIDE_PROFILES_UNAVAILABLE' });
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('private-profile-content');
  });
});
