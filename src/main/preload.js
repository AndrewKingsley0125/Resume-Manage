const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // True only on the computers allowed the JD-driven prompt (main/machine.js).
  jdDriven: process.argv.includes('--rm-jd-driven'),
  extensionState: (profileId, known) => ipcRenderer.invoke('extension:state', profileId, known),
  extensionRotateCode: profileId => ipcRenderer.invoke('extension:rotateCode', profileId),
  extensionUnlink: id => ipcRenderer.invoke('extension:unlink', id),
  extensionAssign: args => ipcRenderer.invoke('extension:assign', args),
  extensionCommand: args => ipcRenderer.invoke('extension:command', args),
  extensionReset: args => ipcRenderer.invoke('extension:reset', args),
  extensionSetCompany: args => ipcRenderer.invoke('extension:setCompany', args),
  extensionJobRecord: jobId => ipcRenderer.invoke('extension:jobRecord', jobId),
  extensionOpenJobFile: args => ipcRenderer.invoke('extension:openJobFile', args),
  extensionSiteAnswers: profileId => ipcRenderer.invoke('extension:siteAnswers', profileId),
  extensionSaveSiteAnswer: args => ipcRenderer.invoke('extension:saveSiteAnswer', args),
  extensionDeleteSiteAnswer: args => ipcRenderer.invoke('extension:deleteSiteAnswer', args),
  // The password job sites are signed in with. It is written to the operating system's key
  // store and never read back, so the screen only ever knows whether one is saved.
  extensionSetSitePassword: args => ipcRenderer.invoke('extension:setSitePassword', args),
  extensionHasSitePassword: profileId => ipcRenderer.invoke('extension:hasSitePassword', profileId),
  // Automatic mode belongs to one window at a time: a board asks for its profile before running it.
  extensionClaim: profileId => ipcRenderer.invoke('extension:claim', profileId),
  extensionRelease: profileId => ipcRenderer.invoke('extension:release', profileId),

  discoveryStatus: () => ipcRenderer.invoke('discovery:status'),
  discoveryDiscover: args => ipcRenderer.invoke('discovery:discover', args),
  discoverySync: () => ipcRenderer.invoke('discovery:sync'),
  discoveryStop: () => ipcRenderer.invoke('discovery:stop'),
  discoveryAddBoard: url => ipcRenderer.invoke('discovery:addBoard', url),
  discoverySearchProfile: profileId => ipcRenderer.invoke('discovery:searchProfile', profileId),
  discoverySaveSearchProfile: (profileId, search) => ipcRenderer.invoke('discovery:saveSearchProfile', profileId, search),
  discoveryMatches: (profileId, options) => ipcRenderer.invoke('discovery:matches', profileId, options),
  discoveryJob: id => ipcRenderer.invoke('discovery:job', id),
  discoveryVerify: id => ipcRenderer.invoke('discovery:verify', id),
  discoveryMark: (profileId, id, status) => ipcRenderer.invoke('discovery:mark', profileId, id, status),
  discoveryOpen: url => ipcRenderer.invoke('discovery:open', url),
  onDiscoveryEvent: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('discovery:event', listener);
    return () => ipcRenderer.removeListener('discovery:event', listener);
  },
  // A Windows notification for a job that needs you; clicking it brings this window back and
  // asks it to open that job (onOpenJob).
  notify: info => ipcRenderer.invoke('app:notify', info),
  exportIssues: () => ipcRenderer.invoke('issues:export'),
  siteResults: () => ipcRenderer.invoke('issues:sites'),
  logUsage: () => ipcRenderer.invoke('issues:usage'),
  setDebugLogging: (on) => ipcRenderer.invoke('issues:setDebug', on),
  clearLogs: () => ipcRenderer.invoke('issues:clear'),
  chromeStatus: () => ipcRenderer.invoke('chrome:status'),
  inboxList: profileId => ipcRenderer.invoke('inbox:list', profileId),
  inboxCount: profileId => ipcRenderer.invoke('inbox:count', profileId),
  inboxSet: args => ipcRenderer.invoke('inbox:set', args),
  restartChromeForJobs: () => ipcRenderer.invoke('chrome:restartForJobs'),
  onOpenJob: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('app:open-job', listener);
    return () => ipcRenderer.removeListener('app:open-job', listener);
  },
  generatePrompt: (profileId) => ipcRenderer.invoke('prompt:generate', profileId),
  listProfiles: () => ipcRenderer.invoke('profiles:list'),
  // The profiles were saved, by this window or another one.
  onProfilesChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('profiles:changed', listener);
    return () => ipcRenderer.removeListener('profiles:changed', listener);
  },
  saveProfiles: (profiles) => ipcRenderer.invoke('profiles:save', profiles),

  getResume: (profileId) => ipcRenderer.invoke('resume:get', profileId),
  saveResume: (profileId, data) =>
    ipcRenderer.invoke('resume:save', profileId, data),
  deleteResume: (profileId) => ipcRenderer.invoke('resume:delete', profileId),

  getPrompt: (profileId) => ipcRenderer.invoke('prompt:get', profileId),
  savePrompt: (profileId, text) =>
    ipcRenderer.invoke('prompt:save', profileId, text),
  deletePrompt: (profileId) => ipcRenderer.invoke('prompt:delete', profileId),

  getJd: (profileId) => ipcRenderer.invoke('jd:get', profileId),
  saveJd: (profileId, text) => ipcRenderer.invoke('jd:save', profileId, text),
  deleteJd: (profileId) => ipcRenderer.invoke('jd:delete', profileId),

  exportPdf: (args) => ipcRenderer.invoke('pdf:export', args),
  renderPdf: (html) => ipcRenderer.invoke('pdf:render', html),
  revealInFolder: (filePath) => ipcRenderer.invoke('pdf:reveal', filePath),

  pickFolder: (defaultPath) => ipcRenderer.invoke('dialog:pickFolder', defaultPath),

  listProcesses: (profileId, saveFolder) =>
    ipcRenderer.invoke('process:list', profileId, saveFolder),
  syncProcesses: (profileId, saveFolder) =>
    ipcRenderer.invoke('process:sync', profileId, saveFolder),
  checkCompanyDuplicate: (saveFolder, companyName, exceptPath) =>
    ipcRenderer.invoke('process:checkDuplicate', saveFolder, companyName, exceptPath),
  deleteProcesses: (profileId) =>
    ipcRenderer.invoke('process:delete', profileId),
  readJdFile: (filePath) => ipcRenderer.invoke('process:readJd', filePath),
  setProcessJobLink: (saveFolder, relativePath, url) =>
    ipcRenderer.invoke('process:setJobLink', saveFolder, relativePath, url),
  openProcessJobLink: (url) => ipcRenderer.invoke('process:openJobLink', url),
  readResumeFile: (filePath) =>
    ipcRenderer.invoke('process:readResume', filePath),
  openFolder: (folderPath) =>
    ipcRenderer.invoke('process:openFolder', folderPath),
  renameProcess: (profileId, saveFolder, relativePath, newName) =>
    ipcRenderer.invoke('process:rename', profileId, saveFolder, relativePath, newName),
  deleteProcessFolder: (profileId, saveFolder, relativePath) =>
    ipcRenderer.invoke('process:deleteFolder', profileId, saveFolder, relativePath),
  exportProcessesZip: (saveFolder, dateKey, firstName, lastName) =>
    ipcRenderer.invoke('process:exportZip', saveFolder, dateKey, firstName, lastName),
  pickImportZip: () => ipcRenderer.invoke('process:pickImportZip'),
  analyzeImportZip: (saveFolder, zipPath) =>
    ipcRenderer.invoke('process:analyzeImportZip', saveFolder, zipPath),
  importProcessesZip: (saveFolder, zipPath, importNames) =>
    ipcRenderer.invoke('process:importZip', saveFolder, zipPath, importNames),

  gatherBackup: () => ipcRenderer.invoke('backup:gather'),
  saveBackup: (payload) => ipcRenderer.invoke('backup:save', payload),
  pickBackup: () => ipcRenderer.invoke('backup:pick'),
  applyBackup: (payload) => ipcRenderer.invoke('backup:apply', payload),
});
