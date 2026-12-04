function mockFn(impl = () => undefined) {
  let currentImpl = impl;

  const fn = function (...args) {
    fn.mock.calls.push(args);
    return currentImpl(...args);
  };

  fn.mock = { calls: [] };
  fn.mockImplementation = (nextImpl) => {
    currentImpl = nextImpl;
    return fn;
  };
  fn.mockClear = () => {
    fn.mock.calls = [];
    return fn;
  };

  return fn;
}

function wrapTrigger(configOrHandler, maybeHandler) {
  if (typeof configOrHandler === 'function') {
    return configOrHandler;
  }

  return maybeHandler;
}

class HttpsError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'HttpsError';
    this.code = code;
    this.details = details;
  }
}

const logger = {
  info: mockFn(),
  warn: mockFn(),
  error: mockFn()
};

const https = {
  onCall: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler)),
  onRequest: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler)),
  HttpsError
};

const scheduler = {
  onSchedule: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler))
};

const tasks = {
  onTaskDispatched: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler))
};

const firestore = {
  onDocumentCreated: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler)),
  onDocumentUpdated: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler)),
  onDocumentDeleted: mockFn((configOrHandler, maybeHandler) => wrapTrigger(configOrHandler, maybeHandler))
};

module.exports = {
  logger,
  https,
  scheduler,
  tasks,
  firestore,
  onCall: https.onCall,
  onRequest: https.onRequest,
  onSchedule: scheduler.onSchedule,
  onTaskDispatched: tasks.onTaskDispatched,
  onDocumentCreated: firestore.onDocumentCreated,
  onDocumentUpdated: firestore.onDocumentUpdated,
  onDocumentDeleted: firestore.onDocumentDeleted,
  HttpsError,
  v2: {
    logger,
    https,
    scheduler,
    tasks,
    firestore
  }
};
