'use strict';
// "Restart Chrome for jobs": Chrome slows down windows it thinks you cannot see - on another
// virtual desktop, covered, or minimized - and the pages in them. These options turn that off,
// so job windows on the app's desktop run at full speed. They only change how Chrome schedules
// its own work on this computer: websites cannot see them. Chrome reads them only when it
// starts, so it is closed the normal way (it saves your tabs, as when you close it yourself) and
// started again with them and your last session.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const JOB_FLAGS = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];

function chromePath() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return roots.map(root => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')).find(file => fs.existsSync(file)) || '';
}
const run = (file, args) => new Promise(resolve => execFile(file, args, {windowsHide: true}, (error, stdout) => resolve({error, stdout: String(stdout || '')})));
// The chrome.exe processes running, with each one's command line (to tell whether the options
// are on already).
async function chromeProcesses() {
  const {stdout} = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }"]);
  return stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}
// Whether Chrome runs now, and with the options: the browser process is the one without
// "--type=" in its command line.
async function chromeStatus() {
  if (process.platform !== 'win32') return {running: false, flagged: false, found: false};
  const lines = await chromeProcesses();
  const browser = lines.filter(line => !/--type=/.test(line));
  return {found: !!chromePath(), running: lines.length > 0, flagged: browser.length > 0 && browser.every(line => JOB_FLAGS.every(flag => line.includes(flag)))};
}
async function restartForJobs({closeWithinMs = 20000} = {}) {
  const exe = chromePath();
  if (!exe) return {ok: false, message: 'Chrome was not found in its usual folders.'};
  if ((await chromeProcesses()).length) {
    // Closed as if from its own window (no /F): Chrome saves its tabs and closes normally.
    await run('taskkill.exe', ['/IM', 'chrome.exe']);
    const until = Date.now() + closeWithinMs;
    while ((await chromeProcesses()).length) {
      if (Date.now() > until) return {ok: false, message: 'Chrome did not close (a page may be asking to leave). Close Chrome yourself, then press Restart Chrome for jobs again.'};
      await new Promise(resolve => setTimeout(resolve, 700));
    }
  }
  const child = spawn(exe, [...JOB_FLAGS, '--restore-last-session'], {detached: true, stdio: 'ignore', windowsHide: false});
  child.unref();
  return {ok: true, message: 'Chrome restarted for jobs: windows on other desktops, covered or in the background now run at full speed. Your tabs were restored.'};
}

module.exports = {chromeStatus, restartForJobs, JOB_FLAGS};
