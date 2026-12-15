// The web version of main.js's IPC handlers: the same channel names, called over HTTP by
// src/renderer/web-api.js. Each handler gets a request context first, then the arguments the
// renderer passed, and returns what the Electron handler returned.
//
// What had to change for a browser:
//   - Native dialogs: save dialogs become downloads, open dialogs become uploads, and the folder
//     picker is a folder browser in the page (fs:listDirs / fs:makeDir).
//   - "Reveal" / "Open folder": opened in Explorer/Finder when you use the app on the computer
//     running the server, and otherwise downloaded (the file, or the folder as a ZIP).
//   - Automatic mode belongs to one browser tab at a time, as it belonged to one window.
//   - Files are only read or changed inside a profile's save folder.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const AdmZip = require('adm-zip');
const { buildDocx } = require('../src/main/docx');
const Resume = require('../src/shared/resume');
const { buildPrompt } = require('../src/main/prompt');
const { createExtensionBridge } = require('../src/main/extension-bridge');
const { renderExtensionResume } = require('../src/main/extension-render');
const { createDiscovery, registerDiscoveryIpc } = require('../src/main/discovery');
const { writeFileAtomic, openProfiles, hasPlainSensitive } = require('../src/main/safe-storage');
const createCore = require('./core');
const { htmlToPdf } = require('./pdf');

function createHandlers({ dataDir, cipher, version, broadcast }) {
  let extensionBridge = null, discovery = null;
  const core = createCore({ DATA_DIR: dataDir, cipher, VERSION: version, getBridge: () => extensionBridge });
  const { readProfiles, writeProfiles, safePathSegment, findExistingCompanyFolder, duplicateCompanyMessage, cleanJobUrl, writeJobLink, isPathInside } = core;
  const handlers = Object.create(null);
  const handle = (channel, fn) => {handlers[channel] = fn;};

  // ---------- Where files may be read and changed ----------
  const resolved = p => (typeof p === 'string' && p.trim() ? path.resolve(p.trim()) : '');
  const saveFolders = () => readProfiles().map(p => resolved(p && p.saveFolder)).filter(Boolean);
  const isSaveFolder = folder => !!resolved(folder) && saveFolders().includes(resolved(folder));
  const insideSaveFolders = file => {
    const target = resolved(file);
    return !!target && saveFolders().some(root => target === root || isPathInside(root, target));
  };
  const notSaveFolder = {error: 'That folder is not the save folder of any profile.', code: 'NOT_SAVE_FOLDER'};

  // ---------- Downloads and uploads ----------
  const downloads = new Map();
  function offerDownload(name, type, data) {
    const token = crypto.randomBytes(18).toString('base64url');
    downloads.set(token, {name, type, data, expires: Date.now() + 10 * 60 * 1000});
    for (const [key, item] of downloads) if (item.expires < Date.now()) downloads.delete(key);
    return `/api/download/${token}`;
  }
  const takeDownload = token => {
    const item = downloads.get(token);
    return item && item.expires >= Date.now() ? item : null;
  };
  const uploadsDir = path.join(dataDir, 'uploads');
  try {fs.rmSync(uploadsDir, {recursive: true, force: true});} catch (_) { /* nothing left over */ }
  function saveUpload(name, buffer) {
    const id = crypto.randomBytes(12).toString('hex');
    const fileName = safePathSegment(path.basename(String(name || 'upload.zip'))) || 'upload.zip';
    fs.mkdirSync(path.join(uploadsDir, id), {recursive: true});
    fs.writeFileSync(path.join(uploadsDir, id, fileName), buffer);
    return `upload:${id}/${fileName}`;
  }
  function uploadPath(token) {
    const m = /^upload:([0-9a-f]{24})\/([^/\\]+)$/.exec(String(token || ''));
    if (!m) return '';
    const file = path.join(uploadsDir, m[1], m[2]);
    return isPathInside(uploadsDir, file) && fs.existsSync(file) ? file : '';
  }
  const dropUpload = file => {try {fs.rmSync(path.dirname(file), {recursive: true, force: true});} catch (_) { /* ignore */ }};

  // ---------- Opening things on this computer ----------
  function openLocally(target, {select = false} = {}) {
    let cmd, args;
    if (process.platform === 'win32') {cmd = 'explorer.exe';args = select ? [`/select,${target}`] : [target];}
    else if (process.platform === 'darwin') {cmd = 'open';args = select ? ['-R', target] : [target];}
    else {cmd = 'xdg-open';args = [select ? path.dirname(target) : target];}
    spawn(cmd, args, {detached: true, stdio: 'ignore'}).on('error', () => {}).unref();
  }
  function zipFolder(folder) {
    const zip = new AdmZip();
    zip.addLocalFolder(folder, path.basename(folder));
    return zip.toBuffer();
  }

  // ---------- PDF and DOCX export (main.js exportPdf, rendered with headless Chrome) ----------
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
    if (!saveFolder) return { error: 'No save folder is configured for this profile. Set one in the profile editor.', code: 'NO_SAVE_FOLDER' };
    if (!fs.existsSync(saveFolder)) return { error: `Save folder does not exist: ${saveFolder}`, code: 'SAVE_FOLDER_MISSING' };
    let saveStat;
    try { saveStat = fs.statSync(saveFolder); } catch (_) { saveStat = null; }
    if (!saveStat || !saveStat.isDirectory()) return { error: `Save path is not a folder: ${saveFolder}`, code: 'SAVE_FOLDER_NOT_DIR' };
    if (!isSaveFolder(saveFolder)) return notSaveFolder;
    const company = safePathSegment(companyRaw);
    if (!company) return { error: 'Company name is empty or invalid.', code: 'EMPTY_COMPANY' };
    let fileName = safePathSegment(fileNameRaw.replace(/\.pdf$/i, '')) + '.pdf';
    if (fileName === '.pdf') fileName = 'resume.pdf';

    const replaceRaw = (args && typeof args.replaceIn === 'string') ? args.replaceIn : '';
    const replaceIn = replaceRaw && path.dirname(path.resolve(replaceRaw)) === path.resolve(saveFolder)
      && fs.existsSync(replaceRaw) && fs.statSync(replaceRaw).isDirectory() ? path.resolve(replaceRaw) : '';
    if (replaceRaw && !replaceIn) return { error: 'The resume folder for this job no longer exists. Start the job over to export again.', code: 'REPLACE_FOLDER_MISSING' };
    const companyFolder = replaceIn || path.join(saveFolder, company);
    const existingCompanyFolder = replaceIn ? null : findExistingCompanyFolder(saveFolder, company);
    if (existingCompanyFolder) return { error: duplicateCompanyMessage(company, existingCompanyFolder), code: 'DUPLICATE_FOLDER', path: existingCompanyFolder };

    let folderCreated = false;
    try {
      if (!replaceIn) {fs.mkdirSync(companyFolder, { recursive: false });folderCreated = true;}
      const pdfBuffer = await htmlToPdf(html);
      const outPath = path.join(companyFolder, fileName);
      const docxPath = path.join(companyFolder, fileName.replace(/\.pdf$/i, '.docx'));
      fs.writeFileSync(docxPath, docxBuffer);
      fs.writeFileSync(outPath, pdfBuffer);
      let jdPath = null, jdError = null;
      if (jd && jd.trim()) {
        jdPath = path.join(companyFolder, 'JD.txt');
        try {fs.writeFileSync(jdPath, jd, 'utf-8');}
        catch (jdErr) {console.error('Failed to write JD.txt:', jdErr);jdError = jdErr && jdErr.message ? jdErr.message : String(jdErr);jdPath = null;}
      }
      const jobUrl = cleanJobUrl(args && args.jobUrl);
      if (jobUrl) {try { writeJobLink(companyFolder, jobUrl); } catch (linkErr) { console.error('Failed to write job link:', linkErr); }}
      return { path: outPath, docxPath, folder: companyFolder, jdPath, jdError: jdError || undefined };
    } catch (err) {
      console.error('exportPdf failed:', err);
      if (folderCreated) {
        try {
          for (const name of [fileName, fileName.replace(/\.pdf$/i, '.docx')]) {
            const partial = path.join(companyFolder, name);
            if (fs.existsSync(partial)) fs.unlinkSync(partial);
          }
          if (fs.readdirSync(companyFolder).length === 0) fs.rmdirSync(companyFolder);
        } catch (_) { /* ignore cleanup failure */ }
      }
      return { error: err && err.message ? err.message : String(err), code: 'PDF_RENDER_FAILED' };
    }
  }

  // ---------- The password job sites are signed in with (encrypted; never sent to the page) ----------
  const credentialsPath = () => path.join(dataDir, 'site-credentials.json');
  const readCredentials = () => {try {return JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')) || {};} catch (_) {return {};}};
  function sitePassword(profileId) {
    const saved = readCredentials()[profileId];
    if (!saved || typeof saved !== 'string') return '';
    try {return cipher.decryptString(Buffer.from(saved, 'base64'));} catch (_) {return '';}
  }
  function saveSitePassword(profileId, password) {
    if (!profileId) return {error: 'Choose a profile first.'};
    const all = readCredentials();
    if (!String(password || '')) {delete all[profileId];}
    else all[profileId] = cipher.encryptString(String(password)).toString('base64');
    writeFileAtomic(credentialsPath(), JSON.stringify(all, null, 2), {encoding: 'utf8', mode: 0o600});
    return {saved: !!String(password || '')};
  }

  // ---------- Automatic mode: one browser tab per profile ----------
  // Tabs are known by the id web-api.js keeps in sessionStorage. A tab holds its profiles while
  // its event stream is open, and for a short grace after it closes, so a reload keeps them.
  const clients = new Map(); // clientId -> {streams, area, lostAt}
  const driving = new Map(); // profileId -> clientId
  const GRACE_MS = 15000;
  const live = clientId => {
    const c = clients.get(clientId);
    return !!c && (c.streams > 0 || Date.now() - c.lostAt < GRACE_MS);
  };
  const windowOf = profileId => {
    const owner = profileId && driving.get(profileId);
    return owner && live(owner) ? owner : null;
  };
  function clientConnected(clientId, area) {
    const c = clients.get(clientId) || {streams: 0, area: null, lostAt: 0};
    c.streams += 1;
    if (area) c.area = area;
    clients.set(clientId, c);
  }
  function clientDisconnected(clientId) {
    const c = clients.get(clientId);
    if (!c) return;
    c.streams = Math.max(0, c.streams - 1);
    if (!c.streams) c.lostAt = Date.now();
  }
  const cleanArea = a => a && typeof a === 'object' && [a.left, a.top, a.width, a.height].every(Number.isFinite) && a.width > 0 && a.height > 0
    ? {left: Math.round(a.left), top: Math.round(a.top), width: Math.round(a.width), height: Math.round(a.height)} : null;
  function appScreenArea(profileId) {
    const owner = windowOf(profileId) || [...clients.keys()].find(live);
    const c = owner && clients.get(owner);
    return c && c.area ? c.area : null;
  }

  // ---------- Start the extension bridge and discovery, as main.js did ----------
  async function start() {
    fs.mkdirSync(dataDir, {recursive: true});
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'profiles.json'), 'utf-8'));
      if (hasPlainSensitive(raw)) writeProfiles(openProfiles(raw, cipher));
    } catch (_) { /* no profiles yet */ }
    extensionBridge = createExtensionBridge({
      statePath: path.join(dataDir, 'extension-bridge.json'),
      getProfiles: readProfiles,
      buildPrompt,
      appArea: appScreenArea,
      sitePassword,
      companyTaken: (profile, company) => {
        const saveFolder = profile && profile.saveFolder;
        if (!saveFolder) return '';
        const found = core.checkCompanyDuplicate(saveFolder, company);
        return found.duplicate ? found.message : '';
      },
      exportResume: async (profile, response, job, {replace = false} = {}) => {
        const resume = Resume.parse(response, profile);
        // The hiring company is never read off the job site (see main.js).
        const named = String(resume.company || '').trim(), typed = String(job.company || '').trim();
        const company = safePathSegment(typed) ? typed : safePathSegment(named) ? named : '';
        if (!company) return {error: 'This job has no hiring company yet: ChatGPT\'s resume names none and none was typed for the job.', code: 'COMPANY_NEEDED'};
        resume.company = company;
        const result = await exportPdf({
          html: renderExtensionResume({...profile, useJsonEmployerNames:true}, resume, job.style),
          saveFolder: profile.saveFolder, companyName: company, fileName: 'resume.pdf',
          jd: job.jd, jobUrl: job.url, profileId: profile.id, resumeData: resume, style: job.style, useJsonEmployerNames:true,
          ...(replace && job.files && job.files.folder ? {replaceIn: job.files.folder} : {}),
        });
        if (result.error) return result;
        return {resume, files: result};
      },
    });
    await extensionBridge.start();
    discovery = createDiscovery({
      dbPath: path.join(dataDir, 'discovery.db'),
      onEvent: event => broadcast('discovery:event', event),
    });
    // The discovery handlers are registered through the same interface main.js used.
    registerDiscoveryIpc({handle: (channel, fn) => handle(channel, (_ctx, ...args) => fn(null, ...args))}, {
      discovery, readProfiles, readResume: core.readResume,
      // The page opens the posting itself; the server only checks the link.
      openExternal: url => ({url}),
    });
  }
  async function stop() {
    if (extensionBridge) {
      await extensionBridge.closeBrowserWindows().catch(() => {});
      await extensionBridge.stop().catch(() => {});
    }
    if (discovery) await discovery.close().catch(() => {});
  }

  // ---------- Handlers ----------
  const bridge = () => extensionBridge;
  const str = v => (typeof v === 'string' ? v : undefined);
  handle('extension:state', (_c, profileId, known) => bridge().dashboard(str(profileId), known && typeof known === 'object' ? known : undefined));
  handle('extension:rotateCode', (_c, profileId) => bridge().rotateCode(str(profileId)));
  handle('extension:unlink', (_c, id) => bridge().unlink(id));
  handle('extension:assign', (_c, args) => bridge().assign(args.profileId, args.url, args.connectionId, args.style));
  handle('extension:command', (_c, args) => bridge().command(args.profileId, args.jobId, args.action, {response: args.response}));
  handle('extension:reset', (_c, args) => {
    const result = bridge().reset(args.profileId, args.jobId);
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
  handle('extension:setCompany', (_c, args) => bridge().setCompany(args.profileId, args.jobId, args.company));
  handle('extension:siteAnswers', (_c, profileId) => bridge().siteAnswers(str(profileId)));
  handle('extension:saveSiteAnswer', (_c, args) => bridge().saveSiteAnswer(str(args && args.profileId), args || {}));
  handle('extension:deleteSiteAnswer', (_c, args) => bridge().deleteSiteAnswer(str(args && args.profileId), args || {}));
  handle('extension:setSitePassword', (_c, args) => {
    const result = saveSitePassword(args && args.profileId, args && args.password);
    if (result.saved) bridge().passwordSaved(args.profileId);
    return result;
  });
  handle('extension:hasSitePassword', (_c, profileId) => !!sitePassword(str(profileId) || ''));
  handle('extension:claim', (ctx, profileId, area) => {
    if (!profileId || typeof profileId !== 'string' || !ctx.clientId) return {driving: false};
    const c = clients.get(ctx.clientId);
    if (c && cleanArea(area)) c.area = cleanArea(area);
    const held = windowOf(profileId);
    if (held && held !== ctx.clientId) return {driving: false};
    driving.set(profileId, ctx.clientId);
    return {driving: true};
  });
  handle('extension:release', (ctx, profileId) => {
    if (driving.get(profileId) === ctx.clientId) driving.delete(profileId);
    return {driving: false};
  });

  handle('prompt:generate', (_c, profileId) => {
    const profile = readProfiles().find(p => p.id === profileId);
    if (!profile) throw new Error('Profile not found');
    return buildPrompt(profile);
  });
  handle('profiles:list', () => readProfiles());
  handle('profiles:save', (_c, profiles) => Array.isArray(profiles) ? writeProfiles(profiles) : false);
  handle('resume:get', (_c, profileId) => core.readResume(profileId));
  handle('resume:save', (_c, profileId, data) => {
    const profile = readProfiles().find(p => p.id === profileId);
    if (!profile) return false;
    try { Resume.validate(data, profile); } catch (err) { console.error('Invalid resume:', err.message); return false; }
    return core.writeResume(profileId, data);
  });
  handle('resume:delete', (_c, profileId) => core.deleteResume(profileId));
  handle('prompt:get', (_c, profileId) => core.readPrompt(profileId));
  handle('prompt:save', (_c, profileId, text) => core.writePrompt(profileId, text));
  handle('prompt:delete', (_c, profileId) => core.deletePrompt(profileId));
  handle('jd:get', (_c, profileId) => core.readJd(profileId));
  handle('jd:save', (_c, profileId, text) => core.writeJd(profileId, text));
  handle('jd:delete', (_c, profileId) => core.deleteJd(profileId));

  handle('pdf:export', (_c, args) => exportPdf(args || {}));
  handle('pdf:render', async (_c, html) => {
    if (!html || typeof html !== 'string') return { error: 'Empty HTML' };
    try {return {data: await htmlToPdf(html)};}
    catch (err) {console.error('renderPdf failed:', err);return {error: err && err.message ? err.message : String(err)};}
  });
  // Show a saved file: in Explorer on this computer, or as a download elsewhere.
  handle('pdf:reveal', (ctx, filePath) => {
    if (typeof filePath !== 'string' || !filePath || !insideSaveFolders(filePath) || !fs.existsSync(filePath)) return false;
    if (ctx.isLocal) {openLocally(path.resolve(filePath), {select: true});return true;}
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) return {download: offerDownload(`${path.basename(filePath)}.zip`, 'application/zip', zipFolder(filePath))};
    return {download: offerDownload(path.basename(filePath), '', fs.readFileSync(filePath))};
  });

  // The folder picker in the page browses the server's folders.
  handle('fs:listDirs', (_c, dir) => {
    let target = resolved(dir) || require('node:os').homedir();
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) target = require('node:os').homedir();
    let dirs = [];
    try {
      dirs = fs.readdirSync(target, {withFileTypes: true})
        .filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
        .map(e => e.name).sort((a, b) => a.localeCompare(b, undefined, {sensitivity: 'base'}));
    } catch (err) {return {path: target, parent: path.dirname(target), dirs: [], roots: roots(), error: err.message};}
    const parent = path.dirname(target);
    return {path: target, parent: parent === target ? '' : parent, dirs, roots: roots(), sep: path.sep};
  });
  function roots() {
    if (process.platform !== 'win32') return ['/'];
    const out = [];
    for (let i = 67; i <= 90; i++) {const d = String.fromCharCode(i) + ':\\';try {if (fs.existsSync(d)) out.push(d);} catch (_) { /* skip */ }}
    return out;
  }
  handle('fs:makeDir', (_c, parent, name) => {
    const base = resolved(parent), clean = safePathSegment(name);
    if (!base || !clean) return {error: 'Enter a folder name.'};
    const target = path.join(base, clean);
    try {fs.mkdirSync(target);return {path: target};}
    catch (err) {return {error: err.code === 'EEXIST' ? 'A folder with that name already exists.' : err.message};}
  });

  handle('process:list', (_c, profileId, saveFolder) => isSaveFolder(saveFolder) ? core.loadProcesses(profileId, saveFolder) : []);
  handle('process:sync', (_c, profileId, saveFolder) => isSaveFolder(saveFolder) ? core.syncProcesses(profileId, saveFolder) : []);
  handle('process:checkDuplicate', (_c, saveFolder, companyName, exceptPath) => isSaveFolder(saveFolder) ? core.checkCompanyDuplicate(saveFolder, companyName, exceptPath) : {duplicate: false});
  handle('process:delete', (_c, profileId) => core.deleteProcessesData(profileId));
  handle('process:readJd', (_c, filePath) => {
    if (typeof filePath !== 'string' || !filePath || !insideSaveFolders(filePath)) return { error: 'Invalid path' };
    try {return { content: fs.readFileSync(filePath, 'utf-8') };} catch (err) {return { error: err.message };}
  });
  handle('process:setJobLink', (_c, saveFolder, relativePath, url) => isSaveFolder(saveFolder) ? core.setProcessJobLink(saveFolder, relativePath, url) : notSaveFolder);
  handle('process:openJobLink', (_c, url) => {
    const clean = cleanJobUrl(url);
    return clean ? {ok: true, url: clean} : { error: 'Not a web link.' };
  });
  handle('process:readResume', (_c, filePath) => {
    if (typeof filePath !== 'string' || !filePath || !insideSaveFolders(filePath)) return { error: 'Invalid path' };
    try {return { data: fs.readFileSync(filePath) };} catch (err) {return { error: err.message };}
  });
  handle('process:openFolder', (ctx, folderPath) => {
    if (typeof folderPath !== 'string' || !folderPath || !insideSaveFolders(folderPath)) return { error: 'Invalid path' };
    try {
      if (!fs.existsSync(folderPath)) return { error: 'Folder not found' };
      if (!fs.statSync(folderPath).isDirectory()) return { error: 'Not a folder' };
    } catch (err) {return { error: err.message };}
    if (ctx.isLocal) {openLocally(path.resolve(folderPath));return {ok: true};}
    return {ok: true, download: offerDownload(`${path.basename(folderPath)}.zip`, 'application/zip', zipFolder(folderPath))};
  });
  handle('process:rename', (_c, profileId, saveFolder, relativePath, newName) => isSaveFolder(saveFolder) ? core.renameProcessFolder(profileId, saveFolder, relativePath, newName) : notSaveFolder);
  handle('process:deleteFolder', (_c, profileId, saveFolder, relativePath) => isSaveFolder(saveFolder) ? core.deleteProcessFolder(profileId, saveFolder, relativePath) : notSaveFolder);
  // main.js asked where to save the ZIP; here it is downloaded.
  handle('process:exportZip', (_c, saveFolder, dateKeyRaw, firstName, lastName) => {
    if (!saveFolder || typeof saveFolder !== 'string') return { error: 'No save folder configured.', code: 'NO_SAVE_FOLDER' };
    if (!fs.existsSync(saveFolder)) return { error: 'Save folder does not exist.', code: 'SAVE_FOLDER_MISSING' };
    if (!isSaveFolder(saveFolder)) return notSaveFolder;
    const dateKey = core.parseDateKey(dateKeyRaw);
    if (!dateKey) return { error: 'Invalid date. Use YYYY-MM-DD.', code: 'INVALID_DATE' };
    const companies = core.filterProcessesByDate(saveFolder, dateKey);
    if (companies.length === 0) return { error: `No applications found for ${dateKey}.`, code: 'EMPTY' };
    const zipBaseName = core.buildApplicationsZipBaseName(firstName, lastName, dateKey);
    if (!zipBaseName) return { error: 'Set first and last name on this profile before exporting.', code: 'NO_PROFILE_NAME' };
    try {
      const zip = new AdmZip();
      const manifest = {
        $schema: core.PROCESS_EXPORT_SCHEMA, version: core.PROCESS_EXPORT_VERSION,
        exportDate: dateKey, exportedAt: new Date().toISOString(),
        firstName: core.nameSlugPart(firstName), lastName: core.nameSlugPart(lastName),
        fileName: `${zipBaseName}.zip`,
        companies: companies.map(p => ({ name: p.companyName, date: core.localDateKey(p.date) })),
      };
      for (const p of companies) zip.addLocalFolder(p.folderPath, p.companyName);
      zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'));
      return {ok: true, count: companies.length, date: dateKey, download: offerDownload(`${zipBaseName}.zip`, 'application/zip', zip.toBuffer())};
    } catch (err) {
      return { error: err && err.message ? err.message : String(err), code: 'WRITE_FAILED' };
    }
  });
  // The ZIP was uploaded first (POST /api/upload); its token stands in for a path on disk.
  handle('process:analyzeImportZip', (_c, saveFolder, token) => {
    if (saveFolder && !isSaveFolder(saveFolder)) return notSaveFolder;
    const file = uploadPath(token);
    if (!file) return { error: 'ZIP file not found.', code: 'NOT_FOUND' };
    const result = core.analyzeZipForImport(saveFolder, file);
    return result.zipPath ? {...result, zipPath: token} : result;
  });
  handle('process:importZip', (_c, saveFolder, token, importNames) => {
    if (saveFolder && !isSaveFolder(saveFolder)) return notSaveFolder;
    const file = uploadPath(token);
    if (!file) return { error: 'ZIP file not found.', code: 'NOT_FOUND' };
    const result = core.importProcessesZip(saveFolder, file, importNames);
    if (result.ok) dropUpload(file);
    return result;
  });

  handle('backup:gather', () => core.gatherBackup());
  handle('backup:save', (_c, payload) => {
    if (!payload || typeof payload !== 'object') return { error: 'Empty backup payload.', code: 'EMPTY' };
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const name = `resume-manager-backup-${stamp}.json`;
    return {ok: true, path: '', download: offerDownload(name, 'application/json', Buffer.from(JSON.stringify(payload, null, 2), 'utf-8'))};
  });
  // The page reads the chosen file itself and sends its contents here to be checked.
  handle('backup:check', (_c, payload) => {
    const validation = core.validateBackup(payload);
    return validation.valid ? {ok: true} : { error: validation.error, code: "INVALID_BACKUP" };
  });
  handle('backup:apply', (_c, payload) => core.applyBackup(payload));

  return {handlers, start, stop, saveUpload, takeDownload, clientConnected, clientDisconnected};
}

module.exports = {createHandlers};
