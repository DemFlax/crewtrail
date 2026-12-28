'use strict';
// Runs from the hooks in firebase.json: node scripts/deploy-guard.js antes|sello|despues hosting|functions|firestore
// Before the live demo is published, the maintainer's release tool compares it with what is already online and stops the
// deploy when something would be lost. Deploys to any other Firebase project are not affected.
const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { firebase } = require('../publicar.json');

const [step, part] = process.argv.slice(2);
const tool = join(homedir(), 'Projects', 'IA_LAB', 'scripts', 'publicar.py');

if (process.env.GCLOUD_PROJECT !== firebase.proyecto) process.exit(0);
if (!existsSync(tool)) {
  console.error(`The live demo (${firebase.proyecto}) cannot be published without the tool that checks nothing is lost: ${tool}`);
  process.exit(2);
}
const { status, error } = spawnSync('python3', [tool, `--${step}`, part], { stdio: 'inherit' });
if (error) console.error(error.message);
process.exit(status ?? 2);
