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
  fn.mockResolvedValue = (value) => {
    currentImpl = () => Promise.resolve(value);
    return fn;
  };
  fn.mockClear = () => {
    fn.mock.calls = [];
    return fn;
  };

  return fn;
}

function createEmptySnapshot(ref = null, data = {}, exists = true) {
  return {
    exists,
    id: ref?.id || 'mock-doc',
    ref,
    data: mockFn(() => data)
  };
}

function createQuery(path = 'mock-collection') {
  const snapshot = {
    empty: true,
    size: 0,
    docs: [],
    forEach: mockFn((callback) => {
      snapshot.docs.forEach(callback);
    })
  };

  const query = {
    path,
    where: mockFn(() => query),
    limit: mockFn(() => query),
    orderBy: mockFn(() => query),
    get: mockFn(async () => snapshot)
  };

  return query;
}

function createDocRef(path = 'mock-collection/mock-doc') {
  const collectionRefFactory = (name) => createCollectionRef(`${path}/${name}`);
  const ref = {
    id: path.split('/').pop(),
    path,
    collection: mockFn(collectionRefFactory),
    get: mockFn(async () => createEmptySnapshot(ref)),
    set: mockFn(async () => undefined),
    update: mockFn(async () => undefined),
    delete: mockFn(async () => undefined)
  };

  return ref;
}

function createCollectionRef(path = 'mock-collection') {
  const query = createQuery(path);

  return {
    path,
    doc: mockFn((id = 'mock-doc') => createDocRef(`${path}/${id}`)),
    add: mockFn(async (data) => ({
      id: 'mock-added-id',
      path: `${path}/mock-added-id`,
      data
    })),
    where: query.where,
    limit: query.limit,
    orderBy: query.orderBy,
    get: query.get
  };
}

function createBatch() {
  const batch = {
    set: mockFn(() => batch),
    update: mockFn(() => batch),
    delete: mockFn(() => batch),
    commit: mockFn(async () => undefined)
  };

  return batch;
}

function createTransaction() {
  return {
    get: mockFn(async (ref) => (ref?.get ? ref.get() : createEmptySnapshot())),
    set: mockFn(),
    update: mockFn(),
    delete: mockFn()
  };
}

const firestore = {
  collection: mockFn((name) => createCollectionRef(name)),
  doc: mockFn((path) => createDocRef(path)),
  batch: mockFn(() => createBatch()),
  runTransaction: mockFn(async (handler) => handler(createTransaction())),
  getAll: mockFn(async (...refs) =>
    Promise.all(refs.map((ref) => (ref?.get ? ref.get() : createEmptySnapshot())))
  )
};

const auth = {
  createUser: mockFn(async () => ({ uid: 'mock-uid', email: 'mock@example.com' })),
  deleteUser: mockFn(async () => undefined),
  setCustomUserClaims: mockFn(async () => undefined),
  generatePasswordResetLink: mockFn(async () => 'https://example.com/reset?oobCode=mock-oob-code'),
  getUserByEmail: mockFn(async (email) => ({ uid: 'mock-uid', email }))
};

const messaging = {
  send: mockFn(async () => 'mock-message-id')
};

const FieldValue = {
  serverTimestamp: mockFn(() => ({ __type: 'serverTimestamp' })),
  delete: mockFn(() => ({ __type: 'delete' })),
  arrayUnion: mockFn((...values) => ({ __type: 'arrayUnion', values })),
  increment: mockFn((value) => ({ __type: 'increment', value }))
};

const Timestamp = {
  now: mockFn(() => ({
    toMillis: () => Date.now()
  }))
};

const initializeApp = mockFn(() => ({}));
const getFirestore = mockFn(() => firestore);
const getAuth = mockFn(() => auth);
const getMessaging = mockFn(() => messaging);

function resetFirebaseAdminMock() {
  [
    initializeApp,
    getFirestore,
    getAuth,
    getMessaging,
    firestore.collection,
    firestore.doc,
    firestore.batch,
    firestore.runTransaction,
    firestore.getAll,
    auth.createUser,
    auth.deleteUser,
    auth.setCustomUserClaims,
    auth.generatePasswordResetLink,
    auth.getUserByEmail,
    messaging.send,
    FieldValue.serverTimestamp,
    FieldValue.delete,
    FieldValue.arrayUnion,
    FieldValue.increment,
    Timestamp.now
  ].forEach((fn) => fn.mockClear && fn.mockClear());
}

module.exports = {
  firestore,
  auth,
  messaging,
  FieldValue,
  Timestamp,
  initializeApp,
  getFirestore,
  getAuth,
  getMessaging,
  resetFirebaseAdminMock,
  credential: {
    cert: mockFn(() => ({}))
  },
  __factories: {
    createBatch,
    createCollectionRef,
    createDocRef,
    createEmptySnapshot,
    createQuery,
    createTransaction
  }
};
