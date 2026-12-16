const { app, BrowserWindow, ipcMain, dialog, shell, screen, safeStorage, Tray, Menu, Notification, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const AdmZip = require('adm-zip');
const { buildDocx } = require('./docx');
const Resume = require('../shared/resume');
const { buildPrompt } = require('./prompt');
const { jdDrivenAllowed } = require('./machine');
// The JD-driven prompt is on only for the computers listed in machine.js.
Resume.features.jdDriven = jdDrivenAllowed();
const { createExtensionBridge } = require('./extension-bridge');
const { createDesktops } = require('./desktops');
const chromeLaunch = require('./chrome-launch');
const { createAnswerInbox } = require('./answer-inbox');
const { createIssueLog } = require('./issue-log');
const { renderExtensionResume } = require('./extension-render');
const { createDiscovery, registerDiscoveryIpc } = require('./discovery');
const { writeFileAtomic, keepUnreadable, sealProfiles, openProfiles, hasPlainSensitive } = require('./safe-storage');
let extensionBridge = null;
let answerInbox = null;
let issueLog = null;
let discovery = null;

const PROFILES_FILE = 'profiles.json';
const RESUMES_DIR = 'resumes';
const PROMPTS_DIR = 'prompts';
const JDS_DIR = 'jds';
const PROCESSES_DIR = 'processes';
const PROCESS_EXPORT_SCHEMA = 'resume-manager-process-export';
const PROCESS_EXPORT_VERSION = 1;

function getProfilesPath() {
  return path.join(app.getPath('userData'), PROFILES_FILE);
}

function getResumesDir() {
  return path.join(app.getPath('userData'), RESUMES_DIR);
}

function getPromptsDir() {
  return path.join(app.getPath('userData'), PROMPTS_DIR);
}

function getJdsDir() {
  return path.join(app.getPath('userData'), JDS_DIR);
}

function safeId(profileId) {
  const safe = String(profileId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return safe || null;
}

function getResumePath(profileId) {
  const id = safeId(profileId);
  if (!id) return null;
  return path.join(getResumesDir(), `${id}.json`);
}

function getPromptPath(profileId) {
  const id = safeId(profileId);
  if (!id) return null;
  return path.join(getPromptsDir(), `${id}.txt`);
}

function getJdPath(profileId) {
  const id = safeId(profileId);
  if (!id) return null;
  return path.join(getJdsDir(), `${id}.txt`);
}

// A phone number or name pasted from another app can carry invisible text-direction and
// zero-width marks ("+1 ‪(555) 555-0100‬"). They went into every form and into the resume,
// and Workday then rejected the phone number as an invalid format. Removed from the contact
// fields whenever profiles are read; the next save stores them clean.
const INVISIBLE_MARKS = /[​-‏‪-‮⁠-⁤﻿]/g;
const CONTACT_FIELDS = ['name', 'firstName', 'lastName', 'email', 'phone', 'location', 'linkedin', 'github', 'website', 'portfolio'];
function withoutInvisibleMarks(profile) {
  if (!profile || typeof profile !== 'object') return profile;
  const clean = {...profile};
  for (const key of CONTACT_FIELDS) if (typeof clean[key] === 'string') clean[key] = clean[key].replace(INVISIBLE_MARKS, '').trim();
  return clean;
}
function readProfiles() {
  const filePath = getProfilesPath();
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? openProfiles(parsed, safeStorage).map(withoutInvisibleMarks) : [];
  } catch (err) {
    // Copied aside first, so a save made after this cannot overwrite the only copy.
    const copy = keepUnreadable(filePath);
    console.error('Failed to read profiles:', err, copy ? `(kept as ${copy})` : '');
    return [];
  }
}

function writeProfiles(profiles) {
  const filePath = getProfilesPath();
  try {
    writeFileAtomic(filePath, JSON.stringify(sealProfiles(profiles, safeStorage), null, 2));
    return true;
  } catch (err) {
    console.error('Failed to write profiles:', err);
    return false;
  }
}

function readResume(profileId) {
  const filePath = getResumePath(profileId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (err) {
    console.error('Failed to read resume:', err);
    return null;
  }
}

function writeResume(profileId, data) {
  const filePath = getResumePath(profileId);
  if (!filePath) return false;
  try {
    writeFileAtomic(filePath, JSON.stringify(data, null, 2));
    return true;
  } catch (err) {
    console.error('Failed to write resume:', err);
    return false;
  }
}

function deleteResume(profileId) {
  const filePath = getResumePath(profileId);
  if (!filePath) return false;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    console.error('Failed to delete resume:', err);
    return false;
  }
}

function readPrompt(profileId) {
  const filePath = getPromptPath(profileId);
  if (!filePath || !fs.existsSync(filePath)) return '';
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    console.error('Failed to read prompt:', err);
    return '';
  }
}

function writePrompt(profileId, text) {
  const filePath = getPromptPath(profileId);
  if (!filePath) return false;
  try {
    writeFileAtomic(filePath, String(text == null ? '' : text));
    return true;
  } catch (err) {
    console.error('Failed to write prompt:', err);
    return false;
  }
}

function deletePrompt(profileId) {
  const filePath = getPromptPath(profileId);
  if (!filePath) return false;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    console.error('Failed to delete prompt:', err);
    return false;
  }
}

function readJd(profileId) {
  const filePath = getJdPath(profileId);
  if (!filePath || !fs.existsSync(filePath)) return '';
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    console.error('Failed to read JD:', err);
    return '';
  }
}

function writeJd(profileId, text) {
  const filePath = getJdPath(profileId);
  if (!filePath) return false;
  try {
    writeFileAtomic(filePath, String(text == null ? '' : text));
    return true;
  } catch (err) {
    console.error('Failed to write JD:', err);
    return false;
  }
}

function deleteJd(profileId) {
  const filePath = getJdPath(profileId);
  if (!filePath) return false;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    console.error('Failed to delete JD:', err);
    return false;
  }
}

// ----------------------------------------------------------------------------
// Manage list (read from the profile save folder on disk)
// ----------------------------------------------------------------------------

function getProcessesDir() {
  return path.join(app.getPath('userData'), PROCESSES_DIR);
}

function getProcessesPath(profileId) {
  const id = safeId(profileId);
  if (!id) return null;
  return path.join(getProcessesDir(), `${id}.json`);
}

/** Remove legacy per-profile process JSON (applications live in the save folder). */
function deleteProcessesData(profileId) {
  const p = getProcessesPath(profileId);
  if (!p) return false;
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return true;
  } catch (err) {
    console.error('Failed to delete processes:', err);
    return false;
  }
}

function processRowFromDisk(companyName, relativePath, disk, folderPath) {
  return {
    companyName,
    relativePath,
    folderPath,
    date: disk.date,
    pdfPath: disk.pdfPath,
    jdPath: disk.jdPath,
    hasJd: disk.hasJd,
    hasResume: disk.hasResume,
    jobUrl: disk.jobUrl || '',
  };
}

function findExistingCompanyFolder(saveFolder, companyName, exceptPath = null) {
  if (!saveFolder || !companyName) return null;
  const folderPath = path.join(saveFolder, companyName);
  if (!fs.existsSync(folderPath)) return null;
  try {
    if (!fs.statSync(folderPath).isDirectory()) return null;
  } catch (_) {
    return null;
  }
  const exceptResolved = exceptPath ? path.resolve(exceptPath) : null;
  if (exceptResolved && path.resolve(folderPath) === exceptResolved) return null;
  return folderPath;
}

function duplicateCompanyMessage(_candidate, existingPath) {
  const existingName = path.basename(existingPath);
  return (
    `A folder named "${existingName}" already exists in this save folder. ` +
    'Rename it or choose a different company name.'
  );
}

/** Check save folder for an existing company folder with the same name. */
function checkCompanyDuplicate(saveFolder, companyNameRaw, exceptPath = null) {
  const company = safePathSegment(companyNameRaw);
  if (!company) {
    return { duplicate: false };
  }
  const existingPath = findExistingCompanyFolder(saveFolder, company, exceptPath);
  if (!existingPath) {
    return { duplicate: false };
  }
  return {
    duplicate: true,
    path: existingPath,
    existingName: path.basename(existingPath),
    message: duplicateCompanyMessage(company, existingPath),
  };
}

// The job posting's link, kept beside JD.txt in each application folder so it travels with
// the folder (zip export and import included).
const JOB_LINK_FILE = 'job-link.txt';
function cleanJobUrl(raw) {
  const text = String(raw || '').trim().split(/\r?\n/)[0].trim();
  if (!text || text.length > 2000) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}
function readJobLink(folderPath) {
  try { return cleanJobUrl(fs.readFileSync(path.join(folderPath, JOB_LINK_FILE), 'utf-8')); } catch (_) { return ''; }
}
function writeJobLink(folderPath, url) {
  const file = path.join(folderPath, JOB_LINK_FILE);
  if (url) fs.writeFileSync(file, url + '\n', 'utf-8');
  else if (fs.existsSync(file)) fs.unlinkSync(file);
}

function scanCompanyFolder(folderPath) {
  let pdfPath = null;
  let jdPath = null;
  let jobUrl = '';
  try {
    const sub = fs.readdirSync(folderPath, { withFileTypes: true });
    for (const f of sub) {
      if (!f.isFile()) continue;
      const lower = f.name.toLowerCase();
      if (!pdfPath && lower.endsWith('.pdf')) pdfPath = path.join(folderPath, f.name);
      if (!jdPath && lower === 'jd.txt') jdPath = path.join(folderPath, f.name);
      if (!jobUrl && lower === JOB_LINK_FILE) jobUrl = readJobLink(folderPath);
    }
  } catch (_) {
    return null;
  }
  let stat;
  try {
    stat = fs.statSync(folderPath);
  } catch (_) {
    return null;
  }
  const date = stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs || 0;
  return { date, pdfPath, jdPath, hasJd: !!jdPath, hasResume: !!pdfPath, jobUrl };
}

function toRelativePath(saveFolder, absolutePath) {
  return path.relative(saveFolder, absolutePath).split(path.sep).join('/');
}

function resolveRelativePath(saveFolder, relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return null;
  const abs = path.join(saveFolder, ...normalized.split('/'));
  if (!isPathInside(saveFolder, abs)) return null;
  return abs;
}

function removeEmptyParentDirs(dirPath, stopAt) {
  let current = dirPath;
  while (current && current !== stopAt && isPathInside(stopAt, current)) {
    try {
      if (fs.readdirSync(current).length > 0) break;
      fs.rmdirSync(current);
      current = path.dirname(current);
    } catch (_) {
      break;
    }
  }
}

/**
 * Scan `{saveFolder}/{company}/` folders on disk.
 */
function scanSaveFolder(saveFolder) {
  const items = [];
  if (!saveFolder || typeof saveFolder !== 'string' || !fs.existsSync(saveFolder)) {
    return items;
  }

  let entries;
  try {
    entries = fs.readdirSync(saveFolder, { withFileTypes: true });
  } catch (err) {
    console.error('scanSaveFolder: cannot read save folder:', err);
    return items;
  }

  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const companyPath = path.join(saveFolder, e.name);
    const disk = scanCompanyFolder(companyPath);
    if (!disk) continue;
    items.push(processRowFromDisk(
      e.name,
      toRelativePath(saveFolder, companyPath),
      disk,
      companyPath
    ));
  }

  items.sort((a, b) => (b.date || 0) - (a.date || 0));
  return items;
}

/** Scan the save folder; company rows come from disk only (no local store). */
function loadProcesses(_profileId, saveFolder) {
  if (!saveFolder || typeof saveFolder !== 'string' || !fs.existsSync(saveFolder)) {
    return [];
  }
  const rows = scanSaveFolder(saveFolder);
  // Resumes Auto apply exported before job links were saved: their job is still known to the
  // extension bridge, so its link is filled in (and saved in the folder from now on).
  const known = extensionBridge && typeof extensionBridge.exportedLinks === 'function' ? extensionBridge.exportedLinks() : [];
  if (known.length) {
    const byFolder = new Map(known.map(item => [path.resolve(item.folder), cleanJobUrl(item.url)]));
    for (const row of rows) {
      if (row.jobUrl || !row.folderPath) continue;
      const url = byFolder.get(path.resolve(row.folderPath));
      if (!url) continue;
      row.jobUrl = url;
      try { writeJobLink(row.folderPath, url); } catch (_) { /* shown now; saved next time */ }
    }
  }
  return rows;
}

/** Save (or, with an empty link, remove) the job link of one application folder. */
function setProcessJobLink(saveFolder, relativePath, rawUrl) {
  if (!saveFolder || typeof saveFolder !== 'string') return { error: 'No save folder.' };
  const folderPath = resolveRelativePath(saveFolder, relativePath);
  if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return { error: 'This application folder no longer exists.' };
  const text = String(rawUrl || '').trim();
  const url = cleanJobUrl(text);
  if (text && !url) return { error: 'Enter a full link starting with http:// or https://.' };
  try {
    writeJobLink(folderPath, url);
    return { ok: true, jobUrl: url };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
}

function syncProcesses(profileId, saveFolder) {
  return loadProcesses(profileId, saveFolder);
}

function readJdFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) {
    return { error: 'Invalid path' };
  }
  try {
    return { content: fs.readFileSync(filePath, 'utf-8') };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
}

function readResumeFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) {
    return { error: 'Invalid path' };
  }
  try {
    return { data: fs.readFileSync(filePath) };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
}

function openFolder(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath) {
    return { error: 'Invalid path' };
  }
  try {
    if (!fs.existsSync(folderPath)) {
      return { error: 'Folder not found' };
    }
    if (!fs.statSync(folderPath).isDirectory()) {
      return { error: 'Not a folder' };
    }
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
  const openErr = shell.openPath(folderPath);
  return openErr ? { error: openErr } : { ok: true };
}

function localDateKey(ms) {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateKey(str) {
  if (typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const test = new Date(y, mo - 1, d);
  if (test.getFullYear() !== y || test.getMonth() !== mo - 1 || test.getDate() !== d) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function filterProcessesByDate(saveFolder, dateKey) {
  return scanSaveFolder(saveFolder).filter((p) => localDateKey(p.date) === dateKey);
}

function isIgnoredImportDir(name) {
  return !name || name === '__MACOSX' || name.startsWith('.');
}

function nameSlugPart(raw) {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Build `firstname-lastname-YYYY-MM-DD` (no extension). */
function buildApplicationsZipBaseName(firstName, lastName, dateKey) {
  const first = nameSlugPart(firstName);
  const last = nameSlugPart(lastName);
  if (!first || !last) return null;
  return `${first}-${last}-${dateKey}`;
}

function dateKeyFromZipPath(zipPath) {
  const base = path.basename(zipPath, path.extname(zipPath));
  const dated = /-(\d{4}-\d{2}-\d{2})$/i.exec(base);
  if (dated) {
    const key = parseDateKey(dated[1]);
    if (key) return key;
  }
  const legacy = /^applications-(\d{4}-\d{2}-\d{2})$/i.exec(base);
  if (legacy) return parseDateKey(legacy[1]);
  return null;
}

async function exportProcessesZip(parentWin, saveFolder, dateKeyRaw, firstName, lastName) {
  if (!saveFolder || typeof saveFolder !== 'string') {
    return { error: 'No save folder configured.', code: 'NO_SAVE_FOLDER' };
  }
  if (!fs.existsSync(saveFolder)) {
    return { error: 'Save folder does not exist.', code: 'SAVE_FOLDER_MISSING' };
  }
  const dateKey = parseDateKey(dateKeyRaw);
  if (!dateKey) {
    return { error: 'Invalid date. Use YYYY-MM-DD.', code: 'INVALID_DATE' };
  }

  const companies = filterProcessesByDate(saveFolder, dateKey);
  if (companies.length === 0) {
    return {
      error: `No applications found for ${dateKey}.`,
      code: 'EMPTY',
    };
  }

  const zipBaseName = buildApplicationsZipBaseName(firstName, lastName, dateKey);
  if (!zipBaseName) {
    return {
      error: 'Set first and last name on this profile before exporting.',
      code: 'NO_PROFILE_NAME',
    };
  }

  const result = await dialog.showSaveDialog(parentWin || null, {
    title: 'Export applications',
    defaultPath: `${zipBaseName}.zip`,
    filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  try {
    const zip = new AdmZip();
    const manifest = {
      $schema: PROCESS_EXPORT_SCHEMA,
      version: PROCESS_EXPORT_VERSION,
      exportDate: dateKey,
      exportedAt: new Date().toISOString(),
      firstName: nameSlugPart(firstName),
      lastName: nameSlugPart(lastName),
      fileName: `${zipBaseName}.zip`,
      companies: companies.map((p) => ({
        name: p.companyName,
        date: localDateKey(p.date),
      })),
    };

    for (const p of companies) {
      zip.addLocalFolder(p.folderPath, p.companyName);
    }
    zip.addFile(
      'manifest.json',
      Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8')
    );
    zip.writeZip(result.filePath);

    return {
      ok: true,
      path: result.filePath,
      count: companies.length,
      date: dateKey,
    };
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'WRITE_FAILED',
    };
  }
}

async function pickImportZipFile(parentWin) {
  const result = await dialog.showOpenDialog(parentWin || null, {
    title: 'Choose applications ZIP',
    filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths || !result.filePaths.length) {
    return { canceled: true };
  }
  return { ok: true, path: result.filePaths[0] };
}

function resolveImportDateKey(zipPath, manifest) {
  if (manifest && manifest.exportDate) {
    const fromManifest = parseDateKey(manifest.exportDate);
    if (fromManifest) return fromManifest;
  }
  return dateKeyFromZipPath(zipPath);
}

function readImportZipContents(saveFolder, zipPath) {
  if (!saveFolder || typeof saveFolder !== 'string') {
    return { error: 'No save folder configured.', code: 'NO_SAVE_FOLDER' };
  }
  if (!fs.existsSync(saveFolder)) {
    return { error: 'Save folder does not exist.', code: 'SAVE_FOLDER_MISSING' };
  }
  if (typeof zipPath !== 'string' || !zipPath || !fs.existsSync(zipPath)) {
    return { error: 'ZIP file not found.', code: 'NOT_FOUND' };
  }

  let tmpDir = null;
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-import-'));
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpDir, true);

    let manifest = null;
    const manifestPath = path.join(tmpDir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      } catch (_) {
        manifest = null;
      }
    }

    const dateKey = resolveImportDateKey(zipPath, manifest);
    if (!dateKey) {
      return {
        error:
          'Could not determine the archive date. Name the file firstname-lastname-YYYY-MM-DD.zip ' +
          'or use a ZIP exported from Resume Manager.',
        code: 'NO_DATE',
      };
    }

    const allowedNames = new Set();
    if (manifest && Array.isArray(manifest.companies)) {
      for (const c of manifest.companies) {
        if (!c || typeof c.name !== 'string') continue;
        if (c.date && c.date !== dateKey) continue;
        allowedNames.add(c.name);
      }
    }

    const entries = fs.readdirSync(tmpDir, { withFileTypes: true });
    const companyDirs = entries
      .filter((e) => e.isDirectory() && !isIgnoredImportDir(e.name))
      .map((e) => e.name)
      .filter((name) => allowedNames.size === 0 || allowedNames.has(name));

    if (companyDirs.length === 0) {
      return {
        error: `No company folders found in the archive for ${dateKey}.`,
        code: 'EMPTY_ARCHIVE',
      };
    }

    const companies = [];
    const newItems = [];

    for (const name of companyDirs) {
      const safeName = safePathSegment(name);
      const srcPath = path.join(tmpDir, name);

      if (!safeName) {
        companies.push({ name, status: 'duplicate', reason: 'invalid name' });
        continue;
      }
      if (!isPathInside(tmpDir, srcPath)) {
        companies.push({ name: safeName, status: 'duplicate', reason: 'invalid path' });
        continue;
      }

      const existing = findExistingCompanyFolder(saveFolder, safeName);
      const dupInBatch = newItems.find((t) => t.name === safeName);

      if (existing || dupInBatch) {
        companies.push({
          name: safeName,
          status: 'duplicate',
          existingName: existing ? path.basename(existing) : dupInBatch.name,
          srcPath,
        });
        continue;
      }

      newItems.push({ name: safeName, srcPath });
      companies.push({ name: safeName, status: 'new', srcPath });
    }

    return {
      ok: true,
      date: dateKey,
      fileName: path.basename(zipPath),
      companies,
      newCount: newItems.length,
      duplicateCount: companies.filter((c) => c.status === 'duplicate').length,
      newItems,
      tmpDir,
    };
  } catch (err) {
    if (tmpDir) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
    return {
      error: err && err.message ? err.message : String(err),
      code: 'READ_FAILED',
    };
  }
}

function cleanupImportTemp(tmpDir) {
  if (!tmpDir) return;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

function analyzeZipForImport(saveFolder, zipPath) {
  const result = readImportZipContents(saveFolder, zipPath);
  if (result.error) return result;
  cleanupImportTemp(result.tmpDir);
  return {
    ok: true,
    date: result.date,
    fileName: result.fileName,
    zipPath,
    companies: result.companies,
    newCount: result.newCount,
    duplicateCount: result.duplicateCount,
  };
}

function importProcessesZip(saveFolder, zipPath, importNames) {
  const result = readImportZipContents(saveFolder, zipPath);
  if (result.error) return result;

  const { tmpDir, date, companies } = result;
  const srcByName = new Map();
  for (const c of companies) {
    if (c.srcPath && c.name) srcByName.set(c.name, c.srcPath);
  }

  const selectedNames = Array.isArray(importNames)
    ? importNames.filter((n) => typeof n === 'string' && n)
    : companies.filter((c) => c.status === 'new').map((c) => c.name);

  const skipped = companies.length - selectedNames.length;

  try {
    let imported = 0;
    const importedNames = [];
    for (const name of selectedNames) {
      const srcPath = srcByName.get(name);
      if (!srcPath) continue;
      const destPath = path.join(saveFolder, name);
      if (!isPathInside(saveFolder, destPath)) continue;
      if (fs.existsSync(destPath)) continue;
      fs.cpSync(srcPath, destPath, { recursive: true });
      imported += 1;
      importedNames.push(name);
    }

    return {
      ok: true,
      imported,
      skipped,
      importedNames,
      date,
    };
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'IMPORT_FAILED',
    };
  } finally {
    cleanupImportTemp(tmpDir);
  }
}

/**
 * Confirm `child` resolves to a path that is strictly inside `parent`.
 * Used to prevent rename/delete from escaping the configured save folder.
 */
function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function deleteProcessFolder(profileId, saveFolder, relativePath) {
  if (!saveFolder || typeof saveFolder !== 'string') {
    return { error: 'No save folder configured.', code: 'NO_SAVE_FOLDER' };
  }
  if (!relativePath || typeof relativePath !== 'string') {
    return { error: 'Invalid folder path.', code: 'INVALID_PATH' };
  }
  const folderPath = resolveRelativePath(saveFolder, relativePath);
  if (!folderPath) {
    return { error: 'Refused to delete a path outside the save folder.', code: 'INVALID_PATH' };
  }
  if (!fs.existsSync(folderPath)) {
    return { ok: true, alreadyGone: true };
  }
  try {
    fs.rmSync(folderPath, { recursive: true, force: true });
    removeEmptyParentDirs(path.dirname(folderPath), saveFolder);
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'DELETE_FAILED',
    };
  }
  return { ok: true };
}

function renameProcessFolder(profileId, saveFolder, relativePath, newNameRaw) {
  if (!saveFolder || typeof saveFolder !== 'string') {
    return { error: 'No save folder configured.', code: 'NO_SAVE_FOLDER' };
  }
  if (!relativePath || typeof relativePath !== 'string') {
    return { error: 'Invalid folder path.', code: 'INVALID_PATH' };
  }
  const oldPath = resolveRelativePath(saveFolder, relativePath);
  if (!oldPath) {
    return { error: 'Refused to rename outside the save folder.', code: 'INVALID_PATH' };
  }
  const oldName = path.basename(oldPath);
  const newName = safePathSegment(newNameRaw);
  if (!newName) {
    return { error: 'New name is empty or invalid.', code: 'EMPTY_NAME' };
  }
  if (newName === oldName) {
    return {
      ok: true,
      path: oldPath,
      name: oldName,
      relativePath: toRelativePath(saveFolder, oldPath),
      unchanged: true,
    };
  }

  const parentDir = path.dirname(oldPath);
  const newPath = path.join(parentDir, newName);
  if (!isPathInside(saveFolder, oldPath) || !isPathInside(saveFolder, newPath)) {
    return { error: 'Refused to rename outside the save folder.', code: 'INVALID_PATH' };
  }

  if (!fs.existsSync(oldPath)) {
    return { error: 'Original folder no longer exists.', code: 'NOT_FOUND' };
  }
  if (fs.existsSync(newPath)) {
    return {
      error: duplicateCompanyMessage(newName, newPath),
      code: 'DUPLICATE',
      path: newPath,
    };
  }

  const conflicting = findExistingCompanyFolder(saveFolder, newName, oldPath);
  if (conflicting) {
    return {
      error: duplicateCompanyMessage(newName, conflicting),
      code: 'DUPLICATE',
      path: conflicting,
    };
  }

  try {
    fs.renameSync(oldPath, newPath);
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'RENAME_FAILED',
    };
  }

  const newRelativePath = toRelativePath(saveFolder, newPath);

  return { ok: true, path: newPath, name: newName, relativePath: newRelativePath };
}

/**
 * Render the given HTML to a PDF buffer using a hidden BrowserWindow.
 * Used by the live preview - returns the PDF data instead of saving it.
 */
async function renderPdfBuffer(html) {
  if (!html || typeof html !== 'string') {
    return { error: 'Empty HTML' };
  }

  const tmpFile = path.join(
    app.getPath('temp'),
    `resume-preview-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
  );

  let win;
  try {
    fs.writeFileSync(tmpFile, html, 'utf-8');

    win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });

    await win.loadFile(tmpFile);

    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    return { data: pdfBuffer };
  } catch (err) {
    console.error('renderPdfBuffer failed:', err);
    return { error: err && err.message ? err.message : String(err) };
  } finally {
    if (win && !win.isDestroyed()) win.close();
    try { fs.unlinkSync(tmpFile); } catch (_) { /* ignore */ }
  }
}

/**
 * Strip / collapse characters that aren't valid for a folder or file name on
 * Windows / macOS / Linux. Returns a trimmed string capped to a sane length.
 */
function safePathSegment(name) {
  return String(name == null ? '' : name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_') // illegal on Windows + control chars
    .replace(/^\.+|\.+$/g, '') // leading/trailing dots
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * Render `html` to a PDF and save it under
 * `{saveFolder}/{companyName}/{fileName}`.
 */
async function exportPdf(args) {
  const html = (args && typeof args.html === 'string') ? args.html : '';
  if (!html) return { error: 'Empty HTML', code: 'EMPTY_HTML' };

  const saveFolder = (args && typeof args.saveFolder === 'string') ? args.saveFolder.trim() : '';
  const companyRaw = (args && typeof args.companyName === 'string') ? args.companyName : '';
  const fileNameRaw = (args && typeof args.fileName === 'string') ? args.fileName : 'resume.pdf';
  const jd = (args && typeof args.jd === 'string') ? args.jd : '';
  const profileId = (args && typeof args.profileId === 'string') ? args.profileId : '';
  const profile = readProfiles().find(p => p.id === profileId);
  if (!profile) return { error: 'Profile not found.', code: 'INVALID_PROFILE' };
  let docxBuffer;
  try {
    Resume.validate(args.resumeData, profile);
    docxBuffer = buildDocx(args.useJsonEmployerNames ? {...profile, useJsonEmployerNames:true} : profile, args.resumeData, args.style);
  } catch (err) {
    return { error: err.message, code: 'INVALID_RESUME' };
  }

  if (!saveFolder) {
    return {
      error: 'No save folder is configured for this profile. Set one in the profile editor.',
      code: 'NO_SAVE_FOLDER',
    };
  }
  if (!fs.existsSync(saveFolder)) {
    return {
      error: `Save folder does not exist: ${saveFolder}`,
      code: 'SAVE_FOLDER_MISSING',
    };
  }
  let saveStat;
  try { saveStat = fs.statSync(saveFolder); } catch (_) { saveStat = null; }
  if (!saveStat || !saveStat.isDirectory()) {
    return {
      error: `Save path is not a folder: ${saveFolder}`,
      code: 'SAVE_FOLDER_NOT_DIR',
    };
  }

  const company = safePathSegment(companyRaw);
  if (!company) {
    return {
      error: 'Company name is empty or invalid.',
      code: 'EMPTY_COMPANY',
    };
  }

  let fileName = safePathSegment(fileNameRaw.replace(/\.pdf$/i, '')) + '.pdf';
  if (fileName === '.pdf') fileName = 'resume.pdf';

  // Replacing a job's resume writes into the folder it already has, directly inside the
  // save folder, instead of creating a new one.
  const replaceRaw = (args && typeof args.replaceIn === 'string') ? args.replaceIn : '';
  const replaceIn = replaceRaw && path.dirname(path.resolve(replaceRaw)) === path.resolve(saveFolder)
    && fs.existsSync(replaceRaw) && fs.statSync(replaceRaw).isDirectory() ? path.resolve(replaceRaw) : '';
  if (replaceRaw && !replaceIn) return { error: 'The resume folder for this job no longer exists. Start the job over to export again.', code: 'REPLACE_FOLDER_MISSING' };
  const companyFolder = replaceIn || path.join(saveFolder, company);
  const existingCompanyFolder = replaceIn ? null : findExistingCompanyFolder(saveFolder, company);
  if (existingCompanyFolder) {
    return {
      error: duplicateCompanyMessage(company, existingCompanyFolder),
      code: 'DUPLICATE_FOLDER',
      path: existingCompanyFolder,
    };
  }

  const tmpFile = path.join(
    app.getPath('temp'),
    `resume-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
  );

  let win;
  let folderCreated = false;
  try {
    if (!replaceIn) {
      fs.mkdirSync(companyFolder, { recursive: false });
      folderCreated = true;
    }

    fs.writeFileSync(tmpFile, html, 'utf-8');

    win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });

    await win.loadFile(tmpFile);

    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    const outPath = path.join(companyFolder, fileName);
    const docxPath = path.join(companyFolder, fileName.replace(/\.pdf$/i, '.docx'));
    fs.writeFileSync(docxPath, docxBuffer);
    fs.writeFileSync(outPath, pdfBuffer);

    let jdPath = null;
    let jdError = null;
    if (jd && jd.trim()) {
      jdPath = path.join(companyFolder, 'JD.txt');
      try {
        fs.writeFileSync(jdPath, jd, 'utf-8');
      } catch (jdErr) {
        // Don't fail the whole export if the JD file can't be written;
        // surface it via the result so the renderer can warn the user.
        console.error('Failed to write JD.txt:', jdErr);
        jdError = jdErr && jdErr.message ? jdErr.message : String(jdErr);
        jdPath = null;
      }
    }

    // The job posting's link, when the export knows it (Auto apply always does).
    const jobUrl = cleanJobUrl(args && args.jobUrl);
    if (jobUrl) {
      try { writeJobLink(companyFolder, jobUrl); } catch (linkErr) { console.error('Failed to write job link:', linkErr); }
    }

    return { path: outPath, docxPath, folder: companyFolder, jdPath, jdError: jdError || undefined };
  } catch (err) {
    console.error('exportPdf failed:', err);
    if (folderCreated) {
      try {
        for (const name of [fileName, fileName.replace(/\.pdf$/i, '.docx')]) {
          const partial = path.join(companyFolder, name);
          if (fs.existsSync(partial)) fs.unlinkSync(partial);
        }
        const entries = fs.readdirSync(companyFolder);
        if (entries.length === 0) fs.rmdirSync(companyFolder);
      } catch (_) { /* ignore cleanup failure */ }
    }
    return {
      error: err && err.message ? err.message : String(err),
      code: 'PDF_RENDER_FAILED',
    };
  } finally {
    if (win && !win.isDestroyed()) win.close();
    try { fs.unlinkSync(tmpFile); } catch (_) { /* ignore */ }
  }
}

/**
 * Open the native folder picker so the user can choose where to save PDFs
 * for a given profile.
 */
async function pickFolder(parentWin, defaultPath) {
  const opts = {
    title: 'Choose folder for exported PDFs',
    properties: ['openDirectory', 'createDirectory'],
  };
  if (defaultPath && typeof defaultPath === 'string') {
    opts.defaultPath = defaultPath;
  }
  const result = await dialog.showOpenDialog(parentWin || null, opts);
  if (result.canceled || !result.filePaths || !result.filePaths[0]) {
    return { canceled: true };
  }
  return { path: result.filePaths[0] };
}

// ----------------------------------------------------------------------------
// Backup / Restore
// ----------------------------------------------------------------------------

const BACKUP_SCHEMA = 'resume-manager-backup';
const BACKUP_VERSION = 1;

/**
 * Read every text file in a directory (non-recursive) into a key/value map
 * keyed by the file's basename (sans extension). Returns {} if the dir
 * doesn't exist or can't be read.
 */
function readDirToMap(dir, ext) {
  if (!fs.existsSync(dir)) return {};
  const out = {};
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return {};
  }
  for (const e of entries) {
    if (!e.isFile()) continue;
    if (ext && !e.name.toLowerCase().endsWith(ext)) continue;
    const id = ext ? e.name.slice(0, -ext.length) : e.name;
    try {
      out[id] = fs.readFileSync(path.join(dir, e.name), 'utf-8');
    } catch (_) { /* skip unreadable */ }
  }
  return out;
}

function gatherBackup() {
  // Decrypted, as backups have always carried them: a backup must restore on another computer,
  // whose key store cannot open this one's encrypted values.
  const profiles = readProfiles();

  const resumesText = readDirToMap(getResumesDir(), '.json');
  const resumes = {};
  for (const [id, raw] of Object.entries(resumesText)) {
    try { resumes[id] = JSON.parse(raw); } catch (_) { /* skip corrupt */ }
  }

  const prompts = readDirToMap(getPromptsDir(), '.txt');
  const jds = readDirToMap(getJdsDir(), '.txt');

  return {
    $schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    app: { name: 'Resume Manager', version: app.getVersion() },
    profiles,
    resumes,
    prompts,
    jds,
    // Manage process / company applications live in each profile's save
    // folder on disk — not included in backup.
    // `styles` is a renderer-side concept (localStorage) - the renderer
    // injects it before sending the payload to `backup:save`.
  };
}

function validateBackup(payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Backup file is not a valid JSON object.' };
  }
  if (payload.$schema !== BACKUP_SCHEMA) {
    return { valid: false, error: 'File is not a Resume Manager backup.' };
  }
  if (typeof payload.version !== 'number' || payload.version > BACKUP_VERSION) {
    return {
      valid: false,
      error: `Unsupported backup version: ${payload.version}. This app understands up to v${BACKUP_VERSION}.`,
    };
  }
  if (!Array.isArray(payload.profiles)) {
    return { valid: false, error: 'Backup is missing the profiles list.' };
  }
  return { valid: true };
}

/**
 * Wipe-and-restore. Replaces per-profile app data and `profiles.json`.
 * Company applications are read from each profile's save folder, not restored here.
 */
function applyBackup(payload) {
  const validation = validateBackup(payload);
  if (!validation.valid) {
    return { error: validation.error, code: 'INVALID_BACKUP' };
  }

  const counts = { profiles: 0, resumes: 0, prompts: 0, jds: 0 };

  try {
    writeFileAtomic(getProfilesPath(), JSON.stringify(sealProfiles(payload.profiles, safeStorage), null, 2));
    counts.profiles = payload.profiles.length;

    for (const [dir, ext, dataKey, mode] of [
      [getResumesDir(), '.json', 'resumes', 'json'],
      [getPromptsDir(), '.txt', 'prompts', 'text'],
      [getJdsDir(), '.txt', 'jds', 'text'],
    ]) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      fs.mkdirSync(dir, { recursive: true });
      const map = (payload[dataKey] && typeof payload[dataKey] === 'object')
        ? payload[dataKey]
        : {};
      for (const [rawId, value] of Object.entries(map)) {
        const id = safeId(rawId);
        if (!id) continue;
        const filePath = path.join(dir, `${id}${ext}`);
        const text = mode === 'json'
          ? JSON.stringify(value, null, 2)
          : String(value == null ? '' : value);
        try {
          fs.writeFileSync(filePath, text, 'utf-8');
          counts[dataKey]++;
        } catch (err) {
          console.error(`Failed to restore ${dataKey}/${id}:`, err);
        }
      }
    }

    // Drop legacy local process metadata; Manage reads the save folder instead.
    try { fs.rmSync(getProcessesDir(), { recursive: true, force: true }); } catch (_) { /* ignore */ }
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'WRITE_FAILED',
    };
  }

  return { ok: true, counts };
}

async function saveBackupFile(parentWin, payload) {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Empty backup payload.', code: 'EMPTY' };
  }
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const result = await dialog.showSaveDialog(parentWin || null, {
    title: 'Save backup',
    defaultPath: `resume-manager-backup-${stamp}.json`,
    filters: [{ name: 'Resume Manager backup', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  try {
    fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf-8');
    return { ok: true, path: result.filePath };
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: 'WRITE_FAILED',
    };
  }
}

async function pickBackupFile(parentWin) {
  const result = await dialog.showOpenDialog(parentWin || null, {
    title: 'Open backup file',
    properties: ['openFile'],
    filters: [
      { name: 'Resume Manager backup', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths || !result.filePaths[0]) {
    return { canceled: true };
  }
  const filePath = result.filePaths[0];
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (err) {
    return {
      error: `Could not parse backup file: ${err.message || err}`,
      code: 'PARSE_FAILED',
    };
  }
  const validation = validateBackup(parsed);
  if (!validation.valid) {
    return { error: validation.error, code: 'INVALID_BACKUP' };
  }
  return { ok: true, path: filePath, payload: parsed };
}

// Two people's applications at once: open the app again and a second window joins the running
// one, so each window works a profile of its own and its own paired Chrome while they share
// everything behind them - the same profiles, jobs, exported resumes and discovery database.
let mainWindow = null;
const appWindows = new Set();
// The window running each profile's board. Automatic mode belongs to one window at a time: the
// window that opened the profile first keeps it, so the same job is never sent twice. A second
// window may still watch that profile and do its steps by hand.
const driving = new Map();
const windowOf = profileId => {
  const win = profileId && driving.get(profileId);
  return win && !win.isDestroyed() ? win : null;
};
function claimProfile(profileId, win) {
  if (!profileId || !win || win.isDestroyed()) return {driving:false};
  const held = windowOf(profileId);
  if (held && held !== win) return {driving:false};
  driving.set(profileId, win);
  return {driving:true};
}
function releaseProfile(profileId, win) {
  if (windowOf(profileId) === win) driving.delete(profileId);
  return {driving:false};
}
// The usable area (no taskbar) of the screen a job's Chrome window opens on: with two or more
// monitors, the one opposite the window that runs this profile, so the board stays in view; with
// one, that screen. Falls back to the app's first window, and to nothing at all while the app has
// no window: then the browser chooses for itself.
// The app window a profile's jobs belong with: the one running it, or else the app's first.
function appWindowFor(profileId) {
  const win = windowOf(profileId) || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null) || [...appWindows][0];
  return win && !win.isDestroyed() ? win : null;
}
const desktops = createDesktops({log: message => console.warn(message)});
function appScreenArea(profileId) {
  const win = appWindowFor(profileId);
  if (!win || win.isDestroyed()) return null;
  try {
    // Job windows open on the screen opposite the app, so they never cover it: with several
    // monitors, the one whose centre is farthest from the app's own screen; with one, that one.
    const own = screen.getDisplayMatching(win.getBounds());
    const centre = d => ({x:d.bounds.x + d.bounds.width / 2, y:d.bounds.y + d.bounds.height / 2});
    const distance = d => {const a = centre(d), b = centre(own);return Math.hypot(a.x - b.x, a.y - b.y);};
    const others = own ? screen.getAllDisplays().filter(d => d.id !== own.id) : [];
    const display = others.length ? others.sort((a, b) => distance(b) - distance(a))[0] : own;
    const area = display && display.workArea;
    if (!area || !(area.width > 0) || !(area.height > 0)) return null;
    return {left:Math.round(area.x), top:Math.round(area.y), width:Math.round(area.width), height:Math.round(area.height)};
  } catch (_) {return null;}
}
// ---------- The password job sites are signed in with ----------
// Never in profiles.json: encrypted with the operating system's own key store (Electron's
// safeStorage, which uses the Windows credential store, the macOS keychain or the Linux keyring)
// and kept in a file of its own. A profile that travels - to the browser, to ChatGPT, to a
// backup - never carries it. Without an encrypting key store the app refuses to keep it at all
// rather than write it in the clear.
const credentialsPath = () => path.join(app.getPath('userData'), 'site-credentials.json');
function readCredentials() {
  try {return JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')) || {};} catch (_) {return {};}
}
function sitePassword(profileId) {
  const saved = readCredentials()[profileId];
  if (!saved || typeof saved !== 'string') return '';
  try {return safeStorage.decryptString(Buffer.from(saved, 'base64'));} catch (_) {return '';}
}
function saveSitePassword(profileId, password) {
  if (!profileId) return {error:'Choose a profile first.'};
  const all = readCredentials();
  if (!String(password || '')) {
    delete all[profileId];
    writeFileAtomic(credentialsPath(), JSON.stringify(all, null, 2), {encoding:'utf8', mode:0o600});
    return {saved:false};
  }
  if (!safeStorage.isEncryptionAvailable()) return {error:'This computer has no key store to encrypt the password with, so it is not saved. Sign in to job sites yourself.'};
  all[profileId] = safeStorage.encryptString(String(password)).toString('base64');
  writeFileAtomic(credentialsPath(), JSON.stringify(all, null, 2), {encoding:'utf8', mode:0o600});
  return {saved:true};
}
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 820,
    minHeight: 600,
    backgroundColor: '#0f1115',
    title: 'Resume Manager',
    // Window/taskbar icon when running unpackaged; the built .exe uses build/icon.ico.
    icon: path.join(__dirname, '../icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Tells the page whether this computer may use the JD-driven prompt (see machine.js).
      additionalArguments: Resume.features.jdDriven ? ['--rm-jd-driven'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Automatic mode runs in this page and keeps going while the window is hidden in the tray.
      backgroundThrottling: false,
    },
  });

  win.setMenuBarVisibility(false);
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = win;
  appWindows.add(win);
  // The close button puts the window away in the tray; the app goes on running. Only Quit in
  // the tray icon's menu ends it.
  // Windows shutting down or signing out: the window closes for real.
  win.on('session-end', () => {quitting = true;});
  win.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({title:'Resume Manager is still running', body:'It keeps working in the tray. Right-click its tray icon and choose Quit to close it and its Chrome windows.', icon:appIcon()}).show();
    }
  });
  win.on('closed', () => {
    appWindows.delete(win);
    // Its profile is free for another window to run.
    for (const [profileId, owner] of [...driving]) if (owner === win) driving.delete(profileId);
    if (mainWindow === win) mainWindow = [...appWindows][0] || null;
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}
// Opening the app again is a second window of the one already running, not a second copy of it:
// the windows share one set of profiles and one connection service, so both profiles' boards
// run at the same time without either writing over the other.
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
// A window put away in the tray comes back when the app is opened again; with every window
// already showing, opening it again adds a window, as before.
app.on('second-instance', () => {
  if (!app.isReady()) return;
  if ([...appWindows].some(win => !win.isDestroyed() && !win.isVisible())) showWindows();
  else createWindow();
});
// ---------- Tray ----------
// The app lives in the tray: closing a window hides it, a click on the tray icon brings the
// windows back, and Quit in its right-click menu ends the app and closes the Chrome windows it
// opened (see before-quit).
let tray = null, quitting = false, trayHintShown = false;
const appIcon = () => nativeImage.createFromPath(path.join(__dirname, '../icon.png'));
function showWindows() {
  const windows = [...appWindows].filter(win => !win.isDestroyed());
  if (!windows.length) {createWindow();return;}
  for (const win of windows) {if (win.isMinimized()) win.restore();win.show();}
  windows.at(-1).focus();
}
function createTray() {
  if (tray) return;
  tray = new Tray(appIcon().resize({width:16, height:16}));
  tray.setToolTip('Resume Manager');
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'Open Resume Manager', click:showWindows},
    {type:'separator'},
    {label:'Quit Resume Manager', click:() => app.quit()},
  ]));
  tray.on('click', showWindows);
}
// ---------- Notifications ----------
// A job that comes to need you: a Windows notification, like a new chat message. Clicking it
// brings back the window that sent it and opens that job's details there.
const notifications = new Set();
function notifyJob(sender, {title, body, profileId, jobId} = {}) {
  if (!Notification.isSupported()) return false;
  const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const note = new Notification({title:clean(title, 120) || 'Resume Manager', body:clean(body, 300), icon:appIcon()});
  // Held until it is dealt with: a notification that is collected loses its click.
  notifications.add(note);
  const forget = () => notifications.delete(note);
  note.on('click', () => {
    forget();
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed()) {showWindows();return;}
    if (win.isMinimized()) win.restore();
    win.show();win.focus();
    win.webContents.send('app:open-job', {profileId:clean(profileId, 200), jobId:clean(jobId, 200)});
  });
  note.on('close', forget);
  note.show();
  return true;
}
// The Chrome windows this app opened for its jobs close with it: the browsers are told, and
// given a few seconds to do it. However the app is closed, it closes - a browser that does not
// answer in time simply keeps its windows, and the board offers Reopen windows next time.
// The local connection service is stopped only after the browsers have heard (it used to be
// stopped in the same moment, before the message could reach them).
let tidyingUp = false, tidiedUp = false;
app.on('before-quit', event => {
  quitting = true;
  if (tidiedUp) return;
  event.preventDefault();
  if (tidyingUp) return;
  tidyingUp = true;
  const finish = () => {
    if (tidiedUp) return;
    tidiedUp = true;
    if (extensionBridge) extensionBridge.stop().catch(() => {});
    if (discovery) discovery.close().catch(() => {});
    desktops.stop();
    if (answerInbox) answerInbox.flush();
    if (tray) {tray.destroy();tray = null;}
    app.quit();
  };
  (extensionBridge ? extensionBridge.closeBrowserWindows() : Promise.resolve()).catch(() => {}).finally(finish);
  setTimeout(finish, 6000);
});
app.whenReady().then(async () => {
  // A second launch handed its window to the app already running (see second-instance).
  if (!singleInstance) return;
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  // Windows shows a notification under the app's own name only with this set. The installer's
  // shortcut carries the same id; run from source, the Electron executable stands in.
  app.setAppUserModelId(app.isPackaged ? 'com.resumemanage.app' : process.execPath);
  // Profiles saved before their SSN, licence and date of birth were encrypted are re-saved once,
  // encrypted. Nothing else in them changes.
  try {
    const raw = JSON.parse(fs.readFileSync(getProfilesPath(), 'utf-8'));
    if (hasPlainSensitive(raw) && safeStorage.isEncryptionAvailable()) writeProfiles(openProfiles(raw, safeStorage));
  } catch (_) { /* no profiles yet, or unreadable: readProfiles reports it */ }
  issueLog = createIssueLog({dir: path.join(app.getPath('userData'), 'logs'), appVersion: app.getVersion()});
  answerInbox = createAnswerInbox({file: path.join(app.getPath('userData'), 'answer-inbox.json')});
  extensionBridge = createExtensionBridge({
    answerInbox,
    statePath: path.join(app.getPath('userData'), 'extension-bridge.json'),
    getProfiles: readProfiles,
    buildPrompt,
    // Whether this company's folder is already taken by another application, so a company typed
    // for a job that has not exported yet is refused there rather than at the export.
    appArea: appScreenArea,
    // Job windows open on the virtual desktop the app is on (see desktops.js).
    desktop: {
      status: async profileId => {const win = appWindowFor(profileId);return win ? desktops.status(win) : {known:false};},
      place: async (profileId, marker) => {const win = appWindowFor(profileId);return win ? desktops.place(win, marker) : {moved:false, reason:'the app has no window'};},
    },
    // Read when a job reaches a sign-in or sign-up page, and never sent with anything else.
    sitePassword,
    // Why jobs stop, for diagnosing and fixing them: logs/issues-DAY.jsonl (see issue-log.js).
    issueLog,
    companyTaken: (profile, company) => {
      const saveFolder = profile && profile.saveFolder;
      if (!saveFolder) return '';
      const found = checkCompanyDuplicate(saveFolder, company);
      return found.duplicate ? found.message : '';
    },
    exportResume: async (profile, response, job, {replace = false} = {}) => {
      const resume = Resume.parse(response, profile);
      // The hiring company is never read off the job site: it is the one you typed for this job
      // (the "Company name needed" dialog, or the company on its card), or else the one
      // ChatGPT's resume JSON names. Yours wins, because you typed it for this job's resume and
      // folder. With neither, nothing is exported: the company is the resume's own heading and
      // the name of the folder this job's files live in, so the job waits for you to type it
      // (see setCompany in extension-bridge.js) instead of becoming a "No company" folder.
      const named = String(resume.company || '').trim(), typed = String(job.company || '').trim();
      const company = safePathSegment(typed) ? typed : safePathSegment(named) ? named : '';
      if (!company) return {error:'This job has no hiring company yet: ChatGPT\'s resume names none and none was typed for the job.', code:'COMPANY_NEEDED'};
      resume.company = company;
      const folder = company;
      const result = await exportPdf({
        html: renderExtensionResume({...profile, useJsonEmployerNames:true}, resume, job.style),
        saveFolder: profile.saveFolder,
        companyName: folder,
        fileName: 'resume.pdf',
        jd: job.jd, jobUrl: job.url, profileId: profile.id, resumeData: resume, style: job.style, useJsonEmployerNames:true,
        ...(replace && job.files && job.files.folder ? {replaceIn: job.files.folder} : {}),
      });
      if (result.error) return result;
      return {resume, files:result};
    },
  });
  // Questions for you starts with the ones the issue log already holds (once).
  try {answerInbox.seed(issueLog.read ? issueLog.read() : [], extensionBridge.profileOfJob);} catch (_) { /* filled from new jobs instead */ }
  await extensionBridge.start();
  // Job discovery runs in its own worker thread with its own database file.
  discovery = createDiscovery({
    dbPath: path.join(app.getPath('userData'), 'discovery.db'),
    onEvent: event => {for (const win of BrowserWindow.getAllWindows()) win.webContents.send('discovery:event', event);},
  });
  registerDiscoveryIpc(ipcMain, {discovery, readProfiles, readResume, openExternal: url => shell.openExternal(url)});
  // known: the jobs the board already has ({id: fingerprint}); those come back marked same.
  ipcMain.handle('extension:state', (_event, profileId, known) => extensionBridge.dashboard(typeof profileId === 'string' ? profileId : undefined, known && typeof known === 'object' ? known : undefined));
  ipcMain.handle('extension:rotateCode', (_event, profileId) => extensionBridge.rotateCode(typeof profileId === 'string' ? profileId : undefined));
  ipcMain.handle('extension:unlink', (_event, id) => extensionBridge.unlink(id));
  ipcMain.handle('extension:assign', (_event, args) => extensionBridge.assign(args.profileId, args.url, args.connectionId, args.style));
  ipcMain.handle('extension:command', (_event, args) => extensionBridge.command(args.profileId, args.jobId, args.action, {response:args.response}));
  // Start over also deletes the folder its resume and JD were exported to, when there is one.
  // Only a folder directly inside the profile's save folder is removed.
  ipcMain.handle('extension:reset', (_event, args) => {
    const result = extensionBridge.reset(args.profileId, args.jobId);
    const { folder, ...rest } = result;
    if (!folder) return rest;
    const profile = readProfiles().find(p => p.id === args.profileId);
    const saveFolder = profile && profile.saveFolder;
    const target = path.resolve(folder);
    if (!saveFolder || path.dirname(target) !== path.resolve(saveFolder)) return {...rest, folderError: 'Its resume folder is outside the save folder, so it was kept.'};
    try {
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
        fs.rmSync(target, { recursive: true, force: true });
        return {...rest, folderDeleted: true};
      }
      return rest;
    } catch (err) {
      return {...rest, folderError: `Could not delete its resume folder: ${err && err.message ? err.message : err}`};
    }
  });
  // A Done card's record: what was filled, the confirmation picture, and the job's resume files.
  ipcMain.handle('extension:jobRecord', (_event, jobId) => extensionBridge.jobRecord(String(jobId || '')));
  ipcMain.handle('extension:openJobFile', async (_event, args) => {
    const file = extensionBridge.jobFile(String(args && args.jobId || ''), String(args && args.which || ''));
    const problem = await shell.openPath(file);
    if (problem) throw new Error(problem);
    return true;
  });
  ipcMain.handle('extension:setCompany', (_event, args) => extensionBridge.setCompany(args.profileId, args.jobId, args.company));
  // Saved answers for each job site (the Saved answers window on the board).
  ipcMain.handle('extension:siteAnswers', (_event, profileId) => extensionBridge.siteAnswers(String(profileId || '')));
  ipcMain.handle('extension:saveSiteAnswer', (_event, args) => extensionBridge.saveSiteAnswer(String(args && args.profileId || ''), args || {}));
  ipcMain.handle('extension:deleteSiteAnswer', (_event, args) => extensionBridge.deleteSiteAnswer(String(args && args.profileId || ''), args || {}));
  // The password job sites are signed in with: saved encrypted, never read back to the screen.
  ipcMain.handle('extension:setSitePassword', (_event, args) => {
    const result = saveSitePassword(args && args.profileId, args && args.password);
    if (result.saved && extensionBridge) extensionBridge.passwordSaved(args.profileId);
    return result;
  });
  ipcMain.handle('extension:hasSitePassword', (_event, profileId) => !!sitePassword(typeof profileId === 'string' ? profileId : ''));
  // Automatic mode belongs to one window at a time, so two windows never send the same job.
  ipcMain.handle('extension:claim', (event, profileId) => claimProfile(typeof profileId === 'string' ? profileId : '', BrowserWindow.fromWebContents(event.sender)));
  ipcMain.handle('extension:release', (event, profileId) => releaseProfile(typeof profileId === 'string' ? profileId : '', BrowserWindow.fromWebContents(event.sender)));

  ipcMain.handle('prompt:generate', (_event, profileId) => {
    const profile = readProfiles().find(p => p.id === profileId);
    if (!profile) throw new Error('Profile not found');
    return buildPrompt(profile);
  });
  ipcMain.handle('profiles:list', () => readProfiles());

  ipcMain.handle('profiles:save', (_event, profiles) => {
    if (!Array.isArray(profiles)) return false;
    const saved = writeProfiles(profiles);
    // Every window holds its own copy of the list and saves all of it, so each one reads it
    // again after any save: a window with an older copy would undo the others' changes.
    if (saved) for (const win of appWindows) if (!win.isDestroyed()) win.webContents.send('profiles:changed');
    return saved;
  });

  ipcMain.handle('resume:get', (_event, profileId) => readResume(profileId));

  ipcMain.handle('resume:save', (_event, profileId, data) => {
    const profile = readProfiles().find(p => p.id === profileId);
    if (!profile) return false;
    try { Resume.validate(data, profile); }
    catch (err) { console.error('Invalid resume:', err.message); return false; }
    return writeResume(profileId, data);
  });

  ipcMain.handle('resume:delete', (_event, profileId) => deleteResume(profileId));

  ipcMain.handle('prompt:get', (_event, profileId) => readPrompt(profileId));

  ipcMain.handle('prompt:save', (_event, profileId, text) =>
    writePrompt(profileId, text)
  );

  ipcMain.handle('prompt:delete', (_event, profileId) => deletePrompt(profileId));

  ipcMain.handle('jd:get', (_event, profileId) => readJd(profileId));
  ipcMain.handle('jd:save', (_event, profileId, text) =>
    writeJd(profileId, text)
  );
  ipcMain.handle('jd:delete', (_event, profileId) => deleteJd(profileId));

  ipcMain.handle('pdf:export', async (_event, args) => {
    return exportPdf(args || {});
  });

  ipcMain.handle('pdf:render', async (_event, html) => {
    return renderPdfBuffer(html);
  });

  ipcMain.handle('pdf:reveal', (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return false;
    shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('dialog:pickFolder', async (event, defaultPath) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    return pickFolder(parent, defaultPath);
  });

  ipcMain.handle('process:list', (_event, profileId, saveFolder) =>
    loadProcesses(profileId, saveFolder)
  );
  ipcMain.handle('process:sync', (_event, profileId, saveFolder) =>
    syncProcesses(profileId, saveFolder)
  );
  ipcMain.handle('process:checkDuplicate', (_event, saveFolder, companyName, exceptPath) =>
    checkCompanyDuplicate(saveFolder, companyName, exceptPath)
  );
  ipcMain.handle('process:delete', (_event, profileId) =>
    deleteProcessesData(profileId)
  );
  ipcMain.handle('process:readJd', (_event, filePath) => readJdFile(filePath));
  ipcMain.handle('process:setJobLink', (_event, saveFolder, relativePath, url) =>
    setProcessJobLink(saveFolder, relativePath, url)
  );
  // Opens a saved job link in the default browser: web links only.
  ipcMain.handle('process:openJobLink', async (_event, url) => {
    const clean = cleanJobUrl(url);
    if (!clean) return { error: 'Not a web link.' };
    try { await shell.openExternal(clean); return { ok: true }; }
    catch (err) { return { error: err && err.message ? err.message : String(err) }; }
  });
  ipcMain.handle('process:readResume', (_event, filePath) =>
    readResumeFile(filePath)
  );
  ipcMain.handle('process:openFolder', (_event, folderPath) =>
    openFolder(folderPath)
  );
  ipcMain.handle('process:rename', (_event, profileId, saveFolder, relativePath, newName) =>
    renameProcessFolder(profileId, saveFolder, relativePath, newName)
  );
  ipcMain.handle('process:deleteFolder', (_event, profileId, saveFolder, relativePath) =>
    deleteProcessFolder(profileId, saveFolder, relativePath)
  );
  ipcMain.handle('process:exportZip', async (event, saveFolder, dateKey, firstName, lastName) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    return exportProcessesZip(parent, saveFolder, dateKey, firstName, lastName);
  });
  ipcMain.handle('process:pickImportZip', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    return pickImportZipFile(parent);
  });
  ipcMain.handle('process:analyzeImportZip', (_event, saveFolder, zipPath) =>
    analyzeZipForImport(saveFolder, zipPath)
  );
  ipcMain.handle('process:importZip', (_event, saveFolder, zipPath, importNames) =>
    importProcessesZip(saveFolder, zipPath, importNames)
  );

  ipcMain.handle('backup:gather', () => gatherBackup());
  // The issue report, saved as one folder: report.md (every job by site, and why it stopped),
  // issues.jsonl (the raw issue log) and snapshots/ (the safe copies of the pages where jobs
  // stopped, which report.md and issues.jsonl refer to by these same paths).
  ipcMain.handle('issues:sites', () => extensionBridge.siteResults());
  // Debug logging on or off, and Clear logs (issue-log.js), from the Site results window.
  // Chrome with the options that keep job windows at full speed (see chrome-launch.js).
  // Questions for you (answer-inbox.js): the list, and what you did with each.
  ipcMain.handle('inbox:list', (_event, profileId) => answerInbox ? {items: answerInbox.list(profileId)} : {items: []});
  ipcMain.handle('inbox:count', (_event, profileId) => answerInbox ? answerInbox.openCount(profileId) : 0);
  ipcMain.handle('inbox:set', (_event, {profileId, key, status, answer}) => {
    if (!answerInbox) return {items: []};
    const items = status === 'answered' ? answerInbox.answered(profileId, key, answer) : status === 'dismissed' ? answerInbox.dismiss(profileId, key) : answerInbox.reopen(profileId, key);
    return {items};
  });
  ipcMain.handle('chrome:status', () => chromeLaunch.chromeStatus());
  ipcMain.handle('chrome:restartForJobs', async (event) => {
    const status = await chromeLaunch.chromeStatus();
    if (status.running) {
      const answer = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {type: 'question', buttons: ['Restart Chrome', 'Cancel'], defaultId: 0, cancelId: 1, title: 'Restart Chrome for jobs',
        message: 'Close Chrome and open it again for jobs?',
        detail: 'Chrome closes normally and reopens with your tabs. Jobs that are running pause while it restarts and carry on afterwards. Finish anything you are typing in Chrome first.'});
      if (answer.response !== 0) return {canceled: true};
    }
    return chromeLaunch.restartForJobs();
  });
  ipcMain.handle('issues:usage', () => issueLog ? issueLog.usage() : null);
  ipcMain.handle('issues:setDebug', (_event, on) => issueLog ? {...issueLog.usage(), debug: issueLog.setDebug(on === true)} : null);
  ipcMain.handle('issues:clear', async (event) => {
    if (!issueLog) return null;
    const parent = BrowserWindow.fromWebContents(event.sender);
    const used = issueLog.usage();
    const mb = (used.bytes / 1048576).toFixed(1);
    const answer = await dialog.showMessageBox(parent, {type: 'warning', buttons: ['Clear logs', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Clear logs',
      message: `Delete all issue logs and page snapshots (${mb} MB)?`,
      detail: 'Your jobs, their history and Site results are kept. Export the issue report first if you still need it.'});
    if (answer.response !== 0) return {canceled: true, ...used};
    return issueLog.clear();
  });
  ipcMain.handle('issues:export', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const stamp = new Date().toISOString().slice(0, 10);
    const picked = await dialog.showSaveDialog(parent, {title: 'Export issue report (a folder is made with this name)', defaultPath: path.join(app.getPath('documents'), `Resume-Manager-issues-${stamp}`), buttonLabel: 'Export'});
    if (picked.canceled || !picked.filePath) return {canceled: true};
    const folder = picked.filePath.replace(/\.(?:md|jsonl|zip)$/i, '');
    fs.mkdirSync(folder, {recursive: true});
    fs.writeFileSync(path.join(folder, 'report.md'), extensionBridge.issueReport({appVersion: app.getVersion()}), 'utf8');
    const logDir = path.join(app.getPath('userData'), 'logs');
    let raw = '';
    try {for (const name of fs.readdirSync(logDir).filter(n => n.endsWith('.jsonl')).sort()) raw += fs.readFileSync(path.join(logDir, name), 'utf8');} catch (_) { /* no log yet */ }
    fs.writeFileSync(path.join(folder, 'issues.jsonl'), raw, 'utf8');
    if (fs.existsSync(path.join(logDir, 'snapshots'))) fs.cpSync(path.join(logDir, 'snapshots'), path.join(folder, 'snapshots'), {recursive: true});
    shell.openPath(folder);
    return {path: folder};
  });
  ipcMain.handle('backup:save', async (event, payload) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    return saveBackupFile(parent, payload);
  });
  ipcMain.handle('backup:pick', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    return pickBackupFile(parent);
  });
  ipcMain.handle('backup:apply', (_event, payload) => applyBackup(payload));

  ipcMain.handle('app:notify', (event, info) => notifyJob(event.sender, info && typeof info === 'object' ? info : {}));

  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});


