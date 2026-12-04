'use strict';
const fs = require('node:fs');
const path = require('node:path');

function getBrand() {
  const file = path.join(__dirname, '..', 'brand.generated.json');
  if (!fs.existsSync(file)) throw new Error('brand.generated.json missing: run npm run brand:sync');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
module.exports = { getBrand };
