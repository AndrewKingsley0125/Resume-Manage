const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { MAX_EXTENSIONS, parseJobLinks } = require('../shared/profile-workflow');
const Resume = require('../shared/resume');
const { insertJd } = require('./prompt');
const { normalize: applicationDetails } = require('../shared/application-profile');
const { buildReport, siteStats } = require('./issue-log');
const PORT = 17373;
const originPattern = /^chrome-extension:\/\/[a-p]{32}$/;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
// What a generated DOCX is, so the file handed to a browser can be checked against the one this
// job exported: its length and content digest. A job description's fingerprint ignores spacing
// and case, so a page redrawn with the same words still counts as the same description.
const fileStamp = file => {try {const bytes = fs.readFileSync(file);return {bytes:bytes.length, sha256:digest(bytes)};} catch (_) {return null;}};
const jdStamp = jd => {const words = String(jd || '').replace(/\s+/g, ' ').trim().toLowerCase();return words ? digest(words).slice(0, 32) : '';};
// Automatic mode's limit on a profile: how many applications it runs at once (0, or missing, is
// off). Saved profiles are plain JSON, so it is read the same careful way everywhere.
const autoPilot = profile => {const count = Math.trunc(Number(profile && profile.autoPilot) || 0);return count > 0 ? Math.min(count, 10) : 0;};
const fail = (message, status = 400, code = '') => Object.assign(new Error(message), {status, ...(code ? {code} : {})});
const text = (value, limit = 200000) => typeof value === 'string' ? value.slice(0, limit) : '';

function createExtensionBridge({statePath, getProfiles, buildPrompt, exportResume, companyTaken = () => '', appArea = () => null, desktop = null, answerInbox = null, sitePassword = () => '', issueLog = null, now = Date.now}) {
  let state = {connections:[], jobs:[]};
  let server = null, error = '';
  const busy = new Set();
  const eventWaiters = new Map();
  // Closing: every browser running this app's jobs is told, so it can close the windows this
  // app had it open, and the app waits a moment to hear that it has.
  let closing = false;
  let closedWaiters = null;
  if (statePath && fs.existsSync(statePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (Array.isArray(saved.connections) && Array.isArray(saved.jobs)) state = saved;
    } catch (_) { error = 'Saved extension state could not be read.'; }
  }
  state.connections.forEach(c => {c.lastSeen = 0;});
  // Every linked browser belongs to a profile. A browser linked before that rule takes the
  // profile of the last job it ran; one that never ran a job is removed and pairs again.
  {
    const before = state.connections.length;
    state.connections = state.connections.filter(c => {
      if (c.profileId) return true;
      const last = state.jobs.filter(j => j.connectionId === c.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).at(-1);
      if (last) c.profileId = last.profileId;
      return !!c.profileId;
    });
    if (state.connections.length !== before) for (const job of state.jobs) if (!state.connections.some(c => c.id === job.connectionId) && job.status !== 'completed') job.status = 'unlinked';
  }
  // The state file holds every job ever run (tens of MB), and a running job changes it many times
  // a second. It is written at most once every SAVE_GAP_MS: a change after a quiet spell is saved
  // at once, and changes close together are saved together a moment later. stop() saves what is
  // still waiting. Written compact: indenting made the file a good deal bigger and slower to write.
  const SAVE_GAP_MS = 2000;
  let saveTimer = null, savedAt = 0;
  function writeState() {
    if (saveTimer) {clearTimeout(saveTimer);saveTimer = null;}
    savedAt = Date.now();
    const tmp = statePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state), {encoding:'utf8', mode:0o600});
    fs.renameSync(tmp, statePath);
  }
  function persist() {
    if (!statePath || saveTimer) return;
    const wait = savedAt + SAVE_GAP_MS - Date.now();
    if (wait <= 0) return writeState();
    saveTimer = setTimeout(() => {try {writeState();} catch (_) { /* tried again on the next change */ }}, wait);
    if (saveTimer.unref) saveTimer.unref();
  }
  function flush() {if (statePath && saveTimer) writeState();}
  function profileFor(job) {
    const profile = getProfiles().find(p => p.id === job.profileId);
    if (!profile) throw fail('Profile no longer exists.', 404);
    return profile;
  }
  // Each browser's step runner, as it last reported it (what runs now, what is queued, what waits
  // for ChatGPT or for you). Kept in memory only: it describes this moment.
  const runners = new Map();
  const RUNNER_STALE_MS = 120000;
  const safeConnection = c => {
    const runner = runners.get(c.id);
    return {id:c.id, name:c.name, connected:c.lastSeen > 0 && now() - c.lastSeen < 90000, lastSeen:c.lastSeen, pairedAt:c.pairedAt || null, profileId:c.profileId || null,
      runner:runner && now() - runner.at < RUNNER_STALE_MS ? runner : null};
  };
  function runnerReport(body) {
    const list = (value, max = 60) => Array.isArray(value) ? value.slice(0, max) : [];
    const id = value => /^[a-f0-9-]{8,64}$/.test(String(value || '')) ? String(value) : '';
    const item = entry => ({id:id(entry && entry.id), step:text(entry && entry.step, 40), name:text(entry && entry.name, 80), why:text(entry && entry.why, 200),
      since:Number(entry && entry.since) || 0, at:Number(entry && entry.at) || 0, for:text(entry && entry.for, 40)});
    const slots = {}, limits = {};
    for (const key of ['page', 'export']) {slots[key] = Math.max(0, Number(body.slots && body.slots[key]) || 0);limits[key] = Math.max(0, Number(body.limits && body.limits[key]) || 0);}
    return {at:now(), running:list(body.running).map(item).filter(entry => entry.id), queued:list(body.queued).map(id).filter(Boolean),
      later:list(body.later).map(item).filter(entry => entry.id), slot:list(body.slot).map(id).filter(Boolean),
      resting:list(body.resting, 200).map(item).filter(entry => entry.id), slots, limits};
  }
  const summary = job => ({id:job.id, profileId:job.profileId, connectionId:job.connectionId, url:job.url, company:job.company || '', title:job.title || '', status:job.status, needsCompany:!!job.needsCompany, needsPassword:!!job.needsPassword, completedAt:job.completedAt || null, outcome:job.outcome || null, failure:job.failure || null, exported:!!job.files, error:job.error || '', progress:job.progress || null, events:job.events || [], steps:job.steps || [], page:job.page || null, pendingResume:job.pendingResume || '', commands:pendingCommands(job).map(c => ({id:c.id, action:c.action, at:c.at, ...(c.response ? {response:c.response} : {})})), lastCommand:job.lastCommand || null,
    record:job.record ? {pages:(job.record.pages || []).length, screenshot:!!job.record.screenshot, at:job.record.at || 0} : null});
  // Steps the app can start for a job; its extension runs them and reports back.
  const COMMANDS = ['open','fullAuto','prepare','confirmResume','replaceResume','auto','scan','ask','fill','complete','fail','focus','details','stop'];
  const pendingCommands = job => (job.commands || []).filter(c => !c.done);
  const COMMAND_NAMES = {focus:'Show in Chrome', details:'Show details in Chrome', open:'Reopen windows', prepare:'Detect JD & write resume', confirmResume:'Confirm resume', auto:'Auto-fill', scan:'Scan questions', ask:'Ask ChatGPT', fill:'Fill form', complete:'Complete', fail:'Mark as failed', replaceResume:'Use revised resume', stop:'Stop'};
  const STATUS_EVENTS = {'tabs-opened':'Job window opened', 'tabs-ready':'Job page and ChatGPT ready', 'questions-scanned':'Questions scanned', 'answers-reviewed':'Answers approved for filling', 'filled':'Answers filled on the form'};
  function logEvent(job, text, level = 'info') {
    const message = String(text || '').trim();
    if (!message) return;
    const events = job.events || (job.events = []);
    if (events.length && events.at(-1).text === message) return;
    events.push({at:now(), text:message.slice(0, 400), level});
    if (events.length > 40) events.splice(0, events.length - 40);
    // A stop or an error also goes to the issue log (issue-log.js), in full and with its site.
    if (level === 'attention' || level === 'error') logIssue(job, {kind:'event', text:message, level});
  }
  // The values never written to the issue log: this profile's contact facts and site password.
  function secretsOf(job) {
    const profile = getProfiles().find(p => p.id === job.profileId) || {};
    const details = profile.applicationDetails || {};
    let password = '';try {password = sitePassword(job.profileId) || '';} catch (_) { /* none saved */ }
    const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
    return [profile.email, profile.phone, details.address1, details.address2, details.phone, profile.dob, fullName, password];
  }
  function logIssue(job, entry) {
    if (!issueLog) return;
    try {issueLog.record({jobId:job.id, company:job.company || '', title:job.title || '', url:job.url || '', stage:entry.stage || (job.progress && job.progress.key) || '', ...entry}, {secrets:secretsOf(job)});}
    catch (_) { /* the log never stops a job */ }
    // Questions left for you go to the profile's Questions for you (answer-inbox.js).
    if (answerInbox && entry.kind === 'field' && Array.isArray(entry.fields)) {
      let host = '';try {host = new URL(job.url).hostname;} catch (_) { /* no host */ }
      try {answerInbox.note(job.profileId, job, entry.fields, {host});} catch (_) { /* never stops a job */ }
    }
  }
  const profileName = id => {const p = getProfiles().find(item => item.id === id);return p ? [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Unnamed profile' : '';};
  // Each linked browser belongs to one profile and runs only that profile's jobs: the
  // profile's own pairing code is the only way to link one.
  const profileCodes = new Map();
  function codeFor(profileId) {
    if (!profileId) return '';
    if (!profileCodes.has(profileId)) profileCodes.set(profileId, crypto.randomBytes(16).toString('hex'));
    return profileCodes.get(profileId);
  }
  // A short fingerprint of everything summary() shows for a job, from small parts only (counts and
  // the newest entries rather than whole histories, icons and resumes), so it is cheap to take for
  // every job on every refresh.
  function fingerprint(job) {
    const events = job.events || [], icon = job.page && job.page.icon || '', pending = job.pendingResume || '';
    return crypto.createHash('sha1').update(JSON.stringify([job.profileId, job.connectionId, job.url, job.company, job.title, job.status,
      job.needsCompany, job.needsPassword, job.completedAt, job.outcome, job.failure, !!job.files, job.error, job.progress,
      events.length, events.at(-1), (job.steps || []).length, (job.steps || []).at(-1), job.page && job.page.title, icon.length, icon.slice(-32), pending.length, pending.slice(-64),
      pendingCommands(job).map(c => [c.id, c.action, c.at, c.response ? c.response.length : 0]), job.lastCommand, job.record && job.record.at])).digest('base64').slice(0, 16);
  }
  // The board asks every second or so. It says which jobs it already has (id: fingerprint), and
  // those come back as {id, fp, same:true} instead of in full: a profile with a thousand finished
  // jobs no longer has all their histories and icons copied across on every refresh. Only the
  // given profile's jobs are returned when one is named.
  function dashboard(profileId, known) {
    const jobs = profileId ? state.jobs.filter(job => job.profileId === profileId) : state.jobs;
    const have = known && typeof known === 'object' && !Array.isArray(known) ? known : null;
    return {port:PORT, running:!!server && server.listening, error, pairingCode:codeFor(profileId), maxConnections:MAX_EXTENSIONS,
      connections:state.connections.map(safeConnection), jobs:jobs.map(job => {
        const fp = fingerprint(job);
        return have && have[job.id] === fp ? {id:job.id, fp, same:true} : {...summary(job), fp};
      })};
  }
  function rotateCode(profileId) {
    if (!profileId) throw fail('Choose a profile.');
    profileCodes.set(profileId, crypto.randomBytes(16).toString('hex'));
    return dashboard(profileId);
  }
  function assign(profileId, url, connectionId, style = {}) {
    if (!server || !server.listening) throw fail('The local extension service is offline.');
    const profile = getProfiles().find(p => p.id === profileId);
    if (!profile || profile.applicationMode !== 'extension') throw fail('Choose an extension-mode profile.');
    const links = parseJobLinks(url);
    if (links.length !== 1 || !(profile.extensionJobLinks || []).includes(links[0])) throw fail('Save this job link on the profile first.');
    const client = state.connections.find(c => c.id === connectionId);
    if (!client) throw fail('Select a linked extension.');
    if (client.profileId !== profileId) throw fail(`${client.name} runs ${profileName(client.profileId) || 'another profile'}'s jobs. Pair a separate browser for this profile.`, 409);
    if (state.jobs.some(j => j.profileId === profileId && j.url === links[0] && !['completed','unlinked'].includes(j.status))) throw fail('This job is already assigned.');
    if (!style || typeof style !== 'object' || Array.isArray(style)) style = {};
    const job = {id:crypto.randomUUID(), profileId, connectionId, url:links[0], status:'assigned', createdAt:now(), style};
    logEvent(job, `Sent to ${client.name}`);
    state.jobs.push(job);persist();
    for (const finish of [...(eventWaiters.get(connectionId) || [])]) finish();
    return summary(job);
  }
  // confirmResume may carry the resume JSON as you edited it in the review.
  function command(profileId, jobId, action, options = {}) {
    if (!server || !server.listening) throw fail('The local extension service is offline.');
    if (!COMMANDS.includes(action)) throw fail('Unknown command.');
    const job = state.jobs.find(j => j.id === jobId && j.profileId === profileId);
    if (!job) throw fail('Job not found.', 404);
    if (['completed','unlinked'].includes(job.status)) throw fail('This application has ended.', 409);
    const client = state.connections.find(c => c.id === job.connectionId);
    if (!client) throw fail('This job\'s browser is no longer linked.', 409);
    if (pendingCommands(job).some(c => c.action === action)) throw fail('That step is already waiting for the browser.', 409);
    const entry = {id:crypto.randomUUID(), action, at:now()};
    if (action === 'confirmResume' && typeof options.response === 'string' && options.response.trim()) entry.response = text(options.response.trim(), 200000);
    if (COMMAND_NAMES[action]) logEvent(job, `You started: ${COMMAND_NAMES[action]}`);
    // Stop takes effect here at once: steps still waiting their turn are dropped, and the job
    // shows as stopped without waiting for the browser to say so.
    if (action === 'stop') {
      job.commands = [entry];
      job.progress = {text:'Stopped by you. Carry on with the steps yourself, or start it again.', level:'attention', key:'auto-finished', at:now()};
    } else job.commands = [...pendingCommands(job), entry];
    persist();
    for (const finish of [...(eventWaiters.get(client.id) || [])]) finish();
    return summary(job);
  }
  // Start over: the job is removed, so its link is back to "Not sent". The job's browser is
  // told to close its tabs and forget it, now or the next time it connects.
  function reset(profileId, jobId) {
    const job = state.jobs.find(j => j.id === jobId && j.profileId === profileId);
    if (!job) throw fail('Job not found.', 404);
    if (busy.has(job.id)) throw fail('This job is exporting its resume. Try again in a moment.', 409);
    state.jobs = state.jobs.filter(j => j !== job);
    if (state.connections.some(c => c.id === job.connectionId)) {
      state.cleanup = [...(state.cleanup || []).filter(item => item.jobId !== job.id), {jobId:job.id, connectionId:job.connectionId, at:now()}];
    }
    persist();
    for (const finish of [...(eventWaiters.get(job.connectionId) || [])]) finish();
    // The folder its resume and JD were exported to, for the app to delete.
    return {ok:true, url:job.url, ...(job.files && job.files.folder ? {folder:job.files.folder} : {})};
  }
  // The hiring company, typed in the app when the job description does not name it. The
  // resume and its folder use it.
  function setCompany(profileId, jobId, company) {
    const job = state.jobs.find(j => j.id === jobId && j.profileId === profileId);
    if (!job) throw fail('Job not found.', 404);
    const name = text(company, 250).trim();
    if (!name) throw fail('Enter the hiring company.');
    // Nothing exported yet: the company names the folder this job's files will live in, so a
    // name another application already took is refused here, while you can still type another.
    if (!job.files) {
      const taken = companyTaken(profileFor(job), name);
      if (taken) throw fail(taken, 409, 'DUPLICATE_FOLDER');
    }
    if (name !== job.company) {job.company = name;logEvent(job, `Company set to ${name}`);}
    // It stopped because nothing named the company: now that it has one, it carries on by
    // itself - the same step it was stopped at, with the resume ChatGPT already wrote.
    const waiting = job.needsCompany;
    if (waiting) {
      job.needsCompany = false;job.error = '';
      try {command(profileId, jobId, 'fullAuto');}
      catch (error) {logEvent(job, `Company set, but the job could not be started again: ${error.message}`, 'attention');}
    }
    persist();
    return summary(job);
  }
  // A password for job-site accounts was just saved: every job of that profile that stopped for
  // want of one carries on by itself, from the page it stopped on.
  function passwordSaved(profileId) {
    for (const job of state.jobs.filter(j => j.profileId === profileId && j.needsPassword)) {
      job.needsPassword = false;
      try {command(profileId, job.id, 'auto');}
      catch (error) {logEvent(job, `Password saved, but auto-fill could not be started again: ${error.message}`, 'attention');}
    }
    persist();
  }
  function unlink(id) {
    state.connections = state.connections.filter(c => c.id !== id);
    for (const job of state.jobs) if (job.connectionId === id && job.status !== 'completed') job.status = 'unlinked';
    persist();
    for (const finish of [...(eventWaiters.get(id) || [])]) finish();
    return true;
  }
  function pair(body, origin) {
    const owner = typeof body.code === 'string' && body.code ? [...profileCodes].find(([, code]) => code === body.code)?.[0] : undefined;
    if (!owner) throw fail('Pairing code is invalid. Copy the current code from the profile in Resume Manager.', 403);
    if (state.connections.length >= MAX_EXTENSIONS) throw fail('All 8 extension slots are linked. Unlink one in the app first.', 409);
    const token = crypto.randomBytes(32).toString('hex');
    const client = {id:crypto.randomUUID(), name:text(body.name, 80).trim() || 'Chrome extension', origin, tokenHash:digest(token), lastSeen:now(), pairedAt:now(), profileId:owner};
    state.connections.push(client);persist();return {id:client.id, token};
  }
  function authenticate(req, origin) {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const hash = digest(token);
    // Chrome omits Origin on some extension GET requests. Those still require the paired bearer token.
    const client = state.connections.find(c => (c.origin === origin || !origin && req.method === 'GET') && c.tokenHash === hash);
    if (!client) throw fail('Extension is not linked. Pair with the app again.', 401);
    client.lastSeen = now();return client;
  }
  // Work history on the application uses the employers printed on this job resume.
  function experienceFor(profile, job) {
    if (!profile || !job?.resume) return [];
    try {
      const roles = Resume.experience({...profile, useJsonEmployerNames:true}, job.resume);
      return roles.map(role => ({company:role.company || '', title:role.title || '', location:role.location || '', period:role.period || '', overview:role.overview || '', sentences:role.sentences || []}));
    } catch (_) {return [];}
  }
  // The application's own list of companies, newest first: {company, title, location, period,
  // overview, sentences}. It starts as the profile's employers; once ChatGPT's resume is in, it is
  // the resume JSON's companies, kept on the job, and the form is answered from it alone. The JSON
  // holds no dates, so each entry keeps the period of the profile job it was paired with.
  // null for a resume written by the JD-driven prompt, whose employers ChatGPT chose: they are not
  // the applicant's own, so that mode has no list and keeps its earlier handling.
  function companiesFor(profile, job) {
    if (job.companies !== undefined) return job.companies;
    if (!profile || Resume.isJdDriven(profile)) return null;
    if (job.resume) return experienceFor(profile, job);
    return Resume.workOf(profile).map(w => ({company:w.company || '', title:w.role || w.title || '', location:w.location || '', period:w.period || '', overview:'', sentences:[]}));
  }
  // Names in the generated resume that are no employer of the profile, however worded.
  function unknownCompanies(profile, companies) {
    const plain = value => ` ${String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
    const own = Resume.workOf(profile).map(w => plain(w.company)).filter(name => name.trim());
    return companies.map(item => item.company).filter(name => name && !own.some(mine => plain(name).includes(mine) || mine.includes(plain(name))));
  }
  function questionProfile(profile) {
    return Object.fromEntries(['firstName','lastName','location','email','phone','linkedin','github','website','portfolio','dob','education','certifications','customAnswers'].map(key => [key,profile[key] || '']).concat([['applicationDetails',applicationDetails(profile.applicationDetails)],
      // Options, "Profile links": optional link boxes are left empty when on.
      ['linksOnlyRequired',profile.linksOnlyRequired === true]]));
  }
  function detail(job) {
    const profile = profileFor(job);
    let prompt = '';
    if (job.jd) {
      const base = buildPrompt(profile);
      prompt = insertJd(base, job.jd);
      // Read last, so it holds over any research step: a company the JD does not name stays
      // blank, and Resume Manager asks for it when the resume is reviewed.
      prompt += '\n\nHIRING COMPANY RULE: Set the top-level "company" to the hiring company only when the job description above names it explicitly. If it does not, or the name is ambiguous, return exactly "company": "". Do not guess it, and do not take it from research, the job link, a recruiting agency, a job board, or the candidate\'s employers.';
    }
    // Automatic mode (the board sends and runs applications by itself, several at a time) runs
    // hands-off by definition: it never stops to review a resume, and it submits. Those two
    // switches are therefore forced while it is on, whatever the profile has saved, so turning
    // it off brings the saved settings back.
    const hands = autoPilot(profile) > 0;
    return {...summary(job), jd:job.jd || '', resumePrompt:prompt, profile:questionProfile(profile), companies:companiesFor(profile, job), experience:companiesFor(profile, job) || experienceFor(profile, job), resume:job.resume || null,
      // Automatic mode opens a job's window behind yours without the focus; otherwise in front.
      automatic:hands,
      fullAutoReviewResume:!hands && profile?.fullAutoReviewResume === true,
      autoSubmit:hands || profile?.autoSubmit === true,
      // Whether a job waiting for a code the site emailed may read it from this browser's own
      // Gmail. Off unless the profile turned it on: it opens the mailbox this Chrome is signed
      // in to, and nothing is read until a page actually asks for a code.
      emailCodes:profile?.emailCodes === true,
      // Debug logging (issue-log.js): off, the extension takes no page snapshots and does not
      // record your steps after a stop.
      debugLog:issueLog ? issueLog.debug() !== false : false,
      // Whether a job that has ended deletes its own ChatGPT conversation from the account.
      // On unless this profile turned it off, automatic mode included: it is about tidiness,
      // not about how the application is run.
      deleteChat:profile?.deleteChat !== false,
      // Which of the exported files goes into a site's resume upload: DOCX unless the profile
      // chose PDF. The extension takes the other one only where a site's upload refuses it.
      uploadFormat:profile?.uploadFormat === 'pdf' ? 'pdf' : 'docx',
      files:job.files ? {pdf:job.files.path, docx:job.files.docxPath, jd:job.files.jdPath} : null};
  }
  async function action(client, id, kind, body) {
    const job = state.jobs.find(j => j.id === id && j.connectionId === client.id);
    if (!job) throw fail('Assigned job not found.', 404);
    if (kind === 'detail') return detail(job);
    if (kind === 'docx' || kind === 'pdf') {
      const KIND=kind.toUpperCase(), name=`resume.${kind}`;
      const file=job.files && (kind === 'pdf' ? job.files.path : job.files.docxPath);
      if(!file)throw fail(`Generate and export the resume ${KIND} first.`,409);
      const absolute=path.resolve(file);
      if(path.extname(absolute).toLowerCase()!=='.'+kind)throw fail(`This job has no generated ${KIND}.`,409);
      if(job.files.folder && path.dirname(absolute)!==path.resolve(job.files.folder))throw fail('Invalid generated-file location.',403);
      let stat;try{stat=fs.lstatSync(absolute);}catch(_){throw fail(`Generated ${KIND} no longer exists. Export it again.`,404);}
      if(!stat.isFile() || stat.isSymbolicLink() || stat.size>10*1024*1024)throw fail(`Generated ${KIND} is not available for upload.`,409);
      const bytes=fs.readFileSync(absolute);
      // A browser is only ever handed the very file this job exported. One that no longer
      // matches what was written (overwritten, rebuilt elsewhere, or edited) is refused rather
      // than uploaded to a job site under this job's name.
      // The PDF has a stamp of its own; when, from where and from which JD come from the DOCX's,
      // as both are written together.
      const stamp=job.docxStamp, own=kind === 'pdf' ? job.pdfStamp : stamp;
      if(own && own.sha256 && (bytes.length!==own.bytes || digest(bytes)!==own.sha256))
        throw fail(`The ${KIND} exported for this job is not the file on disk any more. Export the resume again before uploading it.`,409);
      // Whether it was written from the job description this job holds now: a description read
      // again after the resume was exported means the resume is for the older one.
      const fromCurrentJd=!stamp || !stamp.jd || stamp.jd===jdStamp(job.jd);
      const named=[job.resume && job.resume.title, job.resume && job.resume.company].filter(Boolean).join(' at ');
      // Kept in the job's own history, so which resume went to the job site can be checked.
      logEvent(job, `${name} handed to ${client.name || 'the browser'} for upload${named ? ': ' + named : ''}${fromCurrentJd ? '' : ' - written from an earlier job description; write the resume again to match the page'}`, fromCurrentJd ? 'info' : 'attention');
      persist();
      return {name,type:kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',base64:bytes.toString('base64'),
        resume:{company:(job.resume && job.resume.company) || '', title:(job.resume && job.resume.title) || ''},
        exportedAt:(stamp && stamp.at) || null, fromCurrentJd, source:(stamp && stamp.source) || ''};
    }
    // The account this profile uses on job sites, asked for only when a job is standing at a
    // sign-in or sign-up page. It is never part of the job's details, so nothing that carries a
    // job around carries the password: the browser asks for it at the moment it is needed, and
    // the job's history records that it was used, never what it is.
    if (kind === 'credentials') {
      const profile = profileFor(job);
      const password = String(sitePassword(job.profileId) || '');
      if (!password) {
        // The card asks for it there and then; saving it starts this job's auto-fill again.
        if (!job.needsPassword) {job.needsPassword = true;logEvent(job, 'This site wants an account: enter the password for job-site accounts', 'attention');persist();}
        throw fail('No sign-in password is saved for this profile. Add one in Resume Manager, or sign in yourself.', 409);
      }
      if (job.needsPassword) job.needsPassword = false;
      logEvent(job, `Sign-in details given to ${client.name || 'the browser'} for ${(() => {try {return new URL(job.url).hostname;} catch (_) {return 'the job site';}})()}`);
      persist();
      return {email:String(profile.email || '').trim(), password, firstName:String(profile.firstName || '').trim(), lastName:String(profile.lastName || '').trim(), phone:String(profile.phone || '').trim()};
    }
    // What the job is doing right now, for the app's status view. Allowed during other work.
    if (kind === 'progress') {
      const level = ['attention','busy','idle'].includes(body.level) ? body.level : 'idle';
      // Sent before the browser got your Stop: the job does not go back to working.
      if (level === 'busy' && pendingCommands(job).some(command => command.action === 'stop')) return {ok:true};
      const key = /^[a-z-]{1,40}$/.test(body.key || '') ? body.key : '';
      const changed = !job.progress || job.progress.text !== text(body.text, 400).trim();
      job.progress = {text:text(body.text, 400).trim(), level, key, at:now()};
      if (changed) logEvent(job, job.progress.text, level === 'attention' ? 'attention' : 'info');
      // The resume step failed (ChatGPT refused or its reply could not be read): kept as the
      // job's failure until a resume is exported, so the job shows Failed rather than Ended.
      if (!job.files && (key === 'chatgpt-error' || key === 'full-auto-blocked' && body.stage === 'resume' && body.failed === true)) job.failure = {message:job.progress.text.replace(/^Needs you:\s*/, ''), at:now()};
      // The resume waiting for review, while it waits; gone once it is confirmed or replaced.
      if (key === 'confirm-resume' && typeof body.pendingResume === 'string') job.pendingResume = text(body.pendingResume, 200000);
      else delete job.pendingResume;
      // The job page's own title and icon, so the app can show the job before its JD is read.
      // Only a small inline image is kept; anything else keeps the icon it had.
      if (typeof body.pageTitle === 'string' || typeof body.icon === 'string') {
        const icon = typeof body.icon === 'string' && body.icon.length <= 60000 && /^data:image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(body.icon) ? body.icon : (job.page && job.page.icon || '');
        job.page = {title:typeof body.pageTitle === 'string' ? text(body.pageTitle, 200).trim() : (job.page && job.page.title || ''), icon};
      }
      persist();return {ok:true};
    }
    // What the extension saw when something failed (a field it could not fill, a page it could
    // not read): kept in the issue log only. Allowed at any time, an ended job's included.
    // One step Full auto or Auto-fill took (which step, why it was chosen, how long it took), for
    // the job's Steps in the app. Kept apart from its history, which it would crowd out.
    if (kind === 'step') {
      const steps = job.steps || (job.steps = []);
      const ms = Math.max(0, Math.round(Number(body.ms) || 0));
      steps.push({at:Number(body.at) || now(), step:text(body.step, 40), name:text(body.name, 80), why:text(body.why, 300), ms,
        ...(body.note ? {note:text(body.note, 300)} : {}), ...(body.error ? {error:text(body.error, 300)} : {})});
      if (steps.length > 100) steps.splice(0, steps.length - 100);
      persist();return {ok:true};
    }
    if (kind === 'issue') {
      logIssue(job, {kind:body.kind === 'field' ? 'field' : 'page', stage:text(body.stage, 40), category:text(body.category, 40) || undefined, level:'attention',
        text:text(body.text, 2000), url:typeof body.url === 'string' && body.url ? body.url : job.url,
        fields:Array.isArray(body.fields) ? body.fields.slice(0, 40) : undefined,
        detail:body.detail && typeof body.detail === 'object' ? body.detail : undefined,
        versions:body.versions && typeof body.versions === 'object' ? body.versions : undefined,
        snapshot:body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : undefined});
      return {ok:true};
    }
    // The extension finished (or could not run) a command the app sent.
    if (kind === 'command-result') {
      const command = (job.commands || []).find(c => c.id === body.commandId);
      if (!command) throw fail('Unknown command.', 404);
      command.done = true;
      // Bringing the window forward is not a step of the application: only a failure is kept.
      if (!['focus','details'].includes(command.action) || body.ok !== true) {
        job.lastCommand = {action:command.action, ok:body.ok === true, message:text(body.message, 600).trim(), at:now()};
        logEvent(job, `${COMMAND_NAMES[command.action] || command.action}: ${job.lastCommand.message || (job.lastCommand.ok ? 'done' : 'failed')}`, job.lastCommand.ok ? 'info' : 'error');
      }
      job.commands = (job.commands || []).filter(c => !c.done).concat([]);persist();return {ok:true};
    }
    if (job.status === 'completed') throw fail('Application already marked ended.', 409);
    if (busy.has(id)) throw fail('Another operation for this job is in progress.', 409);
    if (kind === 'jd') {
      if (job.files) throw fail('Files already exported. Start a new assignment to change its JD.', 409);
      if (!text(body.description).trim()) throw fail('Job description is empty.');
      job.jd = text(body.description).trim();job.company = text(body.company, 250).trim() || job.company || '';job.title = text(body.title, 250).trim();
      job.status = 'jd-received';job.error = '';logEvent(job, `Job description read${job.title ? ': ' + job.title : ''}`);persist();return detail(job);
    }
    if (kind === 'resume') {
      if (!job.jd) throw fail('Send the job description first.');
      // A revised resume (you asked ChatGPT for changes) replaces the exported files, only
      // when asked to.
      const replacing = !!job.files;
      if (replacing && body.replace !== true) throw fail('Files are already exported for this job.', 409);
      // The company you entered when exporting (neither the job nor the resume named one).
      if (text(body.company, 250).trim() && !String(job.company || '').trim()) job.company = text(body.company, 250).trim();
      busy.add(id);
      try {
        const result = await exportResume(profileFor(job), text(body.response), job, {replace:replacing});
        // A save folder that already holds a folder for this company means another application
        // to the same company: there is nowhere to write this resume, and no step here can
        // resolve it. The code travels to the browser, which ends the job as Failed.
        if (!result || result.error) throw fail(result && result.error || 'Resume export failed.', result && result.code === 'DUPLICATE_FOLDER' ? 409 : 400, (result && result.code) || '');
        // The hiring company ChatGPT named in the resume JSON is the job's company.
        if (String(result.resume && result.resume.company || '').trim()) job.company = text(result.resume.company, 250).trim();
        const profile = profileFor(job);
        job.companies = Resume.isJdDriven(profile) ? null : experienceFor(profile, {resume:result.resume});
        const unknown = job.companies ? unknownCompanies(profile, job.companies) : [];
        if (unknown.length) logEvent(job, `Check the resume: ${unknown.join(', ')} ${unknown.length === 1 ? 'is not an employer' : 'are not employers'} in your profile`, 'attention');
        job.files = result.files;job.resume = result.resume;job.status = replacing && job.status !== 'jd-received' ? job.status : 'resume-exported';job.error = '';delete job.failure;
        // What was exported, to check the DOCX against when a browser asks for it later: the
        // file's own digest, a fingerprint of the job description it was written from, and
        // where the resume came from.
        const sources = {confirmed:'you reviewed and confirmed it', matched:"ChatGPT's reply to this job's own resume request", unmatched:"the newest reply in this job's ChatGPT conversation, which could not be matched to this job's request"};
        const source = Object.keys(sources).includes(body.source) ? body.source : '';
        job.docxStamp = {at:now(), jd:jdStamp(job.jd), source, ...(fileStamp(job.files && job.files.docxPath) || {})};
        job.pdfStamp = fileStamp(job.files && job.files.path) || null;
        if (source) logEvent(job, `Resume written from ${sources[source]}`, source === 'unmatched' ? 'attention' : 'info');
        logEvent(job, replacing ? 'Resume replaced with the revised one (PDF and DOCX)' : 'Resume exported (PDF and DOCX)');persist();return detail(job);
      } catch (e) {
        // A duplicate company folder is named as what it is, on the card and in the history,
        // and its code is kept on the way out so the browser can end the job on it.
        const duplicate = e.code === 'DUPLICATE_FOLDER';
        const said = duplicate ? `Duplicate company folder: ${e.message}` : `Resume export failed: ${e.message}`;
        // No hiring company is not a failure: nothing was written, and typing one on the job
        // is all it needs. It waits for you, and carries on by itself once you have (setCompany).
        if (e.code === 'COMPANY_NEEDED') {
          job.needsCompany = true;job.error = 'name the hiring company for this job';delete job.failure;
          logEvent(job, 'Needs you: ChatGPT\'s resume names no hiring company. Type it on this job and it carries on by itself.', 'attention');
          persist();throw fail(e.message, 409, e.code);
        }
        job.error = e.message;job.failure = {message:said, at:now()};logEvent(job, said, 'error');persist();
        throw fail(e.message, e.status || 400, e.code || '');
      } finally {busy.delete(id);}
    }
    if (kind === 'status') {
      if (!['tabs-opened','tabs-ready','questions-scanned','answers-reviewed','filled'].includes(body.status)) throw fail('Invalid job status.');
      if (job.status !== body.status) logEvent(job, STATUS_EVENTS[body.status]);
      job.status = body.status;persist();return summary(job);
    }
    // What the application was filled with, page by page, and the site's confirmation as a
    // picture: kept with the job so a Done card shows what went out. The picture is a file next
    // to the app's data, never sent anywhere.
    if (kind === 'record') {
      const record = job.record || (job.record = {pages:[], screenshot:'', at:0});
      if (body.page && typeof body.page === 'object') {
        const value = item => typeof item === 'string' ? text(item, 2000) : typeof item === 'boolean' || typeof item === 'number' ? String(item)
          : Array.isArray(item) ? item.filter(entry => typeof entry === 'string').slice(0, 30).map(entry => text(entry, 300)).join(', ') : '';
        const fields = (Array.isArray(body.page.fields) ? body.page.fields : []).slice(0, 200)
          .map(field => ({label:text(field && field.label, 300).trim(), value:value(field && field.value)})).filter(field => field.label);
        const page = {n:Math.max(1, Math.min(99, Math.floor(Number(body.page.n)) || record.pages.length + 1)), url:text(body.page.url, 500), title:text(body.page.title, 200), at:now(), fields};
        // The same page recorded again (filled again after Next did not move): the newest stands.
        const at = record.pages.findIndex(item => item.n === page.n && item.url === page.url);
        if (at >= 0) record.pages[at] = page;else record.pages.push(page);
        if (record.pages.length > 40) record.pages.splice(0, record.pages.length - 40);
      }
      if (typeof body.screenshot === 'string') {
        const picture = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(body.screenshot);
        if (!picture) throw fail('Invalid screenshot.');
        if (statePath) {
          const folder = path.join(path.dirname(statePath), 'application-records', job.id);
          fs.mkdirSync(folder, {recursive:true});
          const file = path.join(folder, `confirmation.${picture[1] === 'png' ? 'png' : 'jpg'}`);
          fs.writeFileSync(file, Buffer.from(picture[2], 'base64'));
          record.screenshot = file;record.screenshotAt = now();
        }
      }
      record.at = now();
      persist();return {ok:true};
    }
    if (kind === 'complete') {
      if (body.confirmed !== true) throw fail('Confirm manually that the application ended.');
      // Ended means it went through; a job ended without a resume, or marked failed, is Failed.
      const outcome = ['submitted','failed'].includes(body.outcome) ? body.outcome : job.files && !job.failure ? 'submitted' : 'failed';
      // Why it ended, as the browser knows it: the site's confirmation, or what stopped the
      // application (ChatGPT refusing to write a resume for a job that demands a clearance,
      // onsite or hybrid attendance). A failure's reason becomes its message, so the Failed
      // card says what happened instead of "No resume was exported".
      const reason = text(body.reason, 300).trim();
      job.status = 'completed';job.completedAt = now();job.outcome = outcome;
      if (outcome === 'failed') job.failure = {message:reason || job.failure?.message || job.error || (job.files ? 'Marked failed' : 'No resume was exported'), at:now()};
      logEvent(job, outcome === 'failed' ? `Marked failed: ${job.failure.message}` : reason ? `Submitted: ${reason}` : 'Marked ended');
      logIssue(job, {kind:'outcome', level:outcome === 'failed' ? 'error' : 'info', category:outcome, text:outcome === 'failed' ? job.failure.message : reason || 'Ended',
        detail:{automated:(job.events || []).some(event => /Form filled and ".*" clicked|Clicked ".*"\. Confirming/.test(event.text || ''))}});
      persist();return summary(job);
    }
    throw fail('Unknown operation.', 404);
  }
  // ---------- Saved answers for each job site ----------
  // The answers a profile gives the questions a job site asks on every job ("How did you hear
  // about us?", "Are you authorized to work..."), one book per site (greenhouse, lever, workday,
  // or a careers site's hostname):
  //   {basis, answers:{key:{label, answer, savedAt, jobs, manual?, editedAt?, ...}}, seen:{key:{jobId:value}}}
  // The extension learns them from filled forms and reads them back on new jobs (core.mjs).
  // They used to live in each browser; they live here so you can see and change them in the app.
  // An answer you add or edit is "manual": it is used on every job from then on, and learning
  // never replaces it.
  const SITE_NAME = /^[a-z0-9][a-z0-9.-]{0,120}$/;
  const plainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const siteName = value => {const name = String(value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');return SITE_NAME.test(name) ? name : '';};
  const answerValue = value => typeof value === 'string' ? text(value, 2000) : typeof value === 'boolean' || typeof value === 'number' ? value
    : Array.isArray(value) ? value.filter(item => typeof item === 'string').slice(0, 50).map(item => text(item, 500)) : null;
  function profileBooks(profileId) {return (state.siteAnswers || {})[profileId] || {};}
  function booksFor(profileId) {
    if (!state.siteAnswers) state.siteAnswers = {};
    return state.siteAnswers[profileId] || (state.siteAnswers[profileId] = {});
  }
  // A book the extension wrote after learning from a form. It replaces the saved one, except that
  // an answer you set here and the extension had not seen yet (or deleted) is kept as you left it.
  function learnedBook(profileId, site, book) {
    const name = siteName(site);
    if (!profileId || !name) throw fail('Unknown site.');
    const books = booksFor(profileId);
    if (book === null) {delete books[name];persist();return {ok:true};}
    if (!plainObject(book) || !plainObject(book.answers || {}) || !plainObject(book.seen || {})) throw fail('Invalid saved answers.');
    const saved = books[name] || {answers:{}};
    const answers = {...book.answers};
    for (const [key, entry] of Object.entries(saved.answers || {})) {
      if (entry && entry.manual && (!answers[key] || (answers[key].editedAt || 0) < (entry.editedAt || 0))) answers[key] = entry;
    }
    // Deleted here after the browser last read this book: stays deleted. Learned again later
    // (the site kept asking it), it is saved again.
    const deleted = plainObject(saved.deleted) ? saved.deleted : {};
    for (const [key, at] of Object.entries(deleted)) if (answers[key] && !answers[key].manual && (answers[key].savedAt || 0) <= at) delete answers[key];
    // The site's wording learned from choices you fixed (core.mjs learnAlias): kept as sent, or as it was.
    const aliases = plainObject(book.aliases) && JSON.stringify(book.aliases).length < 200000 ? book.aliases : saved.aliases;
    books[name] = {basis:String(book.basis || ''), answers, seen:book.seen || {}, ...(Object.keys(deleted).length ? {deleted} : {}), ...(aliases ? {aliases} : {})};
    persist();
    return {ok:true};
  }
  // The answers a browser had saved before they moved here, sent once per profile. What the app
  // already holds for a site wins; the browser's fills the gaps.
  function importBook(profileId, body) {
    if (!profileId) throw fail('This browser runs no profile.');
    if (body.done) {state.siteAnswersImported = {...state.siteAnswersImported, [profileId]:true};persist();return {ok:true};}
    const name = siteName(body.site);
    if (!name || !plainObject(body.book)) throw fail('Invalid saved answers.');
    const books = booksFor(profileId), saved = books[name];
    books[name] = saved ? {...body.book, ...saved, answers:{...(body.book.answers || {}), ...(saved.answers || {})}, seen:{...(body.book.seen || {}), ...(saved.seen || {})}} : body.book;
    persist();
    return {ok:true};
  }
  // For the app's Saved answers window: every site with its answers, newest first.
  // The site's wording learned from choices you fixed (book.aliases, by host, question and the
  // answer tried), listed beside the answers under keys of their own so it can be changed or
  // deleted there too.
  const WORDING = 'wording:', SEP = '\u0001';
  function wordingEntries(book) {
    const out = [];
    for (const [host, questions] of Object.entries((book && plainObject(book.aliases) && book.aliases) || {}))
      for (const [question, entries] of Object.entries(questions || {}))
        for (const [from, entry] of Object.entries(entries || {}))
          out.push({key:WORDING + [host, question, from].join(SEP), label:`"${from}" in ${String(entry.label || question.split('|').slice(1).join('|'))} (${host})`, answer:entry.answer, wording:true, manual:!!entry.manual, jobs:0, savedAt:entry.editedAt || entry.savedAt || 0});
    return out;
  }
  function wordingSlot(book, key) {
    const [host, question, from] = String(key).slice(WORDING.length).split(SEP);
    const entries = book && book.aliases && book.aliases[host] && book.aliases[host][question];
    return entries && entries[from] ? {host, question, from, entries} : null;
  }
  function siteAnswers(profileId) {
    return Object.entries(profileBooks(profileId)).map(([site, book]) => ({site,
      answers:[...Object.entries((book && book.answers) || {}).map(([key, entry]) => ({key, label:String(entry.label || ''), answer:entry.answer,
        manual:!!entry.manual, jobs:entry.jobs || Object.keys((book.seen || {})[key] || {}).length, savedAt:entry.editedAt || entry.savedAt || 0})), ...wordingEntries(book)]
        .sort((a, b) => b.savedAt - a.savedAt)}))
      .sort((a, b) => a.site.localeCompare(b.site));
  }
  // Adds or changes one answer. Without a key it is a new question, saved under "*|" and its
  // wording (it matches that question on the site whatever box the site uses).
  function saveSiteAnswer(profileId, {site, key, label, answer} = {}) {
    const name = siteName(site), question = text(String(label || '').trim(), 500), value = answerValue(answer);
    if (!profileId) throw fail('Choose a profile.');
    if (!name) throw fail('Enter the job site: greenhouse, lever, workday, or the site\'s address (jobs.example.com).');
    if (!question) throw fail('Enter the question.');
    if (value === null || value === '' || Array.isArray(value) && !value.length) throw fail('Enter the answer.');
    const books = booksFor(profileId);
    if (String(key || '').startsWith(WORDING)) {
      const slot = wordingSlot(books[name], key);
      if (!slot) throw fail('That wording is no longer saved.', 404);
      if (typeof value !== 'string') throw fail('Enter the wording the site uses, as one choice.');
      slot.entries[slot.from] = {...slot.entries[slot.from], answer:value, manual:true, editedAt:now()};
      persist();
      return siteAnswers(profileId);
    }
    const book = books[name] || (books[name] = {basis:'', answers:{}, seen:{}});
    if (!book.answers) book.answers = {};
    const same = Object.entries(book.answers).find(([k, entry]) => k.startsWith('*|') && String(entry.label || '').trim().toLowerCase() === question.toLowerCase());
    const id = key && book.answers[key] ? key : same ? same[0] : `*|${question.toLowerCase()}#0`;
    const at = now();
    book.answers[id] = {...(book.answers[id] || {}), label:key && book.answers[key] ? book.answers[key].label : question, answer:value, manual:true, editedAt:at, savedAt:at};
    if (plainObject(book.deleted)) delete book.deleted[id];
    persist();
    return siteAnswers(profileId);
  }
  // Forgets one answer, and how often the site asked it: the question must then be seen on two
  // more jobs before an answer is saved for it again.
  function deleteSiteAnswer(profileId, {site, key} = {}) {
    const book = profileBooks(profileId)[siteName(site)];
    if (String(key || '').startsWith(WORDING)) {
      const slot = wordingSlot(book, key);
      if (!slot) throw fail('That wording is no longer saved.', 404);
      delete slot.entries[slot.from];
      persist();
      return siteAnswers(profileId);
    }
    if (!book || !book.answers || !book.answers[key]) throw fail('That answer is no longer saved.', 404);
    delete book.answers[key];
    if (book.seen) delete book.seen[key];
    book.deleted = Object.fromEntries([...Object.entries(plainObject(book.deleted) ? book.deleted : {}), [key, now()]].slice(-200));
    persist();
    return siteAnswers(profileId);
  }
  // The screen the app is on, for the browser to open each job's window there. Only plain
  // numbers travel: anything else is treated as "not known".
  function screenArea(profileId) {
    let area;try {area = appArea(profileId);} catch (_) {return null;}
    if (!area) return null;
    const value = key => Number.isFinite(Number(area[key])) ? Math.round(Number(area[key])) : null;
    const [left, top, width, height] = ['left','top','width','height'].map(value);
    return width > 0 && height > 0 && left !== null && top !== null ? {left, top, width, height} : null;
  }
  function clientState(client) {
    const jobs = state.jobs.filter(j => j.connectionId === client.id);
    // The extension shows which profile this browser runs.
    // The cursor changes when a job is assigned or a command is queued, so a waiting extension wakes.
    const queued = jobs.flatMap(j => pendingCommands(j).map(c => c.id)).join(',');
    const cleanup = (state.cleanup || []).filter(item => item.connectionId === client.id).map(item => item.jobId);
    return {client:{...safeConnection(client),profileName:profileName(client.profileId)},jobs:jobs.map(summary),cleanup,appArea:screenArea(client.profileId),...(closing ? {closing:true} : {}),
      cursor:(jobs.at(-1)?.id || '') + (queued ? '|' + queued : '') + (cleanup.length ? '|x' + cleanup.join(',') : '')};
  }
  function waitForAssignment(client, res) {
    return new Promise(resolve => {
      const waiting = eventWaiters.get(client.id) || new Set();
      eventWaiters.set(client.id,waiting);
      let timer;
      const finish = () => {
        clearTimeout(timer);waiting.delete(finish);res.removeListener('close',finish);
        if (!waiting.size) eventWaiters.delete(client.id);
        resolve();
      };
      waiting.add(finish);res.once('close',finish);timer = setTimeout(finish,20000);
    });
  }
  async function handle(req, res) {
    const origin = req.headers.origin || '';
    const reply = (status, data) => {res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
    try {
      if (!originPattern.test(origin) && !(req.method === 'GET' && !origin)) throw fail('Only paired Chrome extensions may use this service.', 403);
      if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) throw fail('Invalid host.', 403);
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      if (req.method === 'OPTIONS') {res.writeHead(204);res.end();return;}
      let body = {};
      if (req.method === 'POST') {
        let size = 0; const chunks = [];
        for await (const chunk of req) {size += chunk.length;if (size > 1024 * 1024) throw fail('Request too large.', 413);chunks.push(chunk);}
        try {body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');} catch (_) {throw fail('Invalid JSON.');}
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('Invalid request body.');
      }
      if (req.url === '/v1/pair' && req.method === 'POST') return reply(200, pair(body, origin));
      const client = authenticate(req, origin);
      if (req.url === '/v1/state' && req.method === 'GET') return reply(200, clientState(client));
      // The step runner's queue right now, for the app's Queue panel.
      if (req.url === '/v1/runner' && req.method === 'POST') {runners.set(client.id, runnerReport(body || {}));return reply(200, {ok:true});}
      // The browser has closed the windows this app had it open, and is done.
      if (req.url === '/v1/closed' && req.method === 'POST') {
        if (closedWaiters) {
          closedWaiters.waiting.delete(client.id);
          if (!closedWaiters.waiting.size) closedWaiters.done();
        }
        return reply(200, {ok:true});
      }
      // The browser closed a started-over job's tabs and forgot it.
      if (req.url === '/v1/cleanup-done' && req.method === 'POST') {
        state.cleanup = (state.cleanup || []).filter(item => !(item.connectionId === client.id && item.jobId === body.jobId));
        persist();return reply(200, {ok:true});
      }
      // Saved answers for the browser's own profile (see siteAnswers below).
      if (req.url === '/v1/site-answers' && req.method === 'GET') return reply(200, {books:profileBooks(client.profileId), imported:!!(state.siteAnswersImported || {})[client.profileId]});
      if (req.url === '/v1/site-answers' && req.method === 'POST') return reply(200, learnedBook(client.profileId, body.site, body.book));
      if (req.url === '/v1/site-answers/import' && req.method === 'POST') return reply(200, importBook(client.profileId, body));
      // Job windows on the app's own virtual desktop (see desktops.js): whether the app is on a
      // desktop other than the one in view, and moving a new window (found by a marker in its
      // title) there.
      if (req.url === '/v1/desktop' && req.method === 'GET') return reply(200, desktop ? await desktop.status(client.profileId) : {known:false});
      if (req.url === '/v1/desktop/place' && req.method === 'POST') return reply(200, desktop ? await desktop.place(client.profileId, String(body.marker || '')) : {moved:false, reason:'not available'});
      const eventUrl = new URL(req.url,'http://127.0.0.1');
      if (eventUrl.pathname === '/v1/events' && req.method === 'GET') {
        const cursor = eventUrl.searchParams.get('after') || '';
        if (clientState(client).cursor === cursor) await waitForAssignment(client,res);
        if (res.destroyed) return;
        if (!state.connections.some(c => c.id === client.id)) throw fail('Extension was unlinked.',401);
        client.lastSeen = now();
        return reply(200,clientState(client));
      }
      const match = /^\/v1\/jobs\/([a-f0-9-]+)(?:\/(jd|resume|status|complete|docx|pdf|credentials|progress|command-result|issue|step|record))?$/.exec(req.url);
      if (!match || req.method !== (!match[2] || ['docx','pdf','credentials'].includes(match[2]) ? 'GET' : 'POST')) throw fail('Unknown endpoint.', 404);
      return reply(200, await action(client, match[1], match[2] || 'detail', body));
    } catch (e) {reply(e.status || 500, {error:e.status ? e.message : `Local extension service failed: ${String(e && e.message || e).slice(0, 300)}`, ...(e.status && e.code ? {code:e.code} : {})});if (!e.status) console.error('Extension bridge:', e);}
  }
  async function start(port = PORT) {
    if (server) return;
    server = http.createServer(handle);
    server.requestTimeout = 120000;
    await new Promise(resolve => {
      server.once('error', e => {error = e.code === 'EADDRINUSE' ? 'Port 17373 is in use. Close the other Resume Manager instance.' : e.message;server = null;resolve();});
      server.listen(port, '127.0.0.1', resolve);
    });
    return server && server.address();
  }
  // Saves any change still waiting (see persist), then closes the service.
  async function stop() {try {flush();} catch (_) { /* the last save stands */ }if (server) {const current = server;server = null;current.closeAllConnections();await new Promise(resolve => current.close(resolve));}}
  // Tells every browser still connected that the app is closing, so the windows it opened for
  // this app's jobs close with it, and waits only a moment for them: a browser that does not
  // answer leaves its windows open, which is better than holding the app from closing.
  async function closeBrowserWindows({within = 4000} = {}) {
    if (!server || !server.listening) return;
    closing = true;
    const live = state.connections.filter(client => now() - client.lastSeen < 90000).map(client => client.id);
    if (!live.length) return;
    const told = new Promise(resolve => {closedWaiters = {waiting:new Set(live), done:resolve};});
    // Every browser waiting on the long poll hears it now.
    for (const [, waiting] of eventWaiters) for (const finish of [...waiting]) finish();
    await Promise.race([told, new Promise(resolve => setTimeout(resolve, within))]);
    closedWaiters = null;
  }
  // Each exported job's resume folder and job link, so the Manage process table can show the
  // link of resumes exported before links were saved in the folder.
  const exportedLinks = () => state.jobs.filter(job => job.files && job.files.folder && job.url).map(job => ({folder:job.files.folder, url:job.url}));
  // The issue report (issue-log.js): every job this app ran, by site, with why it stopped.
  function issueReport({appVersion = ''} = {}) {
    const secrets = [...new Set(state.jobs.map(job => job.profileId))].flatMap(profileId => secretsOf({profileId}));
    return buildReport({jobs:state.jobs, issues:issueLog ? issueLog.read() : [], appVersion, generatedAt:now(), secrets});
  }
  // How well each site runs (issue-log.js siteStats), for the app's Site results window.
  function siteResults(options = {}) {return siteStats(state.jobs, {now:now(), ...options});}
  const profileOfJob = id => (state.jobs.find(job => job.id === id) || {}).profileId || '';
  // A job's record for the app window: its pages of answers, its confirmation picture (as a data
  // URL, read from its own file) and which resume files it has.
  function jobRecord(jobId) {
    const job = state.jobs.find(item => item.id === jobId);
    if (!job) throw fail('Job not found.', 404);
    const record = job.record || {pages:[]};
    let screenshot = null;
    try {
      if (record.screenshot && fs.existsSync(record.screenshot)) screenshot = `data:image/${/\.png$/i.test(record.screenshot) ? 'png' : 'jpeg'};base64,${fs.readFileSync(record.screenshot).toString('base64')}`;
    } catch (_) {screenshot = null;}
    const exists = file => !!file && fs.existsSync(file);
    return {pages:record.pages || [], screenshot, screenshotAt:record.screenshotAt || 0,
      resume:job.files ? {pdf:exists(job.files.path), docx:exists(job.files.docxPath), folder:exists(job.files.folder)} : null};
  }
  // Opens one of the job's own files (its resume, its folder, its confirmation picture): only
  // those paths, never one the window names.
  function jobFile(jobId, which) {
    const job = state.jobs.find(item => item.id === jobId);
    if (!job) throw fail('Job not found.', 404);
    const files = job.files || {}, record = job.record || {};
    const file = {pdf:files.path, docx:files.docxPath, folder:files.folder, screenshot:record.screenshot}[which];
    if (!file || !fs.existsSync(file)) throw fail('That file is not there any more.', 404);
    return file;
  }
  return {profileOfJob, jobRecord, jobFile, start, stop, closeBrowserWindows, passwordSaved, issueReport, siteResults, dashboard, assign, unlink, rotateCode, command, reset, setCompany, exportedLinks, siteAnswers, saveSiteAnswer, deleteSiteAnswer};
}
module.exports = { createExtensionBridge, PORT };
