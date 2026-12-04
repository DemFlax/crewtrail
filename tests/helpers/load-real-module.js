const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('@babel/core');

function compileModuleSource(source, filename) {
  const result = babel.transformSync(source, {
    filename,
    sourceType: 'module',
    presets: [
      ['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }]
    ]
  });

  return result.code;
}

function loadModuleFromSource(source, filename, { overrides = {}, appendCode = '', browserGlobals = {} } = {}) {
  const compiledSource = compileModuleSource(
    `${source}${appendCode ? `\n${appendCode}\n` : ''}`,
    filename
  );
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);

  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (Object.prototype.hasOwnProperty.call(overrides, request)) {
      return overrides[request];
    }
    return baseRequire(request);
  };

  const wrappedModule = new Function(
    'exports',
    'require',
    'module',
    '__filename',
    '__dirname',
    'window',
    'document',
    'navigator',
    'location',
    'localStorage',
    'alert',
    'fetch',
    'crypto',
    'atob',
    'btoa',
    compiledSource
  );

  const globals = {
    window: global.window,
    document: global.document,
    navigator: global.navigator,
    location: global.location || (global.window && global.window.location),
    localStorage: global.localStorage,
    alert: global.alert,
    fetch: global.fetch,
    crypto: global.crypto,
    atob: global.atob,
    btoa: global.btoa,
    ...browserGlobals
  };

  wrappedModule(
    testModule.exports,
    testModule.require,
    testModule,
    filename,
    path.dirname(filename),
    globals.window,
    globals.document,
    globals.navigator,
    globals.location,
    globals.localStorage,
    globals.alert,
    globals.fetch,
    globals.crypto,
    globals.atob,
    globals.btoa
  );
  return testModule.exports;
}

function loadRealModule(modulePath, options = {}) {
  const filename = path.resolve(__dirname, '..', '..', modulePath);
  const source = fs.readFileSync(filename, 'utf8');
  return loadModuleFromSource(source, filename, options);
}

module.exports = {
  loadRealModule,
  loadModuleFromSource
};
