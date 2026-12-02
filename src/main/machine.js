// Whether this computer may use the JD-driven resume prompt. The option is shown only on the
// computers listed below, identified by Windows' Machine ID (HKLM\SOFTWARE\Microsoft\Cryptography
// MachineGuid, created when Windows is installed). Only a salted SHA-256 of each ID is stored here,
// never the ID itself. This keeps the option out of sight on other computers; it is not a lock.
//
// To add a computer, run this on it and add the printed hash to JD_DRIVEN_MACHINES:
//   node -e "console.log(require('./src/main/machine').machineHash())"
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const JD_DRIVEN_MACHINES = [
  '2ebcdeb058c971c2878c58544a9e7b31045adc5c07671db86df9fd8c1d7565e2',
  '67c624ce26a14fb0c9c2aab4c3e5462acf2390be8510ef0eef75d6d0877b19cc',
];

function machineId() {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return (out.match(/MachineGuid\s+REG_SZ\s+([0-9a-f-]+)/i) || [])[1] || '';
  } catch { return ''; }
}

function machineHash(id = machineId()) {
  return id ? crypto.createHash('sha256').update(`resume-manager-jd:${id.toLowerCase()}`).digest('hex') : '';
}

let cached;
// Read once per run: the Machine ID does not change while the app is open.
function jdDrivenAllowed() {
  if (cached === undefined) cached = JD_DRIVEN_MACHINES.includes(machineHash());
  return cached;
}

module.exports = { machineId, machineHash, jdDrivenAllowed, JD_DRIVEN_MACHINES };
