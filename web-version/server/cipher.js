// Stand-in for Electron's safeStorage: the same three calls, backed by AES-256-GCM with a key
// kept in the data folder (or given in RM_SECRET). Profiles' SSN, licence and date of birth and the
// job-site password are encrypted with it, exactly where the desktop app used the OS key store.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function createCipher(dataDir) {
  let key = null;
  function getKey() {
    if (key) return key;
    if (process.env.RM_SECRET) {
      key = crypto.createHash('sha256').update(String(process.env.RM_SECRET)).digest();
      return key;
    }
    const file = path.join(dataDir, 'secret.key');
    try {
      key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
      if (key.length === 32) return key;
    } catch (_) { /* first run */ }
    key = crypto.randomBytes(32);
    fs.mkdirSync(dataDir, {recursive: true});
    fs.writeFileSync(file, key.toString('base64'), {encoding: 'utf8', mode: 0o600});
    return key;
  }
  return {
    isEncryptionAvailable: () => true,
    encryptString(text) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
      const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    decryptString(buffer) {
      const buf = Buffer.from(buffer);
      const d = crypto.createDecipheriv('aes-256-gcm', getKey(), buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

module.exports = {createCipher};
