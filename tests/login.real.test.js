const fs = require('fs');
const path = require('path');
const { loadModuleFromSource } = require('./helpers/load-real-module');

const loginHtml = fs.readFileSync(path.resolve(__dirname, '..', 'public/login.html'), 'utf8');
const loginModuleScript = [...loginHtml.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0][1];

function buildLoginDom() {
  document.body.innerHTML = `
    <button id="demo-login-manager" type="button"></button>
    <button id="demo-login-guide" type="button"></button>
    <form id="login-form">
      <input id="email" />
      <input id="password" />
      <button id="sign-in-submit" type="submit">Sign In</button>
    </form>
    <div id="error" class="hidden"></div>
  `;
}

function createLoginModule({ signInImpl } = {}) {
  const authModule = {
    signInWithEmailAndPassword: jest.fn(signInImpl)
  };
  const fakeLocation = {
    pathname: '/login.html',
    _href: 'http://localhost/login.html',
    get href() {
      return this._href;
    },
    set href(value) {
      this._href = value;
      this.pathname = new URL(value, 'http://localhost').pathname;
    }
  };
  const fakeWindow = {
    location: fakeLocation
  };

  loadModuleFromSource(loginModuleScript, path.resolve(__dirname, '../public/login.inline.test.js'), {
    overrides: {
      './js/firebase-config.js': {
        auth: { app: 'mock-auth' },
        firebaseReady: Promise.resolve()
      },
      'firebase/auth': authModule,
      'firebase/functions': {
        getFunctions: jest.fn(() => ({})),
        httpsCallable: jest.fn(() => jest.fn())
      }
    },
    browserGlobals: {
      window: fakeWindow,
      location: fakeLocation,
      document,
      localStorage: global.localStorage
    }
  });

  return { authModule, fakeLocation };
}

async function submitLoginForm({ email = 'guide@example.com', password = 'secret' } = {}) {
  await Promise.resolve(); // Wait for firebaseReady to attach the submit listener.
  document.getElementById('email').value = email;
  document.getElementById('password').value = password;
  const form = document.getElementById('login-form');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('login inline module', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    buildLoginDom();
    global.window = window;
    global.document = document;
    global.localStorage = window.localStorage;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    window.history.replaceState({}, '', '/login.html');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('login exitoso con rol manager redirige a manager.html', async () => {
    const { fakeLocation } = createLoginModule({
      signInImpl: async () => ({
        user: {
          getIdTokenResult: async () => ({
            claims: { role: 'manager' }
          })
        }
      })
    });

    await submitLoginForm();

    expect(fakeLocation.pathname).toBe('/manager.html');
  });

  test('login exitoso con rol guide redirige a guide.html', async () => {
    const { fakeLocation } = createLoginModule({
      signInImpl: async () => ({
        user: {
          getIdTokenResult: async () => ({
            claims: { role: 'guide' }
          })
        }
      })
    });

    await submitLoginForm();

    expect(fakeLocation.pathname).toBe('/guide.html');
  });

  test('si el rol no está configurado muestra el error correspondiente', async () => {
    createLoginModule({
      signInImpl: async () => ({
        user: {
          getIdTokenResult: async () => ({
            claims: {}
          })
        }
      })
    });

    await submitLoginForm();

    expect(document.getElementById('error').textContent).toBe('Role not configured');
    expect(document.getElementById('error').classList.contains('hidden')).toBe(false);
  });

  test('auth/too-many-requests muestra el mensaje apropiado', async () => {
    createLoginModule({
      signInImpl: async () => {
        const error = new Error('too many requests');
        error.code = 'auth/too-many-requests';
        throw error;
      }
    });

    await submitLoginForm();

    expect(document.getElementById('error').textContent).toBe('Too many attempts. Try again later');
  });

  test('credenciales incorrectas muestran el mensaje de error', async () => {
    createLoginModule({
      signInImpl: async () => {
        const error = new Error('invalid credentials');
        error.code = 'auth/invalid-credential';
        throw error;
      }
    });

    await submitLoginForm();

    expect(document.getElementById('error').textContent).toBe('Incorrect email or password');
  });
});
