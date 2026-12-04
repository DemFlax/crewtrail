const { loadRealModule } = require('./helpers/load-real-module');

const { classifyError, withRetry } = loadRealModule('public/js/retry-utils.js');

describe('classifyError', () => {
  let originalOnlineDescriptor;

  beforeEach(() => {
    originalOnlineDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  });

  afterEach(() => {
    if (originalOnlineDescriptor) {
      Object.defineProperty(navigator, 'onLine', originalOnlineDescriptor);
    } else {
      delete navigator.onLine;
    }
  });

  test('returns no-retry for null error', () => {
    expect(classifyError(null)).toBe('no-retry');
  });

  test('returns retry-transport when navigator is offline', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    expect(classifyError({ code: 'functions/permission-denied' })).toBe('retry-transport');
  });

  test('returns retry-transport for functions/unavailable', () => {
    expect(classifyError({ code: 'functions/unavailable' })).toBe('retry-transport');
  });

  test('returns retry-transport for functions/deadline-exceeded', () => {
    expect(classifyError({ code: 'functions/deadline-exceeded' })).toBe('retry-transport');
  });

  test('returns retry-transport for TypeError fetch message', () => {
    expect(classifyError({ name: 'TypeError', message: 'Failed to fetch' })).toBe('retry-transport');
  });

  test('returns retry-transport for Network request failed message', () => {
    expect(classifyError({ message: 'Network request failed' })).toBe('retry-transport');
  });

  test('returns retry-auth for functions/unauthenticated', () => {
    expect(classifyError({ code: 'functions/unauthenticated' })).toBe('retry-auth');
  });

  test('returns retry-auth for UNAUTHENTICATED message', () => {
    expect(classifyError({ message: 'request failed: UNAUTHENTICATED' })).toBe('retry-auth');
  });

  test('returns retry-server for functions/internal', () => {
    expect(classifyError({ code: 'functions/internal' })).toBe('retry-server');
  });

  test('returns no-retry for functions/permission-denied', () => {
    expect(classifyError({ code: 'functions/permission-denied' })).toBe('no-retry');
  });

  test('returns no-retry for permission-denied', () => {
    expect(classifyError({ code: 'permission-denied' })).toBe('no-retry');
  });

  test('returns no-retry for DUPLICATE_TICKET_IMAGE', () => {
    expect(classifyError({ code: 'DUPLICATE_TICKET_IMAGE' })).toBe('no-retry');
  });

  test('returns no-retry for TOUR_ALREADY_CLOSED', () => {
    expect(classifyError({ code: 'TOUR_ALREADY_CLOSED' })).toBe('no-retry');
  });

  test('returns no-retry when no known pattern matches', () => {
    expect(classifyError({ name: 'FirebaseError' })).toBe('no-retry');
  });
});

describe('withRetry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test('returns value on first attempt without retry callbacks', async () => {
    const fn = jest.fn(async () => 'ok');
    const onRetrying = jest.fn();

    await expect(withRetry(fn, { onRetrying })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onRetrying).not.toHaveBeenCalled();
  });

  test('retries once for transport error and succeeds on second attempt', async () => {
    const error = new TypeError('Failed to fetch');
    const fn = jest.fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce('ok');
    const onRetrying = jest.fn();

    const promise = withRetry(fn, { onRetrying });
    await Promise.resolve();
    expect(onRetrying).toHaveBeenCalledWith(1);

    await jest.advanceTimersByTimeAsync(1000);
    await expect(promise).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(onRetrying).toHaveBeenCalledTimes(1);
  });

  test('throws last error after exhausting transport retries', async () => {
    const error = new TypeError('Failed to fetch');
    const fn = jest.fn().mockRejectedValue(error);

    const promise = withRetry(fn, { maxTransport: 2, baseDelay: 1000 });
    const rejection = expect(promise).rejects.toBe(error);
    await jest.advanceTimersByTimeAsync(4000);

    await rejection;
    expect(fn).toHaveBeenCalledTimes(3);
  });

  test('does not retry for no-retry classification', async () => {
    const error = { code: 'functions/permission-denied', message: 'denied' };
    const fn = jest.fn().mockRejectedValue(error);

    await expect(withRetry(fn)).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('retries once for retry-server in phase 1', async () => {
    const error = { code: 'functions/internal', message: 'internal error' };
    const fn = jest.fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce('ok');

    const promise = withRetry(fn, { phase: '1' });
    await jest.advanceTimersByTimeAsync(2000);

    await expect(promise).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test('does not retry retry-server outside phase 1', async () => {
    const error = { code: 'functions/internal', message: 'internal error' };
    const fn = jest.fn().mockRejectedValue(error);

    await expect(withRetry(fn, { phase: '3' })).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('refreshes token and retries once for retry-auth in phase 1', async () => {
    const error = { code: 'functions/unauthenticated', message: 'unauthenticated' };
    const auth = {
      currentUser: {
        getIdToken: jest.fn(async () => 'token')
      }
    };
    const fn = jest.fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce('ok');

    await expect(withRetry(fn, { phase: '1', auth })).resolves.toBe('ok');
    expect(auth.currentUser.getIdToken).toHaveBeenCalledTimes(1);
    expect(auth.currentUser.getIdToken).toHaveBeenCalledWith(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test('does not retry retry-auth outside phase 1 to avoid duplicate writes', async () => {
    const error = { code: 'functions/unauthenticated', message: 'unauthenticated' };
    const auth = {
      currentUser: {
        getIdToken: jest.fn(async () => 'token')
      }
    };
    const fn = jest.fn().mockRejectedValue(error);

    await expect(withRetry(fn, { phase: '4', auth })).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(auth.currentUser.getIdToken).not.toHaveBeenCalled();
  });
});
