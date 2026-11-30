// Saving app data so a crash never leaves a half-written file, and keeping a profile's most
// sensitive identity fields encrypted on disk. Kept free of Electron so the tests can load it:
// main.js passes Electron's safeStorage in as `cipher`.
const fs = require('node:fs');
const path = require('node:path');

// Write to a temporary file beside the target, then rename it over the target: the file on disk
// is always either the old version or the new one. Where a rename is refused (on Windows a
// virus scanner or indexer may briefly hold the target open) the file is written in place, so
// saving never fails where it used to succeed.
function writeFileAtomic(file, data, options = 'utf-8') {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, options);
  try {
    fs.renameSync(tmp, file);
  } catch (_) {
    fs.writeFileSync(file, data, options);
    try {fs.unlinkSync(tmp);} catch (_) { /* already gone */ }
  }
}

// A file that could not be read is copied aside before the app goes on without it, so the next
// save cannot overwrite the only copy of what was in it. Profiles are read on every request, so
// each version of the broken file is copied once.
const kept = new Map();
function keepUnreadable(file, now = Date.now) {
  try {
    const stat = fs.statSync(file);
    const version = `${stat.size}:${stat.mtimeMs}`;
    if (kept.get(file) === version) return '';
    const copy = `${file}.unreadable-${now()}`;
    fs.copyFileSync(file, copy);
    kept.set(file, version);
    return copy;
  } catch (_) {return '';}
}

// Profile fields kept encrypted on disk. Everything else in a profile stays plain JSON.
const SENSITIVE_FIELDS = ['ssn', 'dl', 'dob'];
const PREFIX = 'enc:v1:';
const sealed = value => typeof value === 'string' && value.startsWith(PREFIX);

// `cipher` is Electron's safeStorage (or a stand-in in tests). Without an encrypting key store
// the values are written as they always were.
function sealProfiles(profiles, cipher) {
  const available = !!(cipher && cipher.isEncryptionAvailable && cipher.isEncryptionAvailable());
  if (!available || !Array.isArray(profiles)) return profiles;
  return profiles.map(profile => {
    if (!profile || typeof profile !== 'object') return profile;
    const out = {...profile};
    for (const key of SENSITIVE_FIELDS) {
      const value = out[key];
      if (typeof value === 'string' && value && !sealed(value)) out[key] = PREFIX + cipher.encryptString(value).toString('base64');
    }
    return out;
  });
}

// A value this computer cannot decrypt (a data folder copied from another computer) is kept as
// it is, so saving the profile again never loses it.
function openProfiles(profiles, cipher) {
  if (!Array.isArray(profiles)) return profiles;
  return profiles.map(profile => {
    if (!profile || typeof profile !== 'object') return profile;
    const out = {...profile};
    for (const key of SENSITIVE_FIELDS) {
      if (!sealed(out[key])) continue;
      try {out[key] = cipher.decryptString(Buffer.from(out[key].slice(PREFIX.length), 'base64'));} catch (_) { /* kept sealed */ }
    }
    return out;
  });
}

// Whether a saved profile list still holds a sensitive value in the clear.
const hasPlainSensitive = profiles => Array.isArray(profiles) && profiles.some(p => p && SENSITIVE_FIELDS.some(key => typeof p[key] === 'string' && p[key] && !sealed(p[key])));

module.exports = {writeFileAtomic, keepUnreadable, sealProfiles, openProfiles, hasPlainSensitive, SENSITIVE_FIELDS};
