/** @jest-environment node */
// Publishing the live demo must never remove something that is already published.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const firebase = require('../firebase.json');
const settings = require('../publicar.json');
const guard = (step, part) => `node scripts/deploy-guard.js ${step} ${part}`;
const parts = Object.keys(firebase).filter((part) => part !== 'emulators');
const files = (...paths) => execFileSync('git', ['ls-files', '--', ...paths], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

test.each(parts)('%s is compared before it is published and recorded afterwards', (part) => {
  const configs = [firebase[part]].flat();
  expect(configs).toHaveLength(1);
  expect(configs[0].predeploy[0]).toBe(guard('antes', part));
  expect(configs[0].postdeploy).toEqual([guard('despues', part)]);
});

test('the website is built and stamped with the commit that was compared', () => {
  expect(firebase.hosting.predeploy.slice(1)).toEqual(['npm run build', guard('sello', 'hosting')]);
  expect(settings.firebase.hosting.compilada).toBe(firebase.hosting.public);
  expect(firebase.hosting.rewrites).toBeUndefined();
});

test('everything that is published is compared', () => {
  const missing = (part, published) => files(...published).filter((f) => !files(...settings.firebase[part].codigo).includes(f));
  expect(missing('hosting', ['public'])).toEqual(['public/css/tailwind-prod.css']);
  expect(missing('functions', ['functions']).filter((f) => !/^functions\/__(tests|mocks)__\//.test(f))).toEqual([]);
  expect(missing('firestore', [firebase.firestore.rules, firebase.firestore.indexes])).toEqual([]);
});

describe('deploy-guard', () => {
  let home;
  const run = (project) => spawnSync(process.execPath, ['scripts/deploy-guard.js', 'antes', 'hosting'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, GCLOUD_PROJECT: project }
  });
  const install = (code) => {
    const folder = path.join(home, 'Projects/IA_LAB/scripts');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'publicar.py'), `import sys\nprint(sys.argv[1:])\nsys.exit(${code})\n`);
  };
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')); });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  test('does not get in the way of other Firebase projects', () => {
    expect(run('someone-elses-project').status).toBe(0);
  });

  test('stops the live demo when the tool is missing', () => {
    const result = run(settings.firebase.proyecto);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/live demo/);
  });

  test.each([0, 1, 2])('ends like the tool: %i', (code) => {
    install(code);
    const result = run(settings.firebase.proyecto);
    expect(result.status).toBe(code);
    expect(result.stdout).toContain("['--antes', 'hosting']");
  });
});
