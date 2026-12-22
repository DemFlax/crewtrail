// In-memory Firestore with the subset of the modular SDK that the manager screens use.
const DELETE = Symbol('deleteField');

function createFakeFirestore(initialDocs) {
  const docs = new Map(Object.entries(initialDocs));
  const listeners = new Set();
  const db = { app: 'fake-db' };

  const refOf = (path) => ({ path, id: path.split('/').pop(), firestore: db });
  const snapshotOf = (path) => {
    const data = docs.get(path);
    return {
      id: refOf(path).id,
      ref: refOf(path),
      exists: () => data !== undefined,
      data: () => (data === undefined ? undefined : { ...data })
    };
  };
  const matches = (data, { field, op, value }) =>
    op === '==' ? data[field] === value : op === '>=' ? data[field] >= value : data[field] <= value;
  const run = ({ path, filters = [] }) => {
    const found = [...docs.keys()]
      .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
      .filter((key) => filters.every((filter) => matches(docs.get(key), filter)))
      .map(snapshotOf);
    return { docs: found, empty: found.length === 0, forEach: (callback) => found.forEach(callback) };
  };
  const update = (ref, changes) => {
    if (!docs.has(ref.path)) throw new Error(`No document to update: ${ref.path}`);
    const next = { ...docs.get(ref.path) };
    Object.entries(changes).forEach(([field, value]) => {
      if (value === DELETE) delete next[field];
      else next[field] = value;
    });
    docs.set(ref.path, next);
    listeners.forEach((notify) => notify());
  };

  const sdk = {
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    doc: (_db, ...segments) => refOf(segments.join('/')),
    where: (field, op, value) => ({ field, op, value }),
    query: (source, ...filters) => ({ path: source.path, filters }),
    getDoc: async (ref) => snapshotOf(ref.path),
    getDocs: async (source) => run(source),
    onSnapshot: (source, callback) => {
      const notify = () => callback(run(source));
      listeners.add(notify);
      notify();
      return () => listeners.delete(notify);
    },
    updateDoc: async (ref, changes) => update(ref, changes),
    runTransaction: async (_db, body) => body({ get: async (ref) => snapshotOf(ref.path), update }),
    serverTimestamp: () => 'server-ts',
    deleteField: () => DELETE
  };

  return { db, sdk, read: (path) => docs.get(path) };
}

module.exports = { createFakeFirestore };
