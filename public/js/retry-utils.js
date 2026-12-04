const NON_RETRY_CODES = new Set([
  'functions/permission-denied',
  'functions/failed-precondition',
  'functions/invalid-argument',
  'functions/not-found',
  'functions/already-exists',
  'permission-denied',
  'failed-precondition',
  'invalid-argument',
  'not-found',
  'already-exists'
]);

const BUSINESS_NO_RETRY_CODES = new Set([
  'DUPLICATE_TICKET_IMAGE',
  'DUPLICATE_TICKET_IMAGE_CROSS_SHIFT',
  'TOUR_ALREADY_CLOSED'
]);

function classifyError(error) {
  if (error == null) return 'no-retry';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'retry-transport';
  }

  const code = String(error.code || '');
  const message = String(error.message || '');

  if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded') {
    return 'retry-transport';
  }

  if (error.name === 'TypeError' && message.toLowerCase().includes('fetch')) {
    return 'retry-transport';
  }

  if (message.includes('Failed to fetch') || message.includes('Network request failed')) {
    return 'retry-transport';
  }

  if (code === 'functions/unauthenticated') return 'retry-auth';
  if (message.toUpperCase().includes('UNAUTHENTICATED')) return 'retry-auth';
  if (code === 'functions/internal') return 'retry-server';
  if (NON_RETRY_CODES.has(code)) return 'no-retry';
  if (BUSINESS_NO_RETRY_CODES.has(code)) return 'no-retry';
  return 'no-retry';
}

async function refreshAuthToken(authInstance) {
  const currentUser = authInstance?.currentUser;
  if (!currentUser || typeof currentUser.getIdToken !== 'function') {
    throw new Error('No authenticated user available for token refresh');
  }

  await currentUser.getIdToken(true);
}

function callOnRetrying(onRetrying, attemptNumber) {
  if (typeof onRetrying === 'function') {
    onRetrying(attemptNumber);
  }
}

function getTransportDelay(baseDelay, attemptNumber) {
  const delays = [baseDelay, baseDelay * 3];
  const index = Math.min(attemptNumber - 1, delays.length - 1);
  return delays[index];
}

function sleep(delayMs) {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

async function retryTransport(fn, initialError, { onRetrying, maxTransport, baseDelay }) {
  let lastError = initialError;

  for (let attempt = 1; attempt <= maxTransport; attempt += 1) {
    callOnRetrying(onRetrying, attempt);
    await sleep(getTransportDelay(baseDelay, attempt));

    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (classifyError(error) !== 'retry-transport') {
        throw error;
      }
    }
  }

  throw lastError;
}

async function retryAuth(fn, originalError, { auth, onRetrying }) {
  try {
    await refreshAuthToken(auth);
  } catch (_error) {
    throw originalError;
  }

  callOnRetrying(onRetrying, 1);
  return fn();
}

async function retryServerPhaseOne(fn, onRetrying) {
  callOnRetrying(onRetrying, 1);
  await sleep(2000);
  return fn();
}

async function withRetry(fn, {
  phase,
  auth,
  onRetrying,
  maxTransport = 2,
  baseDelay = 1000
} = {}) {
  try {
    return await fn();
  } catch (error) {
    const classification = classifyError(error);

    if (classification === 'retry-transport') {
      return retryTransport(fn, error, { onRetrying, maxTransport, baseDelay });
    }

    if (classification === 'retry-auth' && phase === '1') {
      return retryAuth(fn, error, { auth, onRetrying });
    }

    if (classification === 'retry-server' && phase === '1') {
      return retryServerPhaseOne(fn, onRetrying);
    }

    throw error;
  }
}

export { classifyError, withRetry, refreshAuthToken };
