const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCipher } = require('../server/cipher');
const { createHandlers } = require('../server/handlers');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rm-web-'));

test('cipher round-trips and keeps its key in the data folder', () => {
  const dir = tmp();
  const a = createCipher(dir);
  const sealed = a.encryptString('123-45-6789');
  assert.notEqual(sealed.toString('utf8'), '123-45-6789');
  assert.equal(createCipher(dir).decryptString(sealed), '123-45-6789');
  assert.throws(() => createCipher(tmp()).decryptString(sealed));
});

test('profiles keep sensitive fields encrypted on disk', async () => {
  const dir = tmp();
  const {handlers} = createHandlers({dataDir: dir, cipher: createCipher(dir), version: 't', broadcast() {}});
  await handlers['profiles:save']({}, [{id: 'p1', ssn: '123-45-6789', firstName: 'A'}]);
  assert.ok(!fs.readFileSync(path.join(dir, 'profiles.json'), 'utf8').includes('123-45-6789'));
  assert.equal((await handlers['profiles:list']({}))[0].ssn, '123-45-6789');
});

test('files are only read and changed inside a profile save folder', async () => {
  const dir = tmp(), save = tmp(), other = tmp();
  fs.mkdirSync(path.join(save, 'Acme'));
  fs.writeFileSync(path.join(save, 'Acme', 'JD.txt'), 'jd');
  fs.writeFileSync(path.join(other, 'secret.txt'), 'secret');
  const {handlers} = createHandlers({dataDir: dir, cipher: createCipher(dir), version: 't', broadcast() {}});
  await handlers['profiles:save']({}, [{id: 'p1', saveFolder: save}]);
  assert.equal((await handlers['process:readJd']({}, path.join(save, 'Acme', 'JD.txt'))).content, 'jd');
  assert.ok((await handlers['process:readJd']({}, path.join(other, 'secret.txt'))).error);
  assert.ok((await handlers['process:readJd']({}, path.join(save, '..', path.basename(other), 'secret.txt'))).error);
  assert.deepEqual((await handlers['process:list']({}, 'p1', save)).map(r => r.companyName), ['Acme']);
  assert.deepEqual(await handlers['process:list']({}, 'p1', other), []);
  assert.ok((await handlers['process:deleteFolder']({}, 'p1', other, 'x')).error);
  assert.equal(await handlers['pdf:reveal']({isLocal: false}, path.join(other, 'secret.txt')), false);
  const shown = await handlers['pdf:reveal']({isLocal: false}, path.join(save, 'Acme', 'JD.txt'));
  assert.match(shown.download, /^\/api\/download\//);
});

test('an imported ZIP is only read from an upload token', async () => {
  const dir = tmp(), save = tmp();
  const {handlers} = createHandlers({dataDir: dir, cipher: createCipher(dir), version: 't', broadcast() {}});
  await handlers['profiles:save']({}, [{id: 'p1', saveFolder: save}]);
  assert.equal((await handlers['process:analyzeImportZip']({}, save, 'C:\\some\\file.zip')).code, 'NOT_FOUND');
  assert.equal((await handlers['process:analyzeImportZip']({}, save, 'upload:../../x/y.zip')).code, 'NOT_FOUND');
});

test('automatic mode belongs to one tab per profile', async () => {
  const dir = tmp();
  const app = createHandlers({dataDir: dir, cipher: createCipher(dir), version: 't', broadcast() {}});
  app.clientConnected('tab-aaaaaaaa');
  app.clientConnected('tab-bbbbbbbb');
  assert.equal(app.handlers['extension:claim']({clientId: 'tab-aaaaaaaa'}, 'p1').driving, true);
  assert.equal(app.handlers['extension:claim']({clientId: 'tab-bbbbbbbb'}, 'p1').driving, false);
  app.handlers['extension:release']({clientId: 'tab-aaaaaaaa'}, 'p1');
  assert.equal(app.handlers['extension:claim']({clientId: 'tab-bbbbbbbb'}, 'p1').driving, true);
});
