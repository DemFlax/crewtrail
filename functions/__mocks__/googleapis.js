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

  return fn;
}

const append = mockFn(async () => ({
  data: {
    updates: {
      updatedRows: 1
    }
  }
}));

const get = mockFn(async () => ({
  data: {
    values: []
  }
}));

const driveCreate = mockFn(async () => ({
  data: {
    id: 'mock-drive-file-id',
    webViewLink: 'https://drive.mock/file/mock-drive-file-id'
  }
}));

const driveGet = mockFn(async () => ({
  data: {
    id: 'mock-drive-file-id'
  }
}));

const google = {
  auth: {
    GoogleAuth: mockFn(() => ({
      getClient: mockFn(async () => ({}))
    }))
  },
  sheets: mockFn(() => ({
    spreadsheets: {
      values: {
        append,
        get
      }
    }
  })),
  drive: mockFn(() => ({
    files: {
      create: driveCreate,
      get: driveGet
    }
  }))
};

module.exports = {
  google,
  __mocks__: {
    append,
    get,
    driveCreate,
    driveGet
  }
};
