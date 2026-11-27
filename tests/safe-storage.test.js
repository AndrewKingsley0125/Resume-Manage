const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {writeFileAtomic, keepUnreadable, sealProfiles, openProfiles, hasPlainSensitive} = require('../src/main/safe-storage');

// Stand-in for Electron's safeStorage: reversible, and visibly not the clear text.
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from([...value].reverse().join(''), 'utf8'),
  decryptString: buffer => [...buffer.toString('utf8')].reverse().join(''),
};
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rm-safe-'));

test('an atomic write replaces the file and leaves no temporary file behind', () => {
  const dir = temp();
  const file = path.join(dir, 'nested', 'profiles.json');
  writeFileAtomic(file, '[1]');
  writeFileAtomic(file, '[2]');
  assert.equal(fs.readFileSync(file, 'utf8'), '[2]');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['profiles.json']);
});

test('an unreadable file is copied aside once per version', () => {
  const dir = temp();
  const file = path.join(dir, 'profiles.json');
  fs.writeFileSync(file, '[{"id":');
  let clock = 1;
  const first = keepUnreadable(file, () => clock++);
  assert.ok(first && fs.readFileSync(first, 'utf8') === '[{"id":');
  assert.equal(keepUnreadable(file, () => clock++), '');
  assert.equal(fs.readdirSync(dir).length, 2);
});

test('SSN, licence and date of birth are encrypted on disk and come back unchanged', () => {
  const profiles = [{id:'a', firstName:'Ann', ssn:'123-45-6789', dl:'D123', dob:'1990-01-02', email:'a@example.com'}, {id:'b', firstName:'Bo', ssn:''}];
  const onDisk = sealProfiles(profiles, cipher);
  assert.match(onDisk[0].ssn, /^enc:v1:/);
  assert.match(onDisk[0].dl, /^enc:v1:/);
  assert.match(onDisk[0].dob, /^enc:v1:/);
  assert.equal(onDisk[0].email, 'a@example.com');
  assert.equal(onDisk[1].ssn, '');
  assert.ok(!JSON.stringify(onDisk).includes('123-45-6789'));
  assert.equal(hasPlainSensitive(onDisk), false);
  assert.equal(hasPlainSensitive(profiles), true);
  assert.deepEqual(openProfiles(onDisk, cipher), profiles);
  // Saving again never encrypts twice.
  assert.deepEqual(sealProfiles(onDisk, cipher), onDisk);
});

test('without a key store values stay as they were, and an undecryptable value is kept', () => {
  const profiles = [{id:'a', ssn:'123'}];
  assert.deepEqual(sealProfiles(profiles, {isEncryptionAvailable: () => false}), profiles);
  const foreign = [{id:'a', ssn:'enc:v1:bm90LW91cnM='}];
  const broken = {decryptString: () => {throw new Error('wrong key');}};
  assert.deepEqual(openProfiles(foreign, broken), foreign);
});
