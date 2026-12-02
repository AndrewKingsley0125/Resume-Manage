// The web version's stand-in for src/main/preload.js: the same window.api, answered by the web
// server (server/handlers.js) over HTTP instead of Electron IPC. Loaded before every other script.
(function () {
  'use strict';

  // ---------- This tab ----------
  // Automatic mode belongs to one tab per profile, as it belonged to one window; the tab is known
  // by this id (kept across reloads of the same tab).
  let clientId = sessionStorage.getItem('rm-client-id');
  if (!clientId) {
    clientId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/[^A-Za-z0-9_-]/g, '');
    sessionStorage.setItem('rm-client-id', clientId);
  }
  // The screen this tab is on, so a job's Chrome window opens beside it (main.js appScreenArea).
  const screenArea = () => ({
    left: Number(screen.availLeft) || 0, top: Number(screen.availTop) || 0,
    width: Number(screen.availWidth) || 0, height: Number(screen.availHeight) || 0,
  });

  // ---------- Calls ----------
  function decode(value) {
    if (Array.isArray(value)) return value.map(decode);
    if (value && typeof value === 'object') {
      if (typeof value.__b64 === 'string' && Object.keys(value).length === 1) {
        const bin = atob(value.__b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      }
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = decode(v);
      return out;
    }
    return value;
  }
  async function call(channel, ...args) {
    let res;
    try {
      res = await fetch('/api/rpc/' + encodeURIComponent(channel), {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-RM-Client': clientId},
        body: JSON.stringify({args}),
        credentials: 'same-origin',
      });
    } catch (err) {
      throw new Error('The Resume Manager server is not reachable. Is it still running?');
    }
    let body = null;
    try {body = await res.json();} catch (_) { /* not JSON */ }
    if (res.status === 401) {location.href = '/login';throw new Error('Signed out.');}
    if (!res.ok) throw new Error((body && body.error) || `Request failed (${res.status})`);
    return decode(body);
  }

  function download(url) {
    const a = document.createElement('a');
    a.href = url;a.download = '';a.rel = 'noopener';a.style.display = 'none';
    document.body.appendChild(a);a.click();a.remove();
  }
  // A result that offers a file (a ZIP, a backup, a file from another computer) is downloaded.
  async function withDownload(promise) {
    const result = await promise;
    if (result && typeof result === 'object' && typeof result.download === 'string') download(result.download);
    return result;
  }
  function openLink(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Only web links can be opened.');
    window.open(url, '_blank', 'noopener');
  }

  // ---------- Picking a local file (the open dialogs) ----------
  function pickFile(accept) {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';input.accept = accept;input.style.display = 'none';
      let done = false;
      const finish = value => {if (done) return;done = true;input.remove();resolve(value);};
      input.addEventListener('change', () => finish(input.files && input.files[0] ? input.files[0] : null));
      input.addEventListener('cancel', () => finish(null));
      document.body.appendChild(input);
      input.click();
    });
  }

  // ---------- The folder picker: browses the server's folders ----------
  function pickFolder(defaultPath) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:grid;place-items:center;font:14px system-ui,sans-serif';
      const box = document.createElement('div');
      const dark = document.documentElement.getAttribute('data-theme') !== 'light';
      const bg = dark ? '#171a21' : '#fff', fg = dark ? '#e7e9ee' : '#111', line = dark ? '#2b303b' : '#d9dce3', hover = dark ? '#222734' : '#f1f3f8';
      box.style.cssText = `background:${bg};color:${fg};width:min(560px,92vw);max-height:80vh;display:flex;flex-direction:column;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,.4);overflow:hidden`;
      box.innerHTML = `
        <div style="padding:16px 18px 8px;font-weight:600;font-size:15px">Choose folder for exported PDFs</div>
        <div style="padding:0 18px 8px;font-size:12px;opacity:.7">Folders on the computer running the Resume Manager server.</div>
        <div style="display:flex;gap:6px;padding:0 18px 10px">
          <select data-roots style="border:1px solid ${line};background:${bg};color:${fg};border-radius:8px;padding:6px"></select>
          <input data-path style="flex:1;min-width:0;border:1px solid ${line};background:${bg};color:${fg};border-radius:8px;padding:6px 8px">
          <button data-go style="border:1px solid ${line};background:${bg};color:${fg};border-radius:8px;padding:6px 10px;cursor:pointer">Go</button>
        </div>
        <div data-list style="flex:1;overflow:auto;border-top:1px solid ${line};border-bottom:1px solid ${line};min-height:220px"></div>
        <div data-error style="color:#e5484d;font-size:12px;padding:6px 18px 0;display:none"></div>
        <div style="display:flex;gap:8px;padding:12px 18px;align-items:center">
          <button data-new style="border:1px solid ${line};background:${bg};color:${fg};border-radius:8px;padding:7px 12px;cursor:pointer">New folder</button>
          <span style="flex:1"></span>
          <button data-cancel style="border:1px solid ${line};background:${bg};color:${fg};border-radius:8px;padding:7px 12px;cursor:pointer">Cancel</button>
          <button data-ok style="border:0;background:#4a5cff;color:#fff;border-radius:8px;padding:7px 14px;font-weight:600;cursor:pointer">Select this folder</button>
        </div>`;
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      const $ = sel => box.querySelector(sel);
      let current = '';
      const showError = msg => {$('[data-error]').textContent = msg || '';$('[data-error]').style.display = msg ? 'block' : 'none';};
      const row = (label, onClick) => {
        const el = document.createElement('button');
        el.type = 'button';el.textContent = label;
        el.style.cssText = `display:block;width:100%;text-align:left;border:0;background:transparent;color:${fg};padding:8px 18px;cursor:pointer`;
        el.onmouseenter = () => {el.style.background = hover;};
        el.onmouseleave = () => {el.style.background = 'transparent';};
        el.onclick = onClick;
        return el;
      };
      async function load(dir) {
        showError('');
        try {
          const info = await call('fs:listDirs', dir || '');
          current = info.path;
          $('[data-path]').value = info.path;
          const roots = $('[data-roots]');
          roots.innerHTML = '';
          for (const r of info.roots || []) {
            const o = document.createElement('option');o.value = r;o.textContent = r;
            if (info.path.toLowerCase().startsWith(r.toLowerCase())) o.selected = true;
            roots.appendChild(o);
          }
          const list = $('[data-list]');
          list.innerHTML = '';
          if (info.parent) list.appendChild(row('⬑  ..', () => load(info.parent)));
          const sep = info.sep || '/';
          for (const name of info.dirs) list.appendChild(row('📁  ' + name, () => load(info.path.replace(/[\\/]+$/, '') + sep + name)));
          if (!info.dirs.length) {const empty = document.createElement('div');empty.textContent = 'No folders here.';empty.style.cssText = 'padding:10px 18px;opacity:.6';list.appendChild(empty);}
          if (info.error) showError(info.error);
        } catch (err) {showError(err.message);}
      }
      const close = value => {overlay.remove();document.removeEventListener('keydown', onKey, true);resolve(value);};
      const onKey = e => {if (e.key === 'Escape') {e.stopPropagation();close({canceled: true});}};
      document.addEventListener('keydown', onKey, true);
      $('[data-roots]').onchange = e => load(e.target.value);
      $('[data-go]').onclick = () => load($('[data-path]').value);
      $('[data-path]').onkeydown = e => {if (e.key === 'Enter') load(e.target.value);};
      $('[data-cancel]').onclick = () => close({canceled: true});
      overlay.addEventListener('mousedown', e => {if (e.target === overlay) close({canceled: true});});
      $('[data-ok]').onclick = () => close(current ? {path: current} : {canceled: true});
      $('[data-new]').onclick = async () => {
        const name = prompt('New folder name');
        if (!name) return;
        const made = await call('fs:makeDir', current, name).catch(err => ({error: err.message}));
        if (made.error) showError(made.error);else load(made.path);
      };
      load(defaultPath);
    });
  }

  // ---------- Events from the server ----------
  const listeners = {'discovery:event': new Set()};
  let source = null;
  function connect() {
    if (source) return;
    const q = new URLSearchParams({client: clientId, area: JSON.stringify(screenArea())});
    source = new EventSource('/api/events?' + q.toString());
    source.addEventListener('discovery:event', e => {
      let data = null;try {data = JSON.parse(e.data);} catch (_) {return;}
      for (const fn of listeners['discovery:event']) {try {fn(data);} catch (err) {console.error(err);}}
    });
  }
  connect();
  const subscribe = (name, fn) => {listeners[name].add(fn);return () => listeners[name].delete(fn);};

  // ---------- Notifications (a job that needs you) ----------
  const openJobListeners = new Set();
  // Browsers only ask for permission after a click, so the first click anywhere asks once.
  if ('Notification' in window && Notification.permission === 'default') {
    document.addEventListener('click', () => {
      if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    }, {once: true, capture: true});
  }
  async function notify(info = {}) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const clean = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const note = new Notification(clean(info.title, 120) || 'Resume Manager', {body: clean(info.body, 300), icon: 'assets/logo.png', tag: clean(info.jobId, 200) || undefined});
    note.onclick = () => {
      window.focus();
      note.close();
      const message = {profileId: clean(info.profileId, 200), jobId: clean(info.jobId, 200)};
      for (const fn of openJobListeners) {try {fn(message);} catch (err) {console.error(err);}}
    };
    return true;
  }

  // ---------- window.api: the same calls preload.js exposed ----------
  window.api = {
    extensionState: (profileId, known) => call('extension:state', profileId, known),
    extensionRotateCode: profileId => call('extension:rotateCode', profileId),
    extensionUnlink: id => call('extension:unlink', id),
    extensionAssign: args => call('extension:assign', args),
    extensionCommand: args => call('extension:command', args),
    extensionReset: args => call('extension:reset', args),
    extensionSetCompany: args => call('extension:setCompany', args),
    extensionSiteAnswers: profileId => call('extension:siteAnswers', profileId),
    extensionSaveSiteAnswer: args => call('extension:saveSiteAnswer', args),
    extensionDeleteSiteAnswer: args => call('extension:deleteSiteAnswer', args),
    extensionSetSitePassword: args => call('extension:setSitePassword', args),
    extensionHasSitePassword: profileId => call('extension:hasSitePassword', profileId),
    extensionClaim: profileId => call('extension:claim', profileId, screenArea()),
    extensionRelease: profileId => call('extension:release', profileId),

    discoveryStatus: () => call('discovery:status'),
    discoveryDiscover: args => call('discovery:discover', args),
    discoverySync: () => call('discovery:sync'),
    discoveryStop: () => call('discovery:stop'),
    discoveryAddBoard: url => call('discovery:addBoard', url),
    discoverySearchProfile: profileId => call('discovery:searchProfile', profileId),
    discoverySaveSearchProfile: (profileId, search) => call('discovery:saveSearchProfile', profileId, search),
    discoveryMatches: (profileId, options) => call('discovery:matches', profileId, options),
    discoveryJob: id => call('discovery:job', id),
    discoveryVerify: id => call('discovery:verify', id),
    discoveryMark: (profileId, id, status) => call('discovery:mark', profileId, id, status),
    discoveryOpen: async url => {const r = await call('discovery:open', url);openLink(r && r.url);},
    onDiscoveryEvent: callback => subscribe('discovery:event', callback),
    notify,
    onOpenJob: callback => {openJobListeners.add(callback);return () => openJobListeners.delete(callback);},
    generatePrompt: profileId => call('prompt:generate', profileId),
    listProfiles: () => call('profiles:list'),
    saveProfiles: profiles => call('profiles:save', profiles),

    getResume: profileId => call('resume:get', profileId),
    saveResume: (profileId, data) => call('resume:save', profileId, data),
    deleteResume: profileId => call('resume:delete', profileId),

    getPrompt: profileId => call('prompt:get', profileId),
    savePrompt: (profileId, text) => call('prompt:save', profileId, text),
    deletePrompt: profileId => call('prompt:delete', profileId),

    getJd: profileId => call('jd:get', profileId),
    saveJd: (profileId, text) => call('jd:save', profileId, text),
    deleteJd: profileId => call('jd:delete', profileId),

    exportPdf: args => call('pdf:export', args),
    renderPdf: html => call('pdf:render', html),
    // Opens Explorer on the server's computer, or downloads the file when used from elsewhere.
    revealInFolder: async filePath => {
      if (!filePath) return false;
      const r = await withDownload(call('pdf:reveal', filePath));
      return !!r;
    },

    pickFolder,

    listProcesses: (profileId, saveFolder) => call('process:list', profileId, saveFolder),
    syncProcesses: (profileId, saveFolder) => call('process:sync', profileId, saveFolder),
    checkCompanyDuplicate: (saveFolder, companyName, exceptPath) => call('process:checkDuplicate', saveFolder, companyName, exceptPath),
    deleteProcesses: profileId => call('process:delete', profileId),
    readJdFile: filePath => call('process:readJd', filePath),
    setProcessJobLink: (saveFolder, relativePath, url) => call('process:setJobLink', saveFolder, relativePath, url),
    openProcessJobLink: async url => {
      const r = await call('process:openJobLink', url);
      if (r && r.url) openLink(r.url);
      return r;
    },
    readResumeFile: filePath => call('process:readResume', filePath),
    openFolder: folderPath => withDownload(call('process:openFolder', folderPath)),
    renameProcess: (profileId, saveFolder, relativePath, newName) => call('process:rename', profileId, saveFolder, relativePath, newName),
    deleteProcessFolder: (profileId, saveFolder, relativePath) => call('process:deleteFolder', profileId, saveFolder, relativePath),
    exportProcessesZip: (saveFolder, dateKey, firstName, lastName) => withDownload(call('process:exportZip', saveFolder, dateKey, firstName, lastName)),
    // The chosen ZIP is uploaded; the token returned stands in for its path.
    pickImportZip: async () => {
      const file = await pickFile('.zip,application/zip');
      if (!file) return {canceled: true};
      const res = await fetch('/api/upload?name=' + encodeURIComponent(file.name), {
        method: 'POST', headers: {'X-RM-Client': clientId, 'Content-Type': 'application/zip'}, body: file, credentials: 'same-origin',
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) return {error: (body && body.error) || 'Upload failed.'};
      return body;
    },
    analyzeImportZip: (saveFolder, zipPath) => call('process:analyzeImportZip', saveFolder, zipPath),
    importProcessesZip: (saveFolder, zipPath, importNames) => call('process:importZip', saveFolder, zipPath, importNames),

    gatherBackup: () => call('backup:gather'),
    saveBackup: payload => withDownload(call('backup:save', payload)),
    pickBackup: async () => {
      const file = await pickFile('.json,application/json');
      if (!file) return {canceled: true};
      let parsed;
      try {parsed = JSON.parse(await file.text());}
      catch (err) {return {error: `Could not parse backup file: ${err.message || err}`, code: 'PARSE_FAILED'};}
      const checked = await call('backup:check', parsed);
      return checked && checked.ok ? {ok: true, path: file.name, payload: parsed} : checked;
    },
    applyBackup: payload => call('backup:apply', payload),
  };
})();
