const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function loadDemoAuth({ seed, auth, messages, mailError }) {
  const filename = path.resolve(__dirname, '../src/demo-auth.js');
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const baseRequire = Module.createRequire(filename);
  testModule.require = (request) => {
    if (request === 'firebase-functions/v2/https') return {
      onCall: (_options, handler) => handler,
      HttpsError: class extends Error { constructor(code, message) { super(message); this.code = code; } }
    };
    if (request === 'firebase-admin/auth') return { getAuth: () => auth };
    if (request === 'firebase-admin/firestore') return { getFirestore: () => ({ collection: () => ({ add: async message => { if (mailError) throw mailError; messages.push(message); return { id: 'mail-1' }; } }) }) };
    if (request === 'node:fs') return {
      existsSync: () => (typeof seed === 'function' ? seed() : seed) !== null,
      readFileSync: () => JSON.stringify(typeof seed === 'function' ? seed() : seed)
    };
    if (request === './brand') return { getBrand: () => ({ name: 'Lantern Tours' }) };
    if (request === './shared') return { APP_URL: 'https://example.com' };
    return baseRequire(request);
  };
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  return testModule.exports;
}

test('demo roles create only their expected token claims', async () => {
  const messages = [];
  const auth = { createCustomToken: vi.fn(async uid => `token-${uid}`) };
  const { demoSignIn } = loadDemoAuth({ seed: null, auth, messages });
  expect(await demoSignIn({ data: { role: 'manager' } })).toEqual({ token: 'token-demo-manager' });
  expect(await demoSignIn({ data: { role: 'guide' } })).toEqual({ token: 'token-demo-guide-1' });
  expect(auth.createCustomToken.mock.calls).toEqual([
    ['demo-manager', { role: 'manager' }],
    ['demo-guide-1', { role: 'guide', guideId: 'demo-guide-1' }]
  ]);
  await expect(demoSignIn({ data: {} })).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(demoSignIn({ data: { role: 'admin' } })).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(auth.createCustomToken).toHaveBeenCalledTimes(2);
});

test('demoSignIn as guide uses the first valid guide of seed.json, skipping one with no id, a bad email, or a repeated id that was itself discarded', async () => {
  const messages = [];
  const auth = { createCustomToken: vi.fn(async uid => `token-${uid}`) };
  const seed = {
    manager: { id: 'demo-manager', email: 'manager@example.com' },
    guides: [
      { name: 'Guide Without Id', email: 'no-id@example.com' },
      { id: 'guide-bad-email', name: 'Bad Email Guide', email: 'bad@localhost' },
      // Same id as the valid row below, but discarded for a bad email: a
      // discarded row never counts as "the first" of a repeated id (seed.json
      // precedence table), so it must not block the valid row that follows.
      // If it did, demo-guide-2 would wrongly become the first valid guide.
      { id: 'demo-guide-1', name: 'Guide One Bad Email', email: 'bad@localhost' },
      { id: 'demo-guide-1', name: 'Guide One', email: 'guide-1@example.com' },
      { id: 'demo-guide-2', name: 'Guide Two', email: 'guide-2@example.com' }
    ]
  };
  const { demoSignIn } = loadDemoAuth({ seed, auth, messages });
  expect(await demoSignIn({ data: { role: 'guide' } })).toEqual({ token: 'token-demo-guide-1' });
  expect(auth.createCustomToken).toHaveBeenCalledWith('demo-guide-1', { role: 'guide', guideId: 'demo-guide-1' });
});

test('password reset writes a link; demo accounts are blocked before generating one', async () => {
  const messages = [];
  const auth = { generatePasswordResetLink: vi.fn(async () => 'https://example.com/reset?oobCode=abc') };
  const seed = { manager: { email: 'manager@example.com' }, guides: [{ email: 'guide@example.com' }, { email: 'second@example.com' }] };
  const { requestPasswordReset } = loadDemoAuth({ seed, auth, messages });
  await requestPasswordReset({ data: { email: 'visitor@example.com' } });
  expect(auth.generatePasswordResetLink).toHaveBeenCalledWith('visitor@example.com');
  expect(messages[0]).toMatchObject({ to: 'visitor@example.com', subject: 'Reset your Lantern Tours password' });
  expect(messages[0].text).toContain('oobCode=abc');
  for (const email of ['manager@example.com', 'GUIDE@example.com', 'second@example.com']) {
    await expect(requestPasswordReset({ data: { email } })).rejects.toThrow('Demo accounts cannot change their password.');
  }
  expect(auth.generatePasswordResetLink).toHaveBeenCalledTimes(1);
  expect(messages).toHaveLength(1);
});

test('seed is read for each request and missing or empty email has no side effects', async () => {
  let currentSeed = null;
  const messages = [];
  const auth = { generatePasswordResetLink: vi.fn(async () => 'https://example.com/reset?oobCode=abc') };
  const { requestPasswordReset } = loadDemoAuth({ seed: () => currentSeed, auth, messages });
  await expect(requestPasswordReset({ data: { email: '' } })).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
  await requestPasswordReset({ data: { email: 'manager@example.com' } });
  currentSeed = { manager: { email: 'manager@example.com' }, guides: [] };
  await expect(requestPasswordReset({ data: { email: 'manager@example.com' } }))
    .rejects.toThrow('Demo accounts cannot change their password.');
  expect(auth.generatePasswordResetLink).toHaveBeenCalledTimes(1);
  expect(messages).toHaveLength(1);
});

test('invitation resend points back to password setup', async () => {
  const messages = [];
  const auth = { generatePasswordResetLink: vi.fn(async () => 'https://example.com/reset?oobCode=abc') };
  const { requestPasswordReset } = loadDemoAuth({ seed: null, auth, messages });
  await requestPasswordReset({ data: { email: 'guide@example.com', invitation: true } });
  expect(messages[0].text).toContain('https://example.com/set-password.html?mode=resetPassword&oobCode=abc');
});

test('auth and inbox failures return HttpsError', async () => {
  const auth = { generatePasswordResetLink: vi.fn(async () => { throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' }); }) };
  const { requestPasswordReset } = loadDemoAuth({ seed: null, auth, messages: [] });
  await expect(requestPasswordReset({ data: { email: 'missing@example.com' } })).rejects.toMatchObject({ code: 'not-found' });
  auth.generatePasswordResetLink = vi.fn(async () => 'https://example.com/reset?oobCode=abc');
  const withMailError = loadDemoAuth({ seed: null, auth, messages: [], mailError: new Error('inbox unavailable') });
  await expect(withMailError.requestPasswordReset({ data: { email: 'visitor@example.com' } })).rejects.toMatchObject({ code: 'internal' });
});
