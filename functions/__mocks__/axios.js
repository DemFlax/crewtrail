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

const axios = {
  get: mockFn(async () => ({
    data: {},
    status: 200,
    statusText: 'OK'
  })),
  post: mockFn(async () => ({
    data: {},
    status: 200,
    statusText: 'OK'
  })),
  create: mockFn(() => axios)
};

module.exports = axios;
