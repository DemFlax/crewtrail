const { pickSimulatedBooking } = require('../src/demo-simulate');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

// A fixed seed, independent of functions/demo-data/seed.json (T-12), so this
// test keeps checking simulateBooking's own logic regardless of its content.
const TEST_SEED = JSON.stringify({ tours: [{ id: 'demo-mosaic-walk', title: 'Mosaic Walk' }] });

function loadCallable({ callAppsScript = async () => ({ success: true }) } = {}) {
  const saved = new Map();
  const calls = [];
  const mails = [];
  const db = {
    collection: name => ({ doc: id => {
      const key = `${name}/${id}`;
      return {
        path: key,
        update: async data => saved.set(key, { ...saved.get(key), ...data })
      };
    } }),
    runTransaction: async callback => {
      const changes = [];
      const tx = {
        get: async ref => ({ exists: saved.has(ref.path), data: () => saved.get(ref.path) }),
        set: (ref, data) => changes.push(() => saved.set(ref.path, data)),
        create: (ref, data) => changes.push(() => saved.set(ref.path, data)),
        delete: ref => changes.push(() => saved.delete(ref.path))
      };
      const result = await callback(tx);
      changes.forEach(change => change());
      return result;
    }
  };
  const filename = path.resolve(__dirname, '../src/demo-simulate.js');
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const baseRequire = Module.createRequire(filename);
  testModule.require = request => {
    if (request === 'firebase-functions/v2/https') return {
      onCall: (_options, handler) => handler,
      HttpsError: class extends Error { constructor(code, message) { super(message); this.code = code; } }
    };
    if (request === 'firebase-admin/firestore') return { getFirestore: () => db };
    if (request === 'node:crypto') return { randomBytes: () => Buffer.alloc(16, 1) };
    if (request === 'node:fs') return { readFileSync: () => TEST_SEED };
    if (request === 'node:path') return path;
    if (request === './bookeo-rate-limiting') return { SLOT_TIMES: { MAÑANA: '12:00', T1: '17:15', T2: '18:15', T3: '19:15' } };
    if (request === './shared') return { callAppsScript: async (...args) => {
      calls.push(args);
      return callAppsScript(...args);
    } };
    if (request === './demo-mail') return { writeBookingEmails: async (_db, booking) => { mails.push(booking); } };
    return baseRequire(request);
  };
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return { simulateBooking: testModule.exports.simulateBooking, saved, calls, mails };
}

// Loads the real shared.js createCallAppsScript with a fake axios, so an
// explicit Apps Script error (error: true) is thrown with appsScriptError
// marked, and a thrown axios failure (timeout/network) is thrown without it,
// exactly like production (functions/src/shared.js:44-49).
function loadRealCallAppsScript(axiosDouble) {
  const filename = path.resolve(__dirname, '../src/shared.js');
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const baseRequire = Module.createRequire(filename);
  testModule.require = request => (request === 'axios' ? axiosDouble : baseRequire(request));
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return testModule.exports.createCallAppsScript({
    getUrl: () => 'https://example.com/script', getApiKey: () => 'invented-key'
  });
}

// Each step is either { data } (axios resolves with that response body) or
// { throws } (axios rejects, as it does on a timeout or a cut connection).
function fakeAxios(steps) {
  let call = 0;
  const post = async () => {
    const step = steps[Math.min(call, steps.length - 1)];
    call += 1;
    if (step.throws) throw new Error(step.throws);
    return { data: step.data };
  };
  const get = async () => { throw new Error('unexpected GET'); };
  return { post, get };
}

describe('pickSimulatedBooking', () => {
  const seed = { tours: [{ id: 'mosaic', title: 'Mosaic Walk' }, { id: 'canal', title: 'Canal Walk' }] };

  it('uses Madrid calendar days across New Year and keeps the allowed bounds', () => {
    const now = new Date('2031-12-31T23:30:00Z'); // 1 January in Madrid
    const earliest = pickSimulatedBooking(seed, now, () => 0);
    const latest = pickSimulatedBooking(seed, now, () => 0.999999);
    expect(earliest).toEqual({ tour: 'Mosaic Walk', date: '2032-01-02', time: '12:00', pax: 2 });
    expect(latest).toEqual({ tour: 'Canal Walk', date: '2032-01-15', time: '19:15', pax: 12 });
  });

  it('repeats the same result for the same random sequence', () => {
    const draws = [0.42, 0.17, 0.83, 0.61];
    const select = () => { let i = 0; return pickSimulatedBooking(seed, 1933852800000, () => draws[i++]); };
    expect(select()).toEqual(select());
  });

  it('never picks a discarded tour (no title, an invalid id, or a repeated id)', () => {
    const seedWithDiscards = {
      tours: [
        { title: 'No Id Walk' },
        { id: 'bad/id', title: 'Bad Id Walk' },
        { id: 'no-title' },
        { id: 'canal', title: 'Canal Walk' },
        { id: 'canal', title: 'Duplicate Canal Walk' }
      ]
    };
    for (let draw = 0; draw < 1; draw += 0.1) {
      const booking = pickSimulatedBooking(seedWithDiscards, new Date('2031-06-01T10:00:00Z'), () => draw);
      expect(booking.tour).toBe('Canal Walk');
    }
  });
});

describe('simulateBooking', () => {
  const manager = { auth: { uid: 'manager-1', token: { role: 'manager' } } };

  it('requires a manager, confirms one calendar event, and returns an existing booking by ID', async () => {
    const { simulateBooking, saved, calls, mails } = loadCallable();
    await expect(simulateBooking({ auth: { token: { role: 'guide' } } }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(saved.size).toBe(0);
    const result = await simulateBooking(manager);
    expect(result).toMatchObject({ tour: 'Mosaic Walk' });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('createDemoBooking');
    expect(calls[0][1]).toMatchObject({ ...result, bookingId: '01010101010101010101010101010101' });
    expect(saved.get('demo_bookings/01010101010101010101010101010101').status).toBe('confirmed');
    expect(mails).toHaveLength(1);
    expect(await simulateBooking(manager)).toEqual(result);
    expect(calls).toHaveLength(1);
    expect(mails).toHaveLength(1);
  });

  it('releases the limit and pending booking when an explicit calendar error is returned, without retrying', async () => {
    const callAppsScript = loadRealCallAppsScript(
      fakeAxios([{ data: { error: true, message: 'Invalid demo booking' } }])
    );
    const { simulateBooking, saved, calls, mails } = loadCallable({ callAppsScript });
    await expect(simulateBooking(manager)).rejects.toMatchObject({ code: 'internal' });
    expect(calls).toHaveLength(1);
    expect(saved.has('demo_bookings/01010101010101010101010101010101')).toBe(false);
    expect(saved.get('demo_meta/simulate').timestamps).toEqual([]);
    expect(mails).toHaveLength(0);
  });

  it('releases the limit and pending booking when the response is { success: false } without error, without retrying', async () => {
    const callAppsScript = loadRealCallAppsScript(
      fakeAxios([{ data: { success: false } }])
    );
    const { simulateBooking, saved, calls, mails } = loadCallable({ callAppsScript });
    await expect(simulateBooking(manager)).rejects.toMatchObject({ code: 'internal' });
    expect(calls).toHaveLength(1);
    expect(saved.has('demo_bookings/01010101010101010101010101010101')).toBe(false);
    expect(saved.get('demo_meta/simulate').timestamps).toEqual([]);
    expect(mails).toHaveLength(0);
  });

  it('releases the limit and pending booking when the response is a non-JSON 200 page, without retrying', async () => {
    const callAppsScript = loadRealCallAppsScript(
      fakeAxios([{ data: '<html><body>Sign in with Google</body></html>' }])
    );
    const { simulateBooking, saved, calls, mails } = loadCallable({ callAppsScript });
    await expect(simulateBooking(manager)).rejects.toMatchObject({ code: 'internal' });
    expect(calls).toHaveLength(1);
    expect(saved.has('demo_bookings/01010101010101010101010101010101')).toBe(false);
    expect(saved.get('demo_meta/simulate').timestamps).toEqual([]);
    expect(mails).toHaveLength(0);
  });

  it('retries once with the same bookingId after an ambiguous failure and confirms if the retry succeeds', async () => {
    const callAppsScript = loadRealCallAppsScript(
      fakeAxios([{ throws: 'timeout of 15000ms exceeded' }, { data: { success: true } }])
    );
    const { simulateBooking, saved, calls, mails } = loadCallable({ callAppsScript });
    const result = await simulateBooking(manager);
    expect(calls).toHaveLength(2);
    expect(calls[0][1].bookingId).toBe(calls[1][1].bookingId);
    expect(result).toMatchObject({ tour: 'Mosaic Walk' });
    expect(saved.get('demo_bookings/01010101010101010101010101010101').status).toBe('confirmed');
    expect(mails).toHaveLength(1);
  });

  it('releases the limit and pending booking if the retry after an ambiguous failure also fails', async () => {
    const callAppsScript = loadRealCallAppsScript(
      fakeAxios([{ throws: 'timeout of 15000ms exceeded' }])
    );
    const { simulateBooking, saved, calls, mails } = loadCallable({ callAppsScript });
    await expect(simulateBooking(manager)).rejects.toMatchObject({ code: 'internal' });
    expect(calls).toHaveLength(2);
    expect(saved.has('demo_bookings/01010101010101010101010101010101')).toBe(false);
    expect(saved.get('demo_meta/simulate').timestamps).toEqual([]);
    expect(mails).toHaveLength(0);
  });
});

describe('createCallAppsScript (shared.js) error marking', () => {
  it('marks an explicit Apps Script error (error: true) but not a thrown axios failure', async () => {
    const explicitErrorCall = loadRealCallAppsScript(
      fakeAxios([{ data: { error: true, message: 'Invalid demo booking' } }])
    );
    await expect(explicitErrorCall('createDemoBooking', {}))
      .rejects.toMatchObject({ message: 'Invalid demo booking', appsScriptError: true });

    const timeoutCall = loadRealCallAppsScript(fakeAxios([{ throws: 'timeout of 15000ms exceeded' }]));
    let ambiguousError;
    try {
      await timeoutCall('createDemoBooking', {});
    } catch (error) {
      ambiguousError = error;
    }
    expect(ambiguousError.message).toBe('timeout of 15000ms exceeded');
    expect(ambiguousError.appsScriptError).toBeUndefined();
  });
});

test('the Apps Script proxy sends createDemoBooking to doPost with the demo key', async () => {
  const filename = path.resolve(__dirname, '../src/shared.js');
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const baseRequire = Module.createRequire(filename);
  const post = vi.fn(async () => ({ data: { success: true } }));
  const get = vi.fn();
  testModule.require = request => request === 'axios' ? { post, get } : baseRequire(request);
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  const call = testModule.exports.createCallAppsScript({
    getUrl: () => 'https://example.com/script', getApiKey: () => 'invented-key'
  });
  await call('createDemoBooking', { tour: 'Mosaic Walk', date: '2031-06-12', time: '12:00', pax: 2,
    bookingId: 'abcdef0123456789abcdef0123456789' });
  expect(post).toHaveBeenCalledWith('https://example.com/script', {
    action: 'createDemoBooking', apiKey: 'invented-key', tour: 'Mosaic Walk',
    date: '2031-06-12', time: '12:00', pax: 2, bookingId: 'abcdef0123456789abcdef0123456789'
  }, { headers: { 'Content-Type': 'application/json' } });
  expect(get).not.toHaveBeenCalled();
});
