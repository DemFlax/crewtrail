'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const defaults = {
  tagline: 'Operations platform for tour companies',
  logo: 'assets/brand/logo.svg',
  primaryColor: '#0f5c4d',
  accentColor: '#b45309',
  contactEmail: 'hello@example.com'
};
const message = (field, detail) => `brand.config.json: "${field}" ${detail}`;
const empty = (value) => value === undefined || value === null || value === '';

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
}

function validateBrand(obj) {
  const input = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  const brand = {};
  const errors = [];
  brand.name = input.name;
  if (typeof brand.name !== 'string' || !brand.name.trim()) errors.push(message('name', 'is required'));
  else if (brand.name.length > 40) errors.push(message('name', 'must be 1-40 characters'));

  brand.tagline = input.tagline === undefined ? defaults.tagline : empty(input.tagline) ? '' : input.tagline;
  if (typeof brand.tagline !== 'string' || brand.tagline.length > 80) errors.push(message('tagline', 'must be at most 80 characters'));

  brand.logo = input.logo === undefined ? defaults.logo : empty(input.logo) ? '' : input.logo;
  if (brand.logo) {
    const root = path.join(__dirname, '..', 'public');
    const file = typeof brand.logo === 'string' ? path.resolve(root, brand.logo) : null;
    if (!file || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      errors.push(message('logo', `not found: ${brand.logo}`));
    }
  }

  for (const [field, fallback, threshold, detail] of [
    ['primaryColor', defaults.primaryColor, 4.5, 'is too light for white text'],
    ['accentColor', defaults.accentColor, 3, 'is too light on white']
  ]) {
    brand[field] = empty(input[field]) ? fallback : input[field];
    if (typeof brand[field] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(brand[field])) {
      errors.push(message(field, 'must be #rrggbb'));
    } else if (1.05 / (luminance(brand[field]) + 0.05) < threshold) {
      errors.push(message(field, detail));
    }
  }

  brand.contactEmail = input.contactEmail === undefined ? defaults.contactEmail : empty(input.contactEmail) ? '' : input.contactEmail;
  if (brand.contactEmail && (typeof brand.contactEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brand.contactEmail))) {
    errors.push(message('contactEmail', 'is not an email address'));
  }
  return { brand, errors };
}

function loadBrand(file) {
  let obj;
  try { obj = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (_) { throw new Error('brand.config.json: invalid JSON'); }
  return validateBrand(obj);
}

function writeAppleIcon(brand) {
  const size = 180;
  const primary = Buffer.from(brand.primaryColor.slice(1), 'hex');
  const accent = Buffer.from(brand.accentColor.slice(1), 'hex');
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      const pathTop = x < 75 ? 135 - x * 0.9 : x < 110 ? 68 + (x - 75) * 0.65 : 91 - (x - 110) * 0.55;
      const color = y >= pathTop && y <= pathTop + 13 ? accent : primary;
      color.copy(pixels, offset);
      pixels[offset + 3] = 255;
    }
  }
  let crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const chunk = (type, data) => {
    const name = Buffer.from(type);
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([name, data])) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    name.copy(out, 4);
    data.copy(out, 8);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(path.join(__dirname, '..', 'public/assets/brand/apple-touch-icon.png'), png);
}

if (require.main === module) {
  try {
    const { brand, errors } = loadBrand(path.join(__dirname, '..', 'brand.config.json'));
    if (errors.length) { errors.forEach((error) => console.error(error)); process.exitCode = 1; }
    else if (process.argv.includes('--sync')) {
      fs.writeFileSync(path.join(__dirname, '..', 'functions', 'brand.generated.json'), JSON.stringify(brand, null, 2) + '\n');
      writeAppleIcon(brand);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { validateBrand, loadBrand };
