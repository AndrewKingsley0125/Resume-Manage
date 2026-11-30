// Everything main.js did besides windows, dialogs and the tray: profiles, resumes, prompts and
// JDs in the data folder; each profile's save folder of company applications; export to PDF and
// DOCX; ZIP export/import; backup and restore. The functions between the two markers below are
// taken from src/main/main.js unchanged, except that the data folder replaces Electron's userData
// and `cipher` (server/cipher.js) replaces safeStorage.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const AdmZip = require('adm-zip');
const { writeFileAtomic, keepUnreadable, sealProfiles, openProfiles } = require('../src/main/safe-storage');

module.exports = function createCore({ DATA_DIR, cipher, VERSION, getBridge }) {
// main.js reads the extension bridge from a module variable; here it is looked up on use.
let extensionBridge = null;
const bridgeNow = () => (extensionBridge = getBridge());

// ---- from src/main/main.js ----
const PROFILES_FILE = 'profiles.json';
const RESUMES_DIR = 'resumes';
const PROMPTS_DIR = 'prompts';
const JDS_DIR = 'jds';
const PROCESSES_DIR = 'processes';
const PROCESS_EXPORT_SCHEMA = 'resume-manager-process-export';
const PROCESS_EXPORT_VERSION = 1;

function getProfilesPath() {
  return path.join(DATA_DIR, PROFILES_FILE);
}

function getResumesDir() {
  return path.join(DATA_DIR, RESUMES_DIR);
}

function getPromptsDir() {
  return path.join(DATA_DIR, PROMPTS_DIR);
}

function getJdsDir() {
  return path.join(DATA_DIR, JDS_DIR);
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

function readProfiles() {
  const filePath = getProfilesPath();
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? openProfiles(parsed, cipher) : [];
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
    writeFileAtomic(filePath, JSON.stringify(sealProfiles(profiles, cipher), null, 2));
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
  return path.join(DATA_DIR, PROCESSES_DIR);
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
    app: { name: 'Resume Manager', version: VERSION },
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
    writeFileAtomic(getProfilesPath(), JSON.stringify(sealProfiles(payload.profiles, cipher), null, 2));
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
// ---- end of code from src/main/main.js ----

// loadProcesses reads the bridge's exported links; refresh it before each scan.
const scan = (profileId, saveFolder) => {bridgeNow();return loadProcesses(profileId, saveFolder);};

return {
  PROCESS_EXPORT_SCHEMA, PROCESS_EXPORT_VERSION, safeId,
  readProfiles, writeProfiles, readResume, writeResume, deleteResume,
  readPrompt, writePrompt, deletePrompt, readJd, writeJd, deleteJd,
  deleteProcessesData, checkCompanyDuplicate, findExistingCompanyFolder, duplicateCompanyMessage,
  cleanJobUrl, writeJobLink, loadProcesses: scan, setProcessJobLink, syncProcesses: scan,
  localDateKey, parseDateKey, filterProcessesByDate, nameSlugPart, buildApplicationsZipBaseName,
  analyzeZipForImport, importProcessesZip, isPathInside, deleteProcessFolder, renameProcessFolder,
  safePathSegment, gatherBackup, validateBackup, applyBackup,
};
};
