const { cpSync, mkdirSync, readFileSync, writeFileSync } = require('fs');
const { dirname, resolve, extname } = require('path');
const { loadBrand } = require('./brand.js');
const { brand, errors } = loadBrand(resolve(__dirname, '..', 'brand.config.json'));
if (errors.length) throw new Error(errors.join('\n'));

// sw.js must sit at the root - not a module, Vite won't copy it
cpSync('public/sw.js', 'dist/sw.js');

// Inject build-time CACHE_VERSION into sw.js so each deploy invalidates the
// previous cache automatically (no manual bump needed).
const swPath = 'dist/sw.js';
const swContent = readFileSync(swPath, 'utf8');
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const cacheVersion = now.getUTCFullYear().toString()
  + pad(now.getUTCMonth() + 1)
  + pad(now.getUTCDate())
  + '-'
  + pad(now.getUTCHours())
  + pad(now.getUTCMinutes());
const updated = swContent.replace('__CACHE_VERSION__', cacheVersion)
  .replace('/__BRAND_LOGO__', brand.logo ? '/' + brand.logo : '/favicon.ico');
if (updated === swContent) {
  throw new Error('post-build: __CACHE_VERSION__ placeholder not found in dist/sw.js');
}
writeFileSync(swPath, updated);
console.log('[post-build] sw.js CACHE_VERSION = ' + cacheVersion);

// The manifest uses the stable configured logo path.
if (brand.logo) {
  const destination = resolve('dist', brand.logo);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(resolve('public', brand.logo), destination);
}

// Root-level static files Vite does not copy on its own when not referenced
// via <link>/<script> tags (or when referenced by absolute path from sw.js).
// Without these, sw.js install used to fail because addAll rejects on any 404.
cpSync('public/manifest.json', 'dist/manifest.json');
const manifestPath = 'dist/manifest.json';
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.name = brand.name;
manifest.short_name = brand.name;
manifest.theme_color = brand.primaryColor;
manifest.icons = brand.logo ? [{ src: '/' + brand.logo, sizes: 'any',
  type: extname(brand.logo).toLowerCase() === '.svg' ? 'image/svg+xml' : 'image/png', purpose: 'any' }] : [];
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
cpSync('public/favicon.ico', 'dist/favicon.ico');
cpSync('public/favicon-16x16.png', 'dist/favicon-16x16.png');
cpSync('public/favicon-32x32.png', 'dist/favicon-32x32.png');
