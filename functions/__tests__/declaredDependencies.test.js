const fs = require('node:fs');
const { isBuiltin } = require('node:module');
const path = require('node:path');

const functionsDir = path.resolve(__dirname, '..');
const { dependencies } = require('../package.json');

function packageName(request) {
  const parts = request.split('/');
  return request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function externalPackages(file) {
  const source = fs.readFileSync(path.join(functionsDir, file), 'utf8');
  return [...source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)]
    .map((match) => match[1])
    .filter((request) => !request.startsWith('.') && !isBuiltin(request))
    .map(packageName);
}

const runtimeFiles = [
  'index.js',
  ...fs.readdirSync(path.join(functionsDir, 'src'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `src/${name}`)
];

describe('declared dependencies', () => {
  // An undeclared package can still resolve through another dependency, until
  // that one drops it. index.js loads every module, so all functions would fail.
  it.each(runtimeFiles)('%s only requires packages listed in package.json', (file) => {
    const undeclared = externalPackages(file).filter((name) => !dependencies[name]);

    expect(undeclared).toEqual([]);
  });
});
