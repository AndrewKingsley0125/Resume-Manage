import {captureCodeCopy} from './code-copy.mjs';
import {arrangeWorkspace, panelBounds} from './layout.mjs';
import {decideNext, complaintAbout, liveFailures, blockingFailures, fallbackChoice, CHOICE_FAILURE, methodPrompt, parseMethodPlans, planFor, flowTryKeys, FLOW_SAME_STEP_LIMIT, FLOW_STEP_LIMIT, FLOW_STEP_KIND, FLOW_LIMITS, FLOW_DRAW_TRIES, APP_URL, mailCode, pickCodeMail, pickLinkMails, asksForEmailLink, pickVerifyLink, describeLinks, phoneFormats, isPhoneField, codeMailOrder, describeMails, looksLikeCodeMail, jobInFlight, experienceAnswers, resumeEmployerAnswers, phoneCorrections, expectedPay, fillOnlyRequired, linkKind, placeChoice, notApplicable, answersPrompt, parseAnswers, eligibilityError, refusedJob, decodeReply, rememberAnswers, recallAnswers, currentAnswers, carryPageState, optionAnswer, answerableQuestions, mergeGeneratedAnswers, resumeResponse, notPromptExample, profileAnswers, profileBasis, learnSiteAnswers, recallSiteAnswers, learnAlias, aliasFor, siteAnswerCount, missingQuestionText, runProgress, jdSources, parseJdSource, plainJd, looksLikeApplicationForm, onlyNotices, trimApplicationForm, postingFallbacks} from './core.mjs';
import {createHalts, isStopped, stoppedError, withoutRunState} from './halt.mjs';
// Which jobs have a step running. A stopped job's halt ends when its step lets go of its lock.
const locks = new class extends Set {delete(id) {const held = super.delete(id);halts.released(id);return held;}}();
const halts = createHalts(id => locks.has(id));
let watching = false;
let runWrites = Promise.resolve();
const request = async (path, body, publicRequest = false) => {
  const {credentials} = await chrome.storage.local.get('credentials');
  if (!credentials && !publicRequest) throw new Error('Pair this extension with Resume Manager first.');
  const res = await fetch(APP_URL + path, {method:body === undefined ? 'GET' : 'POST', headers:{'Content-Type':'application/json', ...(!publicRequest ? {Authorization:`Bearer ${credentials.token}`} : {})}, body:body === undefined ? undefined : JSON.stringify(body), signal:AbortSignal.timeout(120000)});
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || `App returned ${res.status}`), data.code ? {code:data.code} : {});
  return data;
};
// ---------- The issue log ----------
// What the extension saw when a job stopped, sent to the app's issue log (src/main/issue-log.js)
// so the cause can be found later: the page (pageReport in page-tools.js) and, for a field it
// could not fill, the control, the answer tried and the options the site showed. Never waited
// on and never allowed to fail a job.
const fieldSnapshot = (field, result = {}) => !field ? null : {
  label:field.label, type:field.type, controlKind:field.controlKind || '', fillMode:field.fillMode || '', answerFormat:field.answerFormat || '',
  required:!!field.required, site:field.site || '', experience:field.experience || null, name:String(field.name || '').slice(0, 80),
  options:(Array.isArray(field.options) ? field.options : []).slice(0, 40), optionCount:Array.isArray(field.options) ? field.options.length : 0, optionsStatus:field.optionsStatus || '',
  answer:result.answer ?? null, error:result.error || '', candidates:(result.candidates || []).slice(0, 30), query:result.query || '', value:result.value ?? null,
  // What the site offered and showed at the moment it failed, and each try's outcome.
  ...(Array.isArray(result.shown) ? {shown:result.shown.slice(0, 60), shownCount:result.shownCount ?? result.shown.length, display:result.display || ''} : {}),
  ...(Array.isArray(result.attempts) ? {attempts:result.attempts.slice(0, 6)} : {}),
};
// With it goes a snapshot of the page's markup, made safe on the page (see snapshot in
// page-tools.js): the failed fields' own blocks and the form. Taken in the frame the fields
// are in, since some forms sit in a frame of their own (iCIMS).
// Whether Resume Manager keeps debug logging (page snapshots, your steps after a stop): on
// unless it was turned off there. Asked again at most once a minute.
let debugFlag = {on:true, at:0};
async function debugLogging(id) {
  if (Date.now() - debugFlag.at < 60000) return debugFlag.on;
  const job = await request(jobPath(id)).catch(() => null);
  if (job) debugFlag = {on:job.debugLog !== false, at:Date.now()};
  return debugFlag.on;
}
async function reportIssue(id, body, tabId = null, {fields = [], frameId = null, whole = false} = {}) {
  try {
    const frame = frameId ?? fields.find(field => field?.frameId != null)?.frameId ?? 0;
    const shown = tabId ? await page(tabId, 'pageReport', [], frame).catch(() => null) : null;
    // Debug logging off in Resume Manager: no copy of the page.
    const debug = await debugLogging(id);
    const shot = tabId && debug ? await page(tabId, 'snapshot', [fields.map(field => field?.localId).filter(Boolean), {whole}], frame).catch(() => null) : null;
    await request(jobPath(id) + '/issue', {...body, ...(shown ? {url:shown.url, detail:{...(body.detail || {}), page:shown}} : {}), ...(shot ? {snapshot:shot} : {}),
      versions:{extension:chrome.runtime.getManifest().version, pageTools:shown?.version ?? null}});
  } catch (_) { /* the log never stops a job */ }
}
// ---------- ChatGPT finished its reply: an event, not a poll ----------
// ChatGPT streams each reply as the response to the prompt's POST to its backend-api
// (".../conversation"). That stream closes the moment the reply is finished, or fails, and
// Chrome reports it here with the tab it came from. The job waiting on that tab is checked
// then, and its reply collected the usual way (checkResponse -> chat-response-ready). A few
// checks follow it, since the page draws the finished reply a moment after the stream ends.
// The in-page watch keeps a slow check (every 10 seconds) only in case this signal never comes.
const CHAT_STREAM = {urls:['https://chatgpt.com/backend-api/*'], types:['xmlhttprequest']};
const lastStreamEnd = new Map();
function chatStreamEnded(details) {
  if (details.method !== 'POST' || details.tabId < 0 || !/conversation/i.test(details.url)) return;
  const at = Date.now();
  lastStreamEnd.set(details.tabId, at);
  replyFinishedOn(details.tabId, at).catch(() => {});
}
async function replyFinishedOn(tabId, at) {
  const run = Object.values(await runs()).find(item => item.chatTabId === tabId && item.responseMonitor?.status === 'waiting');
  if (!run) return;
  for (const delay of [300, 1500, 4000]) setTimeout(() => {
    // A newer reply on the same tab has its own checks.
    if (lastStreamEnd.get(tabId) === at) quietChat(tabId, 'checkResponse').catch(() => {});
  }, delay);
}
if (chrome.webRequest) {
  chrome.webRequest.onCompleted.addListener(chatStreamEnded, CHAT_STREAM);
  chrome.webRequest.onErrorOccurred.addListener(chatStreamEnded, CHAT_STREAM);
}
// Scan job site (the panel's debug button, offered when a site was not read or Full auto
// stopped): everything the extension can see about this job, in one issue-log record for
// debugging. Each frame's debugReport (page-tools.js), what the JD reader takes, the job
// window's tabs, the job's own state (Full auto, the ChatGPT replies it waited for and what
// came of them, the answers and fill results) and the app's recent events, with a whole-page
// snapshot. Nothing on the page is clicked or filled. No snapshot is taken of ChatGPT's tab.
const SECRET_KEY = /password|secret|token|cookie|credential|base64|docx/i;
function plainState(value, depth = 0) {
  if (typeof value === 'string') return value.length > 1500 ? value.slice(0, 1500) + ` ... (${value.length} characters)` : value;
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? null : value;
  // The issue log keeps 6 levels: what is deeper is kept as text.
  if (depth >= 3) {const json = JSON.stringify(value) || '';return json.length > 1500 ? json.slice(0, 1500) + ' ...' : json;}
  if (Array.isArray(value)) return value.slice(0, 60).map(item => plainState(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) if (!SECRET_KEY.test(key)) out[key] = plainState(item, depth + 1);
  return out;
}
const plainUrl = url => {try {const parsed = new URL(url);return parsed.origin + parsed.pathname;} catch (_) {return String(url || '').slice(0, 80);}};
async function debugScan(id) {
  const run = (await runs())[id] || {};
  const job = await request(jobPath(id)).catch(() => null);
  const tab = run.jobTabId ? await chrome.tabs.get(run.jobTabId).catch(() => null) : null;
  if (!tab) throw new Error("This job's site tab is not open. Choose Check pages, then scan again.");
  if (!/^https?:/.test(tab.url || '')) throw new Error('The job tab is not showing a web page yet. Open the job site in it, then scan again.');
  const tabId = tab.id;
  let frames = [], frameError = '';
  try {
    await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['page-tools.js']});
    const results = await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:async () => {try {return await globalThis.ResumeApplyPage.debugReport();} catch (error) {return {error:error.message};}}});
    frames = results.map(item => ({frameId:item.frameId, ...(item.result || {error:'This frame returned nothing.'})}));
  } catch (error) {frameError = error.message;}
  // Every frame Chrome knows of, read or not (a frame the extension has no access to).
  const known = await chrome.webNavigation?.getAllFrames({tabId}).catch(() => null) || null;
  const reader = await pageJob(tabId).catch(error => ({error:error.message}));
  const windowTabs = await chrome.tabs.query({windowId:tab.windowId}).catch(() => []);
  // The questions go in the record's field list, each with its frame; the frames without them.
  const fields = frames.flatMap(frame => (frame.questions?.fields || []).map(field => ({...fieldSnapshot(field), frameId:frame.frameId, id:String(field.id || '').slice(0, 40)}))).slice(0, 40);
  const frameDetail = frames.map(({questions, ...frame}) => ({...frame, questions:questions?.error ? questions : {count:questions?.count ?? 0, adapter:questions?.adapter || '', missed:questions?.missed || []}}));
  const formFrameId = [...frames].sort((a, b) => (b.questions?.count || 0) - (a.questions?.count || 0))[0]?.frameId ?? 0;
  const shot = await page(tabId, 'snapshot', [[], {whole:true}], 0).catch(() => null);
  const formShot = formFrameId ? await page(tabId, 'snapshot', [[], {}], formFrameId).catch(() => null) : null;
  const top = frames.find(frame => frame.frameId === 0) || {};
  const questionCount = frames.reduce((sum, frame) => sum + (frame.questions?.count || 0), 0);
  const jdLength = String(reader?.description || '').length;
  const summary = [`${frames.length} frame${frames.length === 1 ? '' : 's'} read${known ? ` of ${known.length}` : ''}`, `site reader: ${top.adapter?.name || 'unknown'}`,
    `JD: ${jdLength ? `${jdLength} characters (${reader.found || 'page'})` : 'not found'}`, `${questionCount} question${questionCount === 1 ? '' : 's'}`,
    ...(top.blocker && !top.blocker.error ? [`blocker: ${top.blocker.kind}`] : []), ...(run.fullAutoBlocker ? [`Full auto stopped: ${run.fullAutoBlocker.message}`] : [])].join('; ');
  const detail = {
    scan:{at:new Date().toISOString(), tab:{url:plainUrl(tab.url), title:tab.title || '', status:tab.status}, frameError,
      knownFrames:(known || []).slice(0, 20).map(frame => ({frameId:frame.frameId, parent:frame.parentFrameId, url:plainUrl(frame.url), read:frames.some(item => item.frameId === frame.frameId)})),
      windowTabs:windowTabs.map(item => ({url:plainUrl(item.url || item.pendingUrl), title:(item.title || '').slice(0, 120), active:item.active,
        role:item.id === run.jobTabId ? 'job' : item.id === run.chatTabId ? 'chatgpt' : ''}))},
    frames:frameDetail.slice(0, 8),
    jdReader:reader?.error ? reader : {title:reader?.title || '', company:reader?.company || '', source:reader?.source || '', found:reader?.found || '', length:jdLength,
      start:String(reader?.description || '').slice(0, 1500), solid:solid(reader)},
    // ChatGPT's part: the replies this job waited for and what came of them, not the page.
    run:plainState({...run, humanTrace:undefined}), humanSteps:run.humanTrace ? {since:new Date(run.humanTrace.since).toISOString(), steps:(run.humanTrace.steps || []).slice(-60).map(stepLine)} : null,
    app:job ? {progress:job.progress || null, status:job.status || '', company:job.company || '', title:job.title || '', resumeExported:job.exported ?? !!job.files, error:job.error || '', failure:job.failure || null, lastCommand:job.lastCommand || null,
      events:(job.events || []).slice(-40).map(event => `${event.at ? new Date(event.at).toISOString().slice(11, 19) : ''} ${event.level || ''} ${event.text || ''}`.trim())} : null,
  };
  await request(jobPath(id) + '/issue', {kind:'page', stage:'debug', category:'debug-scan', text:`Site scan you asked for: ${summary}`.slice(0, 1900), url:tab.url, fields, detail,
    ...(shot ? {snapshot:{...shot, fields:formShot ? {'form frame':formShot.page} : {}}} : {}),
    versions:{extension:chrome.runtime.getManifest().version, pageTools:top.report?.version ?? null}});
  const tracing = await debugLogging(id);
  if (tracing) await startHumanTrace(id,'you scanned the job site').catch(()=>{});
  return {message:`Site scan saved to Resume Manager's issue log: ${summary}. ${tracing ? 'From now on your own steps on the job site are recorded too (never what you type), and saved when the job ends. ' : ''}Export it from the app with Export issue report.`};
}
// ---------- What you did after automation stopped ----------
// When Full auto stops for you, or you scan the job site, the job tab records your own steps
// (traceStep in page-tools.js: real clicks, choices and pages, never what you type) until
// the job ends, Full auto runs again, the tab closes, 3 hours pass or 300 steps are kept.
// Then they go to the issue log as one record, so the next build can learn how you got
// through: the button you pressed, the dialog choice, the page that followed.
const TRACE_STEPS = 300, TRACE_MS = 3 * 60 * 60 * 1000;
let traceWrites = Promise.resolve();
async function traceTab(tabId, method) {
  await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['page-tools.js']}).catch(() => {});
  await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:name => {try {return globalThis.ResumeApplyPage[name]();} catch (_) {return null;}},args:[method]}).catch(() => {});
}
// After the extension restarts (an update), the recordings still open are picked up again in
// their tabs: the old listener went with the old extension.
async function resumeHumanTraces() {
  for (const run of Object.values(await runs())) if (run?.humanTrace?.active && Number.isInteger(run.jobTabId)) traceTab(run.jobTabId, 'traceStart').catch(() => {});
}
setTimeout(() => resumeHumanTraces().catch(() => {}), 3000);
async function startHumanTrace(id, because) {
  const run = (await runs())[id];
  if (!run?.jobTabId || !(await debugLogging(id))) return;
  if (!run.humanTrace?.active) await saveRun(id, {humanTrace:{active:true, since:Date.now(), because:String(because || '').slice(0, 400), steps:[]}});
  await traceTab(run.jobTabId, 'traceStart');
}
const sameStep = (a, b) => a && b && ['type','text','question','chose','option','page','href'].every(key => (a[key] ?? '') === (b[key] ?? '')) && b.at - a.at < 1500;
function addHumanStep(step, tabId) {
  if (!tabId || !step || typeof step !== 'object') return;
  traceWrites = traceWrites.then(async () => {
    const run = Object.values(await runs()).find(item => item.jobTabId === tabId && item.humanTrace?.active);
    if (!run) return;
    const trace = run.humanTrace, at = Number(step.at) || Date.now();
    if (at - trace.since > TRACE_MS) {await flushHumanTrace(run.id, 'it ran for 3 hours');return;}
    const clean = plainState({...step, at, ...(locks.has(run.id) ? {whileExtensionWorked:true} : {})});
    if (sameStep(trace.steps.at(-1), clean)) return;
    const steps = [...trace.steps, clean];
    await saveRun(run.id, {humanTrace:{...trace, steps}});
    // Each one shown in the job's Steps as it happens, so what you do can be followed live.
    if (clean.type !== 'page' || clean.headings?.length) request(jobPath(run.id) + '/step', {at, step:'you', name:'What you did', why:'', ms:0, note:stepLine(clean).slice(0, 300)}).catch(() => {});
    if (steps.length >= TRACE_STEPS) await flushHumanTrace(run.id, `${TRACE_STEPS} steps were recorded`);
  }).catch(() => {});
}
const stepLine = step => {
  const what = step.type === 'page' ? `page ${step.page || ''}${step.headings?.length ? ` "${step.headings[0]}"` : ''}`
    : step.type === 'click' ? `click ${step.control || ''} "${step.text || step.question || ''}"${step.question && step.text ? ` (${step.question})` : ''}`
    : step.type === 'choose' ? `choose "${step.chose}" for "${step.question}"`
    : step.type === 'check' || step.type === 'uncheck' ? `${step.type} "${step.option || step.question}"`
    : step.type === 'type' ? `type ${step.characters} characters in "${step.question}"`
    : step.type === 'upload' ? `upload ${step.files || 'a file'} to "${step.question}"`
    : `${step.type} ${step.text || step.url || ''}`;
  return `${what}${step.inDialog ? ' [dialog]' : ''}`.replace(/\s+/g, ' ').trim();
};
async function flushHumanTrace(id, why) {
  const run = (await runs())[id], trace = run?.humanTrace;
  if (!trace) return;
  await saveRun(id, {humanTrace:null});
  if (run.jobTabId) traceTab(run.jobTabId, 'traceStop').catch(() => {});
  const steps = (trace.steps || []).map(step => ({...step, after:`${Math.max(0, Math.round((step.at - trace.since) / 1000))}s`}));
  if (!steps.some(step => step.type !== 'page')) return;
  // The issue log keeps 60 items to a list: the steps go in lists of 60.
  const groups = [];for (let start = 0; start < steps.length; start += 60) groups.push(steps.slice(start, start + 60));
  await request(jobPath(id) + '/issue', {kind:'page', stage:'human', category:'human-steps',
    text:`What you did after automation stopped (${steps.length} steps; ended because ${why}): ${steps.map(stepLine).join(' > ')}`.slice(0, 1990),
    url:steps.find(step => step.page)?.page || '', detail:{startedBecause:trace.because, endedBecause:why, started:new Date(trace.since).toISOString(), steps:groups},
    versions:{extension:chrome.runtime.getManifest().version}}).catch(() => {});
}
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (change.status !== 'complete') return;
  if (Object.values(await runs()).some(run => run.jobTabId === tabId && run.humanTrace?.active)) traceTab(tabId, 'traceStart').catch(() => {});
});
chrome.tabs.onCreated.addListener(tab => {if (tab.openerTabId) addHumanStep({type:'new tab', url:(tab.pendingUrl || tab.url || '').replace(/[?#].*$/, ''), at:Date.now()}, tab.openerTabId);});
chrome.tabs.onRemoved.addListener(async tabId => {
  const run = Object.values(await runs()).find(item => item.jobTabId === tabId && item.humanTrace?.active);
  if (run) traceWrites = traceWrites.then(() => flushHumanTrace(run.id, 'the job tab was closed')).catch(() => {});
});
// The frame most of a job's questions are in: where its form is.
const formFrame = run => {const counts = new Map();for (const field of run?.fields || []) counts.set(field.frameId, (counts.get(field.frameId) || 0) + 1);return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;};
// Jobs live in session storage, which Chrome empties when the extension reloads. When it reloads
// itself for a new build (newerOnDisk), it first hands that storage over in local storage, and
// it is put back here before anything reads it: the browser kept running, so every tab id and
// every job - its scanned questions, its answers, the reply it waits for - is still valid.
const HANDOVER_MS = 2 * 60 * 1000;
const restored = (async () => {
  const {handover} = await chrome.storage.local.get('handover');
  if (!handover) return;
  await chrome.storage.local.remove('handover');
  if (Date.now() - (handover.at || 0) > HANDOVER_MS) return;
  if (Object.keys(await chrome.storage.session.get(null)).length) return;
  await chrome.storage.session.set(handover.session || {});
})().catch(() => {});
async function runs() {await restored;return (await chrome.storage.session.get('runs')).runs || {};}
async function saveRun(id, patch, {stopping = false} = {}) {
  // The step of a job you stopped may still write what it was doing: never that the job runs.
  if (halts.has(id)) {
    halts.cover(id, ...['jobTabId','chatTabId'].map(key => patch[key]).filter(Number.isInteger));
    if (!stopping) patch = withoutRunState(patch);
  }
  const saved = runWrites.then(async () => {const all = await runs();all[id] = {...all[id],id,...patch};await chrome.storage.session.set({runs:all});
    const {runAnchors={}}=await chrome.storage.local.get('runAnchors');
    const run=all[id], anchor={session:await browserSession()};
    for(const key of ['jobTabId','chatTabId','groupId','deleteChat','chatConversation'])if(run[key]!==undefined)anchor[key]=run[key];
    for(const key of ['resumeReceipt','answerReceipt'])if(run[key])anchor[key]=Object.fromEntries(['marker','userMessageId','conversationPath','sentAt','responseBaseline'].filter(k=>run[key][k]!==undefined).map(k=>[k,run[key][k]]));
    if(run.responseMonitor?.status==='waiting')anchor.responseMonitor=run.responseMonitor;
    runAnchors[id]=anchor;await chrome.storage.local.set({runAnchors});return run;});
  runWrites = saved.catch(() => {});
  saved.then(run => reportProgress(id, run)).catch(() => {});
  // Started, stopped or finished by any path (a ChatGPT error, Stop, the end of a form): what is
  // kept for a restart follows at once, so a job that ended is never carried on after one.
  if (['fullAuto','autopilot','submitWatch'].some(key => key in patch)) saved.then(() => rememberFlow(id)).catch(() => {});
  return saved;
}
// Tells the app what this job is doing now ("Waiting for ChatGPT", "Needs you: ..."), so the
// app can show every job's progress in one place. Sent only when it changes.
const reported = new Map(), reportTimers = new Map();
function reportProgress(id, run) {
  clearTimeout(reportTimers.get(id));
  reportTimers.set(id, setTimeout(async () => {
    reportTimers.delete(id);
    const body = {...runProgress(run), ...(await pageInfo(run))};
    // The resume ChatGPT wrote, so it can be reviewed and confirmed in the app.
    if (body.key === 'confirm-resume' && typeof run.pendingResumeResponse === 'string') body.pendingResume = run.pendingResumeResponse.slice(0, 200000);
    const key = JSON.stringify(body);
    if (reported.get(id) === key) return;
    request(jobPath(id) + '/progress', body).then(() => reported.set(id, key)).catch(() => {});
  }, 300));
}
// The job page's title and icon, so the app can show which job it is before its JD is read.
// The icon is sent as a small inline image: the app does not load anything from job sites.
const pageIcons = new Map();
async function pageInfo(run) {
  try {
    const tab = await chrome.tabs.get(run.jobTabId);
    const info = {};
    if (tab.status === 'complete' && tab.title && !/^https?:\/\//.test(tab.title)) info.pageTitle = tab.title;
    if (tab.favIconUrl && /^https?:/.test(tab.favIconUrl)) {
      if (!pageIcons.has(tab.favIconUrl)) pageIcons.set(tab.favIconUrl, await inlineIcon(tab.favIconUrl).catch(() => ''));
      if (pageIcons.get(tab.favIconUrl)) info.icon = pageIcons.get(tab.favIconUrl);
    }
    return info;
  } catch (_) {return {};}
}
async function inlineIcon(url) {
  const res = await fetch(url, {signal:AbortSignal.timeout(5000)});
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!/^image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|gif|webp)$/.test(type) || bytes.length > 40000) return '';
  let binary = '';for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:${type};base64,${btoa(binary)}`;
}
// When a job page finishes loading or changes its title or icon, tell the app.
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (!change.title && !change.favIconUrl && change.status !== 'complete') return;
  for (const [id, run] of Object.entries(await runs())) if (run.jobTabId === tabId) {
    reportProgress(id, run);
    if (change.status === 'complete') {
      // The page's tools, so a Submit you click on a page the extension never read is seen too.
      chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['page-tools.js']}).catch(() => {});
      if (run.submitWatch) watchSubmission(id).catch(() => {});
    }
  }
});
// Which conversation ChatGPT opened for a job, remembered the moment its tab first has a
// /c/<id> URL. Only the first one is kept: that is the conversation this job's prompts went
// to, so it stays the only one the job may ever delete, whatever the tab shows later.
const conversationOf = url => {
  const found = /^https:\/\/chatgpt\.com\/u?c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i.exec(url || '');
  return found ? found[1].toLowerCase() : '';
};
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  const conversation = conversationOf(change.url);
  if (!conversation) return;
  for (const [id, run] of Object.entries(await runs()))
    if (run.chatTabId === tabId && !run.chatConversation) await saveRun(id,{chatConversation:conversation});
});
// The job's own ChatGPT conversation, deleted from the signed-in account once the job ends,
// unless the profile turned that off. Sent while the tab is still open, and only for the
// conversation recorded above, so no other chat in the account is touched. A conversation
// deleted here leaves ChatGPT's history and cannot be brought back from this app.
async function deleteJobChat(id, run) {
  // The run as it stands now: a conversation id recorded after this job's close was scheduled
  // is still the one to delete.
  const current = {...run, ...((await runs())[id] || {})};
  if (!run || current.deleteChat === false || !Number.isInteger(current.chatTabId)) return;
  const conversation = current.chatConversation || conversationOf((await chrome.tabs.get(current.chatTabId).catch(() => null))?.url);
  if (!conversation) return;
  const say = message => chrome.runtime.sendMessage({event:'fill-progress',id,message}).catch(() => {});
  try {
    await chat(current.chatTabId,'deleteConversation',conversation);
    say('Its ChatGPT conversation was deleted from your ChatGPT history.');
  } catch (error) {
    say(`Its ChatGPT conversation could not be deleted (${error.message}). Delete it in ChatGPT yourself if you want it gone.`);
  }
}
// Tab and window ids are only valid until Chrome quits: after a restart the same numbers
// belong to other tabs, or to none. Every browser session gets its own mark, and ids saved
// in another session are never reused.
let sessionMark = null;
function browserSession() {
  return sessionMark ||= restored.then(() => chrome.storage.session.get('browserSession')).then(async ({browserSession: mark}) => {
    if (mark) return mark;
    const fresh = crypto.randomUUID();await chrome.storage.session.set({browserSession:fresh});return fresh;
  });
}
// Both of the job's tabs still exist.
async function liveTabs(run) {
  if (!run || !Number.isInteger(run.jobTabId) || !Number.isInteger(run.chatTabId) || run.jobTabId === run.chatTabId) return false;
  try {await Promise.all([chrome.tabs.get(run.jobTabId),chrome.tabs.get(run.chatTabId)]);return true;} catch (_) {return false;}
}
async function recoverRun(id) {
  const {runAnchors={}}=await chrome.storage.local.get('runAnchors');
  const anchor=runAnchors[id];
  if(anchor && anchor.session===await browserSession() && await liveTabs(anchor)) {
    try {const tab=await chrome.tabs.get(anchor.chatTabId);if(tab.url && new URL(tab.url).hostname==='chatgpt.com')return saveRun(id,anchor);}catch(_){}
  }
  // Recover older installations from the group belonging to this exact assigned job URL.
  const job=await request(jobPath(id));
  const sites=await chrome.tabs.query({url:job.url});
  const pairs=[];
  for(const site of sites.filter(tab=>tab.groupId>=0)) {
    const members=await chrome.tabs.query({groupId:site.groupId});
    for(const chat of members.filter(tab=>tab.url && new URL(tab.url).hostname==='chatgpt.com'))pairs.push({jobTabId:site.id,chatTabId:chat.id,groupId:site.groupId,windowId:site.windowId});
  }
  if(pairs.length===1)return saveRun(id,{...pairs[0],ready:false});
  return null;
}
// The job's run, only while its tabs are open: found again if Chrome restored them under new ids.
async function findRun(id) {
  const run=(await runs())[id];
  if(await liveTabs(run))return run;
  return recoverRun(id);
}
async function getRun(id) {const run=await findRun(id);if(!run)throw new Error("This job's window is not open. Choose Reopen windows.");return run;}
// For a step you start: if the job's window is gone (closed, or Chrome was restarted),
// it is opened again first, so the step carries on instead of failing.
async function ensureRun(id) {
  const run=await findRun(id);
  if(run)return run;
  const job=await request(jobPath(id));
  if(['completed','unlinked'].includes(job.status))throw new Error('This application has already ended.');
  await openTabs(id,{checkReady:false});
  return getRun(id);
}
const jobPath = id => '/v1/jobs/' + encodeURIComponent(id);
// Saved answers for each profile and site, kept across jobs. Writes are queued
// so a fill and a submit report arriving together cannot drop each other.
let siteWrites = Promise.resolve();
// The books live in Resume Manager, where you can see, edit and add to them (its Saved answers
// window), and every browser running the profile shares them. What this browser saved before
// they moved there is sent once, then left as it was.
async function siteBooksOf(profileId) {
  const result=await request('/v1/site-answers');
  if(!result.imported && profileId) {
    const local=((await chrome.storage.local.get('siteAnswers')).siteAnswers || {})[profileId] || {};
    for(const [site,book] of Object.entries(local))await request('/v1/site-answers/import',{site,book}).catch(()=>{});
    await request('/v1/site-answers/import',{done:true}).catch(()=>{});
    if(Object.keys(local).length)return (await request('/v1/site-answers')).books || {};
  }
  return result.books || {};
}
function rememberSite(job,fields,values) {
  const write=siteWrites.then(async()=>{
    if(!job?.profileId)return 0;
    const books=await siteBooksOf(job.profileId),basis=profileBasis(job.profile);
    let saved=0;
    for(const site of new Set(fields.map(field=>field.site).filter(Boolean))) {
      const result=learnSiteAnswers(books[site],fields.filter(field=>field.site===site),values,{jobId:job.id,company:job.company,basis,ownList:Array.isArray(job.companies)});
      await request('/v1/site-answers',{site,book:result.book});saved+=result.saved;
    }
    return saved;
  });
  siteWrites=write.catch(()=>{});
  return write;
}
// ---------- Learning from your fixes ----------
// A choice that could not be set is remembered with the answer tried (failedFills). When you
// then set it yourself and move the page on (its Next, Save and Continue or Submit), your choice
// is learned as the site's wording for that answer (core.mjs learnAlias), and used the next time
// that answer is filled on that site. Matched by question, since a field's id changes per scan.
const CHOICE_FIELD=new Set(['combobox','select','radio','multiselect']);
const sameSlot=(a,b)=>JSON.stringify(a?.experience || null)===JSON.stringify(b?.experience || null);
async function siteBooksForJob(id) {
  try {const job=await request(jobPath(id));return job?.profileId?await siteBooksOf(job.profileId):{};} catch (_) {return {};}
}
// The answer in the site's own wording, where one was learned and the field offers it.
function inSiteWording(books,field,answer) {
  const alias=aliasFor(books[field.site],field,answer);
  if(alias==null)return answer;
  return optionAnswer(field,alias)!=null?alias:answer;
}
function withFailedFills(run,failures) {
  const kept=(run.failedFills || []).filter(entry=>Date.now()-entry.at<12*3600000);
  for(const {field,answer} of failures) {
    if(!field || !CHOICE_FIELD.has(field.type) || answer==null || answer==='')continue;
    kept.push({label:field.label,type:field.type,site:field.site || '',pageUrl:field.pageUrl || '',experience:field.experience || null,answer,at:Date.now()});
  }
  return kept.slice(-60);
}
function learnFromFixes(id,job,run,fields,values) {
  const attempts=run?.failedFills || [];
  if(!attempts.length || !job?.profileId)return Promise.resolve(0);
  const valueOf=new Map(values.map(item=>[item.id,item.value]));
  const write=siteWrites.then(async()=>{
    const books=await siteBooksOf(job.profileId),changed=new Map(),used=new Set(),learned=[];
    for(const attempt of attempts) {
      const field=fields.find(item=>item.label===attempt.label && item.type===attempt.type && sameSlot(item,attempt) && valueOf.has(item.id));
      const site=field?.site || attempt.site;
      if(!field || !site)continue;
      const chosen=valueOf.get(field.id);
      const result=learnAlias(changed.get(site) || books[site],{...field,pageUrl:field.pageUrl || attempt.pageUrl},attempt.answer,chosen);
      if(!result.learned)continue;
      changed.set(site,result.book);used.add(attempt);learned.push(`"${attempt.answer}" is "${chosen}" for ${field.label}`);
    }
    for(const [site,book] of changed)await request('/v1/site-answers',{site,book});
    if(used.size) {
      await saveRun(id,{failedFills:attempts.filter(attempt=>!used.has(attempt))});
      chrome.runtime.sendMessage({event:'fill-progress',id,message:`Learned from your fix: on this site ${learned.join('; ')}.`}).catch(()=>{});
    }
    return used.size;
  });
  siteWrites=write.catch(()=>{});
  return write;
}
// Answers that need no ChatGPT: saved site answers in the site's wording, then
// profile facts. Contact fields are "fixed": they come from the profile or stay blank.
// The way of writing the phone number each site took, by its host: learned when one refused it.
const hostOf = url => {try {return new URL(url).hostname;} catch (_) {return '';}};
async function phoneFormatFor(url) {return ((await chrome.storage.local.get('phoneFormats')).phoneFormats || {})[hostOf(url)] || 0;}
// A phone number the page marks as wrong: filled again in its next way of writing, and that way kept
// for the site. True when it was changed.
async function refillPhone(id, run, problems) {
  const field = (run.fields || []).find(item => problems.some(problem => problem.id === item.localId && item.frameId === (problem.frameId ?? item.frameId) || problem.id === item.id) && isPhoneField(item));
  const job = field && await request(jobPath(id)).catch(() => null);
  const ways = phoneFormats(job?.profile?.phone);
  if (!field || ways.length < 2) return false;
  const host = hostOf(field.pageUrl), stored = (await chrome.storage.local.get('phoneFormats')).phoneFormats || {};
  const next = (stored[host] || 0) + 1;
  if (next >= ways.length) return false;
  await chrome.storage.local.set({phoneFormats: {...stored, [host]: next}});
  const result = await page(run.jobTabId, 'fill', [[{...field, id: field.localId, answer: ways[next]}]], field.frameId).catch(() => null);
  chrome.runtime.sendMessage({event: 'fill-progress', id, message: `${field.label}: the site refused the number as written; filled it in again written another way.`}).catch(() => {});
  return !!result?.[0]?.filled;
}
async function knownAnswers(job,fields) {
  const books=await siteBooksOf(job.profileId).catch(()=>({})),basis=profileBasis(job.profile),site=new Map();
  let restored=fields;
  for(const name of new Set(fields.map(field=>field.site).filter(Boolean))) {
    const result=recallSiteAnswers(restored.filter(field=>field.site===name),books[name],basis,{ownList:Array.isArray(job.companies)});
    const byId=new Map(result.fields.map(field=>[field.id,field]));
    restored=restored.map(field=>byId.get(field.id) || field);
    for(const item of result.answers)site.set(item.id,item.answer);
  }
  const profile=profileAnswers(restored,job.profile,{phoneFormat:await phoneFormatFor(fields[0]?.pageUrl)});
  const employers=resumeEmployerAnswers(job,restored);
  // employerIds: only a company the list supplies replaces what the form holds; one you typed
  // where it has none stays.
  return {fields:restored,site,profile:new Map([...profile.answers,...employers].map(item=>[item.id,item.answer])),fixed:new Set([...profile.fixed,...employers.map(item=>item.id)]),
    employerIds:new Set(employers.filter(item=>item.answer!=null).map(item=>item.id))};
}
// Reads what the form shows now, including the user's own corrections, and saves it.
async function harvestAnswers(id,run) {
  const fields=run.fields || [];
  if(!fields.length || !run.jobTabId)return null;
  const values=[];
  for(const frameId of new Set(fields.map(field=>field.frameId))) {
    const result=await page(run.jobTabId,'values',[],frameId).catch(()=>null);
    if(!result || result.scanId!==fields.find(field=>field.frameId===frameId)?.scanId)continue;
    // A site default you left as it was is not your correction, so it is not learned here.
    for(const item of result.values)if(!item.preset)values.push({id:`${frameId}:${item.id}`,value:item.value});
  }
  if(!values.length)return null;
  return rememberSite(await request(jobPath(id)),fields,values);
}
// The page reports its final values when the user clicks Submit.
async function rememberSubmitted(message,sender) {
  const tabId=sender.tab?.id,frameId=sender.frameId || 0;
  const [id,run]=Object.entries(await runs()).find(([,item])=>item.jobTabId===tabId) || [];
  const fields=run?.fields || [];
  if(!id || !Array.isArray(message.values) || fields.find(field=>field.frameId===frameId)?.scanId!==message.scanId)return;
  if(!run.autopilot?.active || run.autopilot.waiting)await saveRun(id,{linkAskedAt:Date.now()});
  const values=message.values.map(item=>({id:`${frameId}:${item.id}`,value:item.value}));
  // Kept with the job as they stood when you clicked, so its Done card shows what was sent, your
  // own changes and a page you finished yourself (after a CAPTCHA) included. Sent before anything
  // else: the job can be Done seconds later, and takes no record after that.
  const kept=recordable(fields),own=kept.filter(field=>field.frameId===frameId);
  if(own.length && (own.length===kept.length || run.recordedPage?.scanId!==kept[0].scanId))
    await savePageRecord(id,run,own,new Map(values.map(item=>[item.id,item.value])),{url:sender.tab?.url || '',title:sender.tab?.title || ''}).catch(()=>{});
  const job=await request(jobPath(id));
  await rememberSite(job,fields,values);
  await learnFromFixes(id,job,run,fields,values);
}
// ---------- Submission tracking ----------
// A final Submit was clicked on the job page, by you or by Auto-click Submit. For half a minute
// the tab is checked for a confirmation ("Thank you for applying", "Application submitted") that
// was not on the page before the click, through any page it moves to. Seen: the job is marked
// submitted, so it moves to Done in Resume Manager, and its tabs close a little later, as
// Complete does. Not seen, the job stays open for you to finish and its windows stay up.
// The form going away is only taken as a submission when the page it was on is gone too and
// stays gone over several checks (SUBMIT_GONE_CHECKS), so a step that loaded slowly, or one
// holding a single question, never closes an application that is not finished.
const SUBMIT_CHECK_MS = 2000, SUBMIT_CLOSE_MS = 4000, SUBMIT_VERIFY_MS = 30000, SUBMIT_GONE_CHECKS = 3;
async function submitClicked(message,sender) {
  const tabId=sender.tab?.id;
  const [id,run]=Object.entries(await runs()).find(([,item])=>item.jobTabId===tabId) || [];
  if(!id)return;
  await submitAttempt(id,run,message.clicked || 'Submit',Array.isArray(message.before) ? message.before.map(String) : [],{auto:false,url:message.url || ''});
}
// You (or Auto-click Submit) clicked the application's final button. The job is NOT moved to
// Done yet: the tab is watched until the submission is confirmed (a new confirmation message, or
// the form closing). If it never confirms, the job is left needing a manual step, not Done.
// `url` is the page the button was on, the form's own frame included.
async function submitAttempt(id,run,clicked,before,{auto=false,url=''}={}) {
  const job=await request(jobPath(id)).catch(()=>null);
  if(!job || ['completed','unlinked'].includes(job.status))return false;
  const earlier=run.submitWatch && Date.now()-run.submitWatch.at<SUBMIT_VERIFY_MS ? run.submitWatch.before || [] : [];
  const merged=[...new Set([...earlier,...before])];
  await saveRun(id,{submitWatch:{at:Date.now(),before:merged,clicked,auto,url}});
  chrome.runtime.sendMessage({event:'fill-progress',id,message:`Submitting ("${clicked}"). Confirming the application went through.`}).catch(()=>{});
  watchSubmission(id).catch(()=>{});
  return true;
}
// What the job tab shows after a submit attempt, across every frame: a new confirmation message,
// the total application fields still present, whether a step button or a loading page says the
// application is still open, and the pages its frames are on. null when the tab is gone.
const noState={emptied:false,backOnPosting:false,confirmed:false,confirmation:'',fields:0,loading:false,pending:false,urls:[],formGone:false};
async function submitStateOf(tabId,before) {
  let tab;try {tab=await chrome.tabs.get(tabId);} catch (_) {return null;}
  // A tab still loading has no form yet; that is not the application form going away.
  if(tab.status==='loading')return {...noState,loading:true};
  try {
    await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['page-tools.js']});
    const results=await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:(seen)=>{try {return globalThis.ResumeApplyPage.submitState(seen);} catch (_) {return null;}},args:[before || []]});
    const states=results.map(item=>item.result).filter(Boolean);
    if(!states.length)return {...noState};
    const hit=states.find(state=>state.confirmed);
    const fields=states.reduce((total,state)=>total+(state.fields || 0),0);
    const loading=states.some(state=>state.loading),pending=states.some(state=>state.pending);
    return {confirmed:!!hit,confirmation:hit?.confirmation || '',fields,loading,pending,backOnPosting:states.some(state=>state.backOnPosting),emptied:states.some(state=>state.emptied),urls:states.map(state=>state.url).filter(Boolean),formGone:!loading && !pending && fields<2};
  } catch (_) {
    const state=await page(tabId,'submitState',[before || []]).catch(()=>null);
    return state?{...noState,...state,urls:[state.url].filter(Boolean)}:{...noState};
  }
}
// The submission is checked by the step runner (confirmSubmit), a few seconds apart, never by a
// loop of its own.
async function watchSubmission(id) {flowKick(id);}
// One look at whether the site took the application. done: the watch is over (confirmed, timed
// out, or the page is gone); otherwise it is looked at again a few seconds later.
async function submitCheck(id) {
  const run=(await runs())[id],watch=run?.submitWatch;
  if(!watch)return {done:true};
  if(Date.now()-watch.at>(watch.waitMs || SUBMIT_VERIFY_MS)) {
    // The submission was never confirmed (the form is still up, or the site stayed silent):
    // the job is left needing a manual step, not moved to Done, and its windows stay open.
        await saveRun(id,{submitWatch:null,autoSummary:{text:`Needs you: "${watch.clicked}" was clicked, but the application was not confirmed submitted. Check the page, fix any errors and submit, then click Confirm application ended.`,needsYou:true}});
    // The phone number refused for its format (Submit clicked by you or Auto-fill): written another
    // way, and you are told to submit again.
    const refused=[];
    for(const frameId of new Set([0,formFrame(run)]))refused.push(...((await page(run.jobTabId,'fieldProblems',[],frameId).catch(()=>null)) || []).map(item=>({...item,frameId})));
    if(refused.some(item=>!item.empty) && await refillPhone(id,run,refused.filter(item=>!item.empty))) {
      await saveRun(id,{autoSummary:{text:'Needs you: the site refused the phone number as written. It is filled in again another way: click Submit again.',needsYou:true}});
    }
    // The page as it stood, so what the site answered to the click can be read afterwards.
    reportIssue(id,{kind:'page',stage:'submit',category:'submit-unconfirmed',text:`"${watch.clicked}" was clicked, but the site showed no confirmation.`},run.jobTabId,{frameId:0,whole:true});
    return {done:true,message:`"${watch.clicked}" was clicked, but the submission could not be confirmed. The job is left for you to finish on the page.`};
  }
  const state=await submitStateOf(run.jobTabId,watch.before);
  if(state===null){await saveRun(id,{submitWatch:null});return {done:true};}
  // A new confirmation message is a sure success. Without one, the form must have gone and the
  // page it was on must have been left, over several checks in a row: a next step that was still
  // loading, or one asking a single question, keeps the application open instead.
  if(state.confirmed){await onSubmitSucceeded(id,watch,state);return {done:true,message:'The site confirmed the application.'};}
  // A page the site shows only for an application it took (Workday's .../jobTasks/completed/
  // application, its Candidate Home, with no confirmation words on it).
  const landed=await page(run.jobTabId,'submittedPage').catch(()=>null);
  if(landed?.sure){await onSubmitSucceeded(id,watch,{...state,confirmation:landed.said || 'the page the site shows for a sent application'});return {done:true,message:'The site confirmed the application.'};}
  // The site emptied the form it was sent (Dover), over two looks in a row: taken.
  if(state.emptied) {
    if((watch.emptied || 0)>=1){await onSubmitSucceeded(id,watch,{...state,confirmation:'the form was sent and emptied'});return {done:true,message:'The site took the application and emptied its form.'};}
    await saveRun(id,{submitWatch:{...watch,emptied:(watch.emptied || 0)+1,checks:(watch.checks || 0)+1}});
    return {done:false};
  }
  // The site asks for a code it emailed before it takes the application (Greenhouse's "security
  // code"): once per submit, read it from Gmail, type it and submit again.
  // Looked for whether or not the form is still up: ADP swaps the whole form for its code page.
  let asksCode=false;
  if(!watch.code) {
    const blocked=await pageBlocker(run);
    asksCode=/^(?:code-channel|verification-code|email-link)$/.test(blocked?.kind || '');
    // The application counts only once the link it emailed is opened: once, then looked at again.
    if(blocked?.kind==='email-link' && !watch.link) {
      await saveRun(id,{submitWatch:{...watch,link:'asked',gone:0,checks:(watch.checks || 0)+1}});
      const used=await useLoginLink(id,run,blocked.link!=='verify');
      const after=(await runs())[id]?.submitWatch;
      if(after)await saveRun(id,{submitWatch:{...after,link:used.done?'opened':'failed',at:Date.now()}});
      return {done:false};
    }
    // ADP asks where to send the code after Submit: email, once, then the code is looked for.
    if(blocked?.kind==='code-channel' && !watch.channel) {
      const chosen=(await inFrames(run.jobTabId,'chooseCodeEmail')).find(item=>item.result.picked);
      if(chosen)chrome.runtime.sendMessage({event:'fill-progress',id,message:`Chose "${chosen.result.name}" for the code${chosen.result.button?` and clicked "${chosen.result.button}"`:''}.`}).catch(()=>{});
      await saveRun(id,{submitWatch:{...watch,channel:chosen?'email':'failed',gone:0,checks:(watch.checks || 0)+1}});
      return {done:false};
    }
    if(blocked?.kind==='verification-code') {
      await codeAfterSubmit(id,run,watch);
      const after=(await runs())[id]?.submitWatch;
      if(after)await saveRun(id,{submitWatch:{...after,gone:0,checks:(after.checks || 0)+1}});
      return {done:false};
    }
  }
  // Auto-fill's Submit did not go through and the form is still up with boxes it marks as wrong
  // or missing: back to fixing them on this page, then Submit again (twice at most per job).
  if(watch.auto && !state.formGone && !asksCode && (watch.checks || 0)>=2 && (run.submitFixes || 0)<FIX_ROUNDS) {
    const problems=[];
    for(const frameId of new Set([0,formFrame(run)]))problems.push(...((await page(run.jobTabId,'fieldProblems',[],frameId).catch(()=>null)) || []));
    if(problems.length) {
      const named=problems.slice(0,4).map(item=>`${item.label} (${item.error})`).join('; ');
      const flow={...newFlow({fullAuto:!!run.flow?.fullAuto}),fixFirst:1};
      await saveRun(id,{submitWatch:null,submitFixes:(run.submitFixes || 0)+1,autoSummary:null,
        autopilot:{active:true,round:0,filled:0,failed:[],attempted:[],note:'',page:run.autopilot?.page || 1,pageFailures:0,previousPage:null,waiting:null},flow});
      chrome.runtime.sendMessage({event:'fill-progress',id,message:`"${watch.clicked}" did not go through. Fixing: ${named}. Then submitting again.`}).catch(()=>{});
      flowKick(id);
      return {done:true,message:`"${watch.clicked}" did not go through: fixing ${named}, then submitting again.`};
    }
  }
  // Taleo's Submit leads to one more page of the application (Voluntary Information), with a
  // Submit of its own: it is filled like any other page. Once per job.
  // Any site: Submit led to a new page of the application (another address, questions on it,
  // no confirmation) after two looks: it is filled the same way, up to its own Submit.
  const newPage=!state.confirmed && !asksCode && !state.loading && state.fields>=2 && !state.formGone && (watch.checks || 0)>=2
    && !!watch.url && state.urls.length>0 && !state.urls.includes(watch.url);
  const more=state.fields>0 && !asksCode && (run.afterSubmitPage || 0)<3 && (state.urls.find(url=>/\.tbe\.taleo\.net\/.*\/voluntaryInfo\b/i.test(url)) || newPage);
  if(more && (newPage || !/\/voluntaryInfo\b/i.test(watch.url || ''))) {
    await saveRun(id,{submitWatch:null,afterSubmitPage:(run.afterSubmitPage || 0)+1,autoSummary:null,
      autopilot:{active:true,round:0,filled:run.autopilot?.filled || 0,failed:[],attempted:[],note:'',page:(run.autopilot?.page || 1)+1,pageFailures:0,previousPage:null,waiting:null},flow:newFlow({fullAuto:!!run.flow?.fullAuto})});
    chrome.runtime.sendMessage({event:'fill-progress',id,message:`"${watch.clicked}" opened one more page of the application. Filling it in.`}).catch(()=>{});
    flowKick(id);
    return {done:true,message:`"${watch.clicked}" opened one more page of the application: filling it in.`};
  }
  // The form closing by itself right after Submit, back on the posting (Zoho), is leaving it too.
  // Later than that it may be you closing a form that was refused: not counted.
  const closed=state.backOnPosting && (watch.gone>0 || Date.now()-watch.at<20000);
  const left=!watch.url || !state.urls.includes(watch.url) || closed;
  // A page still asking for a code is not the end of the application.
  const gone=state.formGone && left && !asksCode?(watch.gone || 0)+1:0;
  if(gone>=SUBMIT_GONE_CHECKS){await onSubmitSucceeded(id,watch,state);return {done:true,message:'The application form is gone: submitted.'};}
  await saveRun(id,{submitWatch:{...watch,gone,checks:(watch.checks || 0)+1}});
  return {done:false};
}
// The code asked for after Submit. Typed from Gmail when the profile allows it, and Submit
// clicked again unless the page went on by itself; otherwise the job waits for you to type it,
// and the watch goes on long enough that a code you enter and submit is still confirmed.
const SUBMIT_CODE_WAIT_MS = 10 * 60000;
async function codeAfterSubmit(id,run,watch) {
  const say=message=>chrome.runtime.sendMessage({event:'fill-progress',id,message}).catch(()=>{});
  await saveRun(id,{submitWatch:{...watch,code:'asked'}});
  const typed=await fillEmailedCode(id,run,{since:watch.at-60000,afterSubmit:true});
  if(!typed.filled) {
    await saveRun(id,{submitWatch:{...watch,code:'yours',at:Date.now(),waitMs:SUBMIT_CODE_WAIT_MS},
      autoSummary:{text:'Needs you: the site emailed a security code. Enter it on the page and submit; the job moves to Done once the site confirms it.',needsYou:true}});
    return;
  }
  await new Promise(resolve=>setTimeout(resolve,2500));
  await waitComplete(run.jobTabId).catch(()=>{});
  const state=await submitStateOf(run.jobTabId,watch.before);
  const again=state && !state.confirmed && !state.formGone ? await page(run.jobTabId,'clickSubmit',[],typed.frameId || 0).catch(()=>null) : null;
  await saveRun(id,{submitWatch:{...watch,code:'entered',at:Date.now(),before:[...new Set([...(watch.before || []),...(again?.before || []).map(String)])]}});
  if(again)say(`Entered the emailed code and clicked "${again.clicked}" again. Confirming the application went through.`);
}
// The submission is confirmed: move the job to Done and close its windows.
// What this page of the application holds now, question by question, kept with the job in the
// app (the Done card shows it). Passwords never; files by name only. Read from the page itself,
// so what you changed by hand is what is kept.
const recordable=fields=>(fields || []).filter(field=>field.type!=='password' && !/password/i.test(field.label || ''));
async function savePageRecord(id,run,fields,values,{url='',title=''}={}) {
  const shown=value=>Array.isArray(value)?value.filter(item=>item!=null && item!=='').map(String):value==null?'':typeof value==='object'?String(value.name || value.label || ''):String(value);
  const rows=fields.map(field=>({label:field.label,value:field.type==='file'?(field.answered?'(file attached)':''):shown(values.get(field.id))}))
    .filter(row=>row.label && (Array.isArray(row.value)?row.value.length:String(row.value).trim()));
  const n=run.autopilot?.page || run.recordedPage?.n || 1;
  await request(jobPath(id)+'/record',{page:{n,url,title,fields:rows}});
  await saveRun(id,{recordedPage:{n,scanId:fields[0]?.scanId}});
}
async function recordPage(id,run) {
  try {
    const fields=recordable(run.fields);
    if(!fields.length)return;
    const values=new Map();
    for(const frameId of [...new Set(fields.map(field=>field.frameId))]) {
      const read=await page(run.jobTabId,'values',[],frameId).catch(()=>null);
      for(const item of read?.values || [])values.set(`${frameId}:${item.id}`,item.value);
    }
    const tab=await chrome.tabs.get(run.jobTabId).catch(()=>null);
    await savePageRecord(id,run,fields,values,{url:tab?.url || '',title:tab?.title || ''});
  }catch(_){ /* the record must never stop the application */ }
}
// A picture of the job tab as the site shows its confirmation, kept with the job in the app.
// Taken through the debugger session the job already has (it works with the window behind
// others or minimized), else from the window if it is the one on screen.
async function captureConfirmation(id,run) {
  try {
    const tabId=run?.jobTabId;
    if(!Number.isInteger(tabId))return;
    await new Promise(resolve=>setTimeout(resolve,1200));
    let picture='';
    if(await emulateFocus(tabId)) {
      for(const quality of [60,35]) {
        const shot=await chrome.debugger.sendCommand({tabId},'Page.captureScreenshot',{format:'jpeg',quality}).catch(()=>null);
        if(shot?.data){picture=`data:image/jpeg;base64,${shot.data}`;if(picture.length<900000)break;}
      }
    }
    if(!picture || picture.length>=900000) {
      const tab=await chrome.tabs.get(tabId);
      if(tab.active)picture=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'jpeg',quality:40}).catch(()=>'');
    }
    if(picture && picture.length<1000000)await request(jobPath(id)+'/record',{screenshot:picture});
  }catch(_){ /* no picture: the job still moves to Done */ }
}
async function onSubmitSucceeded(id,watch,state) {
  const run=(await runs())[id];
  // What an earlier stop asked of you (a resume to attach) is over: the application is in.
  await saveRun(id,{submitWatch:null,autoSummary:{text:state.confirmation?'Submitted: the site confirmed the application.':'Submitted: the application form closed.',needsYou:false}});
  const job=await request(jobPath(id)).catch(()=>null);
  if(job && !['completed','unlinked'].includes(job.status)) {
    if(run?.chatTabId)await chat(run.chatTabId,'stopResponseWatch').catch(()=>{});
    if(run?.responseMonitor)await saveRun(id,{responseMonitor:{...run.responseMonitor,status:'cancelled'}});
    const reason=state.confirmation?`the site confirmed it ("${state.confirmation}")`:`"${watch.clicked}" was submitted and the form closed`;
    // The picture first: the app takes nothing more for a job once it is Done.
    await captureConfirmation(id,run);
    await request(jobPath(id) + '/complete',{confirmed:true,outcome:'submitted',reason}).catch(()=>{});
  }
  const how=state.confirmation?`The site confirmed your application ("${state.confirmation}").`:`Your application was submitted ("${watch.clicked}").`;
  chrome.runtime.sendMessage({event:'fill-progress',id,message:`${how} Moved to Done; these windows close in a few seconds.`}).catch(()=>{});
  closeRunWindows(run,SUBMIT_CLOSE_MS,id);
}
// Closes a finished job's application tab, its ChatGPT tab and its Resume Apply window. Only
// these, so other tabs sharing the window stay; an empty window closes by itself. Delayed,
// since the request may come from that window, or so a confirmation page can be seen.
function closeRunWindows(run,delay,id) {
  if(!run)return;
  const tabs=[run.jobTabId,run.chatTabId].filter(Number.isInteger);
  setTimeout(async ()=>{
    // The conversation goes first: once its tab is closed there is nothing left to delete it from.
    await deleteJobChat(id,run).catch(()=>{});
    if(run.panelWindowId)chrome.windows.remove(run.panelWindowId).catch(()=>{});
    if(tabs.length)closeJobTabs(tabs);
  },delay);
}
// Ends the job as Failed in the app with the reason given, stops everything it was doing and
// closes its windows: how a job that cannot go on finishes, whatever stopped it.
async function endAsFailed(id,message) {
  // A page that did not answer because you stopped the job says nothing about the application.
  if(halts.has(id))throw stoppedError();
  const run=(await runs())[id];
  if(run?.chatTabId)await chat(run.chatTabId,'stopResponseWatch').catch(()=>{});
  await saveRun(id,{fullAuto:null,autopilot:null,fullAutoBlocker:null,submitWatch:null,
    pendingResumeResponse:null,pendingResumeUrl:null,pendingResumeMatched:false,
    ...(run?.responseMonitor?{responseMonitor:{...run.responseMonitor,status:'cancelled'}}:{})});
  // Only close its windows once the app has actually taken it as Failed: a card still showing
  // as open must keep the windows it refers to.
  try {await request(jobPath(id)+'/complete',{confirmed:true,outcome:'failed',reason:message});}
  catch(error) {
    chrome.runtime.sendMessage({event:'fill-progress',id,message:`${message} It could not be marked Failed in Resume Manager (${error.message}); move it there yourself.`}).catch(()=>{});
    return {message,declined:true};
  }
  chrome.runtime.sendMessage({event:'fill-progress',id,message:`${message} Moved to Failed; these windows close in a few seconds.`}).catch(()=>{});
  closeRunWindows(run,SUBMIT_CLOSE_MS,id);
  return {message,declined:true};
}
// ChatGPT refused to write a resume because the posting demands something this profile cannot
// meet (a clearance, onsite or hybrid attendance, relocation, work authorisation). There is
// nothing to apply with and nothing for you to fix, so the job is ended as Failed with that
// reason and its windows close, exactly as "Move to Failed" does by hand. Full auto and any
// monitors stop with it, which frees a place in automatic mode.
async function declineResume(id,reason) {
  return endAsFailed(id,`No resume for this job: ${reason}`);
}

// The resume cannot be exported because the save folder already has a folder for this company:
// another application to the same company. Nothing in this job can resolve that, so it ends as
// Failed with the reason instead of waiting for someone, and its slot in automatic mode is
// freed. Any other export failure is left as it was: those are worth retrying.
async function failDuplicateCompany(id,error) {
  if(error?.code!=='DUPLICATE_FOLDER')return null;
  return endAsFailed(id,`Duplicate company folder: ${error.message}`);
}
// Stops whatever this job is doing right now - Full auto, an auto-fill pass, the wait for a
// ChatGPT reply, the watch on a Submit it clicked - and leaves it where it stands. Its windows
// stay open and every step stays available, so you can carry on by hand or start it again.
// It is immediate: the step in hand is cut off where it is (see halt.mjs), in the job page and in
// ChatGPT too, not left to finish first.
const stoppedAt = new Map();
async function stopRun(id) {
  const working=locks.has(id);
  stoppedAt.set(id,Date.now());
  halts.start(id);
  flowDrop(id);
  try {return await stopNow(id,working);}
  finally {halts.finish(id);}
}
async function stopNow(id,working) {
  const run=(await runs())[id] || {},monitor=run.responseMonitor,waiting=monitor?.status==='waiting';
  halts.cover(id,run.jobTabId,run.chatTabId);
  const pages=haltPages(run,waiting || sendingTabs.has(run.chatTabId));
  const stopped=[run.fullAuto?.active&&'Full auto',run.autopilot?.active&&'auto-fill',
    waiting&&'the wait for ChatGPT',run.submitWatch&&'the Submit watch'].filter(Boolean);
  if(!stopped.length && working)stopped.push('the step that was running');
  if(!stopped.length){await pages;return {message:'Nothing is running for this job.'};}
  // ChatGPT's reply was cut short, so it is not one to read later: starting again asks afresh.
  const unasked=new Set(waiting && monitor.kind!=='resume' ? run.answerFieldIds || [] : []);
  await saveRun(id,{fullAuto:null,autopilot:null,pickFields:null,fullAutoBlocker:null,submitWatch:null,
    ...(monitor?{responseMonitor:{...monitor,status:'cancelled'}}:{}),
    ...(waiting?(monitor.kind==='resume'?{resumeReceipt:null}:{answerReceipt:null,answerFieldIds:null,askedIds:(run.askedIds || []).filter(fieldId=>!unasked.has(fieldId))}):{}),
    autoSummary:{text:`Stopped by you: ${stopped.join(', ')}. Carry on with the steps yourself, or start it again.`,needsYou:true}},{stopping:true});
  await pages;
  chrome.runtime.sendMessage({event:'fill-progress',id,message:`Stopped ${stopped.join(', ')}.`}).catch(()=>{});
  return {message:`Stopped ${stopped.join(', ')}. The windows stay open: carry on by hand, or start it again.`};
}
// Cuts off what the extension's own scripts are doing inside the job's pages: the fill goes to no
// further question, a click about to be made is not made, and ChatGPT stops writing its reply.
// Not through page() or chat(), which refuse a stopped job. A page that does not answer is not
// waited for.
async function haltPages(run,stopReply) {
  const inTab=(tabId,options)=>Number.isInteger(tabId)?chrome.scripting.executeScript({target:{tabId,...(options.frames?{allFrames:true}:{})},world:options.world || 'ISOLATED',func:options.func,args:options.args || []}).catch(()=>{}):null;
  const work=Promise.all([
    inTab(run.jobTabId,{frames:true,func:()=>{globalThis.ResumeApplyPage?.halt?.();}}),
    inTab(run.chatTabId,{world:'MAIN',func:()=>{globalThis.ResumeApplyChat?.halt?.();}}),
    (async()=>{
      if(!Number.isInteger(run.chatTabId))return;
      await chrome.scripting.executeScript({target:{tabId:run.chatTabId},files:['chatgpt-tools.js']}).catch(()=>{});
      await inTab(run.chatTabId,{func:stop=>{globalThis.ResumeApplyChat?.halt?.(stop);},args:[!!stopReply]});
    })(),
  ]);
  await Promise.race([work,new Promise(resolve=>setTimeout(resolve,1500))]);
}
// A filled job whose tab shows the site's own confirmation page: you submitted it and the click was
// not seen (a button inside a web component, Enter). It is moved to Done. Only a page the site
// shows for an application it took counts, on the site the form was filled on.
const confirming=new Set();
async function confirmIfSubmitted(id) {
  const run=(await runs())[id];
  if(confirming.has(id) || !run?.autoSummary || run.submitWatch || run.autopilot || run.fullAuto?.active || !Number.isInteger(run.jobTabId) || !(run.fields || []).length)return;
  confirming.add(id);
  try {
    const tab=await chrome.tabs.get(run.jobTabId).catch(()=>null);
    const formHosts=new Set(run.fields.map(field=>{try {return new URL(field.pageUrl).host;}catch(_){return '';}}));
    if(!tab?.url || tab.status!=='complete' || !formHosts.has(new URL(tab.url).host))return;
    const seen=await page(run.jobTabId,'submittedPage').catch(()=>null);
    if(!seen?.sure)return;
    const job=await request(jobPath(id)).catch(()=>null);
    if(!job || ['completed','unlinked'].includes(job.status) || !job.record?.pages && !job.files)return;
    await onSubmitSucceeded(id,{clicked:'Submit'},{confirmation:seen.said || 'the confirmation page'});
  } finally {confirming.delete(id);}
}
chrome.tabs.onUpdated.addListener(async (tabId,info)=>{
  if(!info.url && info.status!=='complete')return;
  const entry=Object.entries(await runs()).find(([,run])=>run?.jobTabId===tabId && run.autoSummary && !run.submitWatch);
  if(entry)setTimeout(()=>confirmIfSubmitted(entry[0]).catch(()=>{}),2500);
});
async function confirmSubmittedJobs() {for(const id of Object.keys(await runs()))await confirmIfSubmitted(id).catch(()=>{});}
async function resumeSubmitWatches() {
  for(const [id,run] of Object.entries(await runs()))if(run.submitWatch)watchSubmission(id).catch(()=>{});
}
async function siteMemory(job,run) {
  const books=await siteBooksOf(job.profileId).catch(()=>({})),basis=profileBasis(job.profile);
  return [...new Set((run.fields || []).map(field=>field.site).filter(Boolean))].map(site=>({site,count:siteAnswerCount(books[site],basis)}));
}
// ---------- Focus emulation ----------
// Chrome fires no focus events in a window that is not the focused one, and many job-site
// dropdowns and ChatGPT's editor only react to real focus. Instead of bringing each job's
// window to the front, the extension attaches Chrome's debugger to the job's tabs and turns
// on focus emulation: each page then behaves as the focused page while it stays behind your
// other windows. Chrome shows a "started debugging this browser" bar while it is attached
// (hidden when Chrome runs with --silent-debugger-extension-api). Closing a tab detaches it.
// If you click Cancel on that bar, it stays off until Chrome restarts.
const emulated = new Map();
const BOT_CHECK_FRAME = /^https?:\/\/([^/]+\.)?(challenges\.cloudflare\.com|cloudflare\.com\/cdn-cgi|hcaptcha\.com|recaptcha\.net|google\.com\/recaptcha|arkoselabs\.com|funcaptcha\.com)/i;
async function focusEmulationOff() {return (await chrome.storage.session.get('focusEmulationOff')).focusEmulationOff === true;}
async function emulateFocus(tabId) {
  if (!chrome.debugger || !Number.isInteger(tabId)) return false;
  if (emulated.has(tabId)) return emulated.get(tabId);
  const ready = (async () => {
    if (await focusEmulationOff()) return false;
    const target = {tabId};
    try {await chrome.debugger.attach(target,'1.3');}
    catch (error) {
      // Already attached by this extension (the worker restarted): keep using it.
      if (!/already attached/i.test(error.message || '')) return false;
    }
    try {
      await chrome.debugger.sendCommand(target,'Emulation.setFocusEmulationEnabled',{enabled:true});
      // A minimized or covered window is a hidden page, which Chrome slows down and may freeze.
      // The application keeps running in it while this session says the page is active.
      await chrome.debugger.sendCommand(target,'Page.setWebLifecycleState',{state:'active'}).catch(() => {});
      // Frames from other sites (iCIMS, Workday embeds) are separate targets: emulate focus there too.
      // Only frames, never workers, and never a bot check's own frame (see the listener below).
      await chrome.debugger.sendCommand(target,'Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true,filter:[{type:'iframe'}]}).catch(() => {});
      return true;
    } catch (_) {
      await chrome.debugger.detach(target).catch(() => {});
      return false;
    }
  })();
  emulated.set(tabId, ready);
  const ok = await ready;
  if (!ok) emulated.delete(tabId);
  return ok;
}
chrome.debugger?.onEvent.addListener((source, method, params) => {
  if (method !== 'Target.attachedToTarget' || !params?.sessionId) return;
  // Bot checks (Cloudflare, reCAPTCHA, hCaptcha) need no focus help: leave their frames alone.
  if (params.targetInfo?.type !== 'iframe' || BOT_CHECK_FRAME.test(params.targetInfo?.url || '')) {
    chrome.debugger.sendCommand(source,'Target.detachFromTarget',{sessionId:params.sessionId}).catch(() => {});
    return;
  }
  chrome.debugger.sendCommand({...source,sessionId:params.sessionId},'Emulation.setFocusEmulationEnabled',{enabled:true}).catch(() => {});
});
chrome.debugger?.onDetach.addListener((source, reason) => {
  if (!Number.isInteger(source.tabId)) return;
  emulated.delete(source.tabId);
  if (reason === 'canceled_by_user') chrome.storage.session.set({focusEmulationOff:true}).catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => emulated.delete(tabId));
// A job's tabs are never thrown out of memory by Chrome (Memory Saver): a job page or ChatGPT tab
// that sits unseen behind the other while ChatGPT writes would come back blank, under another
// tab id, and the job would stop at "Page load timed out" with its resume already exported.
const keepLoaded = tabId => Number.isInteger(tabId) ? chrome.tabs.update(tabId,{autoDiscardable:false}).catch(() => {}) : Promise.resolve();
// A tab Chrome replaced anyway (discarded, or swapped for a prerendered page) keeps its place in
// its job under the new id.
chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
  emulated.delete(removedTabId);
  for (const [id, run] of Object.entries(await runs())) {
    if (run.jobTabId === removedTabId) {await saveRun(id,{jobTabId:addedTabId});keepLoaded(addedTabId);}
    if (run.chatTabId === removedTabId) {await saveRun(id,{chatTabId:addedTabId});keepLoaded(addedTabId);}
  }
});
// A page that failed to load (Chrome's own error page: a dropped connection, a site busy for a
// moment) holds nothing to lose: it is loaded again, at most once a minute per tab, and the step
// tried once more.
const reloadedAt = new Map();
async function page(tabId, method, args = [], frameId = 0) {
  return halts.guard(tabId, () => pageRetried(tabId, method, args, frameId));
}
async function pageRetried(tabId, method, args, frameId) {
  const going = halts.since(tabId);
  try {return await pageOnce(tabId, method, args, frameId);}
  catch (error) {
    if (frameId !== 0 || !/showing error page/i.test(error.message || '')) throw error;
    if (Date.now() - (reloadedAt.get(tabId) || 0) < 60000) throw new Error('The job page did not load: the browser shows its own error page. Open the job again from its posting, then click Auto-fill.');
    going();
    reloadedAt.set(tabId, Date.now());
    await chrome.tabs.reload(tabId).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 1500));
    await waitComplete(tabId).catch(() => {});
    going();
    // A page a form was sent to (a sign-up) cannot be loaded again: said in plain words.
    try {return await pageOnce(tabId, method, args, frameId);}
    catch (again) {throw /showing error page/i.test(again.message || '') ? new Error('The job page did not load: the browser shows its own error page. Open the job again from its posting, then click Auto-fill.') : again;}
  }
}
async function pageOnce(tabId, method, args = [], frameId = 0) {
  await emulateFocus(tabId);
  // Lets a fill read React's own value for a field (see page-main.js).
  if(method==='fill')await chrome.scripting.executeScript({target:{tabId,frameIds:[frameId]},world:'MAIN',files:['page-main.js']}).catch(()=>{});
  await chrome.scripting.executeScript({target:{tabId,frameIds:[frameId]},files:['page-tools.js']});
  const result = await chrome.scripting.executeScript({target:{tabId,frameIds:[frameId]},func:async (name,values) => {try{return {value:await globalThis.ResumeApplyPage[name](...values)};}catch(e){return {error:e.message};}},args:[method,args]});
  const output = result[0] && result[0].result;
  if (!output || output.error) throw new Error(output && output.error || 'The page could not run this step. Reload it and retry.');
  return output.value;
}
// Each job's prompt goes to its own ChatGPT tab at once: sends do not take turns. A send used to
// hold every other job until its page showed the sent message, and a ChatGPT page behind other
// windows draws nothing, so each one held the rest for 40 seconds or more (12-10: four jobs,
// every send 40-45 seconds, each "not confirmed", although ChatGPT had the prompt). Starts are
// only spaced a little, so several pages are not filled in the same instant.
const SEND_SPACING_MS = 700;
let nextSendAt = 0;
// The ChatGPT tabs a prompt is being put into right now.
const sendingTabs = new Set();
const chat = (tabId, method, ...args) => halts.guard(tabId, async () => {
  if (method !== 'send') return runChat(tabId, method, args, true);
  const going = halts.since(tabId);
  const now = Date.now(), at = Math.max(now, nextSendAt);
  nextSendAt = at + SEND_SPACING_MS;
  if (at > now) await new Promise(resolve => setTimeout(resolve, at - now));
  going();
  sendingTabs.add(tabId);
  // A tab that never answers gives up after 3 minutes; no other job waits on it.
  let timer;
  try {
    return await Promise.race([sendWhenReady(tabId, args), new Promise((_, reject) => {timer = setTimeout(() => reject(new Error('ChatGPT composer not found: the ChatGPT page has not drawn its message box yet (it did not answer for 3 minutes).')), 180000);})]);
  } finally {clearTimeout(timer);sendingTabs.delete(tabId);}
});
// ---------- The prompt left the tab: confirmed by ChatGPT's own request ----------
// Sending a prompt is ChatGPT's POST to backend-api/conversation (or f/conversation). Chrome
// reports it the moment it leaves the tab, whether or not the page has drawn anything, so a send
// is confirmed by it at once. Its preparation requests (".../conversation/prepare", ".../init")
// are other paths and do not count. When it is not seen (ChatGPT changed that address, say), the
// page is asked as before.
const PROMPT_POST = /^\/backend-api\/(?:f\/)?conversation\/?$/;
const promptPosts = new Map();
function chatPromptLeft(details) {
  if (details.method !== 'POST' || details.tabId < 0) return;
  try {if (!PROMPT_POST.test(new URL(details.url).pathname)) return;} catch (_) {return;}
  const watches = promptPosts.get(details.tabId) || [];
  if (!watches.length) return;
  const sent = promptMessages(details.requestBody);
  for (const watch of watches) watch(Date.now(), sent);
}
// The messages a prompt request carries: the id ChatGPT gives the sent message (the page shows it
// as the message's data-message-id) and its text. The reply is tied to the request by that id, since
// ChatGPT shows only the start of a long message, where the request reference at its end is not.
function promptMessages(body) {
  try {
    const bytes = (body?.raw || []).map(part => part.bytes).filter(Boolean);
    if (!bytes.length) return [];
    const total = new Uint8Array(bytes.reduce((sum, part) => sum + part.byteLength, 0));
    let at = 0;for (const part of bytes) {total.set(new Uint8Array(part), at);at += part.byteLength;}
    const json = JSON.parse(new TextDecoder().decode(total));
    return (json.messages || []).filter(message => message?.author?.role === 'user' && typeof message.id === 'string')
      .map(message => ({id:message.id, text:(message.content?.parts || []).filter(part => typeof part === 'string').join('\n')}));
  } catch (_) {return [];}
}
// Starts listening before the send, so the request is caught however fast it goes.
function watchPromptPost(tabId) {
  let seenAt = 0, wake = null, messages = [];
  const watch = (at, sent) => {if (!seenAt) {seenAt = at;messages = sent || [];wake?.();}};
  promptPosts.set(tabId, [...(promptPosts.get(tabId) || []), watch]);
  return {
    seen: () => seenAt,
    // The id of the sent message that carries this request's reference, if the request showed it.
    messageId: marker => (marker && messages.find(message => message.text.includes(marker)) || {}).id || '',
    wait: ms => seenAt ? Promise.resolve(seenAt) : new Promise(resolve => {
      const timer = setTimeout(() => {wake = null;resolve(0);}, ms);
      wake = () => {clearTimeout(timer);wake = null;resolve(seenAt);};
    }),
    stop: () => {const left = (promptPosts.get(tabId) || []).filter(item => item !== watch);if (left.length) promptPosts.set(tabId, left);else promptPosts.delete(tabId);},
  };
}
if (chrome.webRequest) {
  try {chrome.webRequest.onBeforeRequest.addListener(chatPromptLeft, CHAT_STREAM, ['requestBody']);}
  catch (_) {chrome.webRequest.onBeforeRequest.addListener(chatPromptLeft, CHAT_STREAM);}
}
// The prompt is put in and Send pressed; the send counts as done when ChatGPT's request leaves the
// tab. Only when that is not seen within a few seconds does the page check whether it went (and
// press Enter once if the draft is still there), while the request is still listened for.
async function sendAndConfirm(tabId, args, sendPrompt) {
  const [prompt, previousReceipt, options] = args;
  const watch = watchPromptPost(tabId);
  const startedAt = Date.now();
  try {
    const receipt = await sendPrompt([prompt, previousReceipt, {...(options || {}), confirm:false}]);
    if (!receipt?.pendingConfirm) return receipt;
    const {pendingConfirm, clickedSend, phases = {}, ...sent} = receipt;
    const clickedAt = Date.now();
    // The send's parts: the page's own (message box, insert, Send button), then the confirmation.
    const done = (by, value = sent) => ({...value, ...(by === 'request' && !value.userMessageId && watch.messageId(sent.marker) ? {userMessageId:watch.messageId(sent.marker)} : {}), confirmedBy:by, sendMs:Date.now() - startedAt, phases:{...phases, confirm:Date.now() - clickedAt}});
    if (await watch.wait(2500)) return done('request');
    const fromPage = runChatScript(tabId, 'confirmSend', [prompt, receipt, {fallbackAttempted:!clickedSend, waitMs:12500, fallbackMs:500}]).catch(error => ({...sent, sendUnconfirmed:true, confirmError:error.message}));
    const result = await Promise.race([fromPage, watch.wait(13000).then(at => at ? 'request' : null)]);
    if (result === 'request') {
      // The page's own check is still running: it is told the prompt went, so it presses nothing.
      chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:marker => {if (globalThis.ResumeApplyChat) globalThis.ResumeApplyChat.confirmedMarker = marker;},args:[sent.marker]}).catch(() => {});
      return done('request');
    }
    // The page did not see it either: one last look at the requests that left meanwhile.
    const page = result || await fromPage;
    if (watch.seen()) {const {sendUnconfirmed, confirmError, ...ok} = page;return done('request', ok);}
    return done(page.sendUnconfirmed ? null : 'page', page);
  } finally {watch.stop();}
}
// A ChatGPT page that has not drawn its message box yet (busy, or still loading) is given
// another try, then reloaded and tried once more. All in the background.
const NOT_DRAWN = /has not drawn its message box/;
async function sendWhenReady(tabId, args) {
  const going = halts.since(tabId);
  for (let attempt = 0; ; attempt++) {
    going();
    try {return await runChat(tabId, 'send', args, true);}
    catch (error) {if (!NOT_DRAWN.test(error.message || '') || attempt >= 2) throw error;}
    going();
    if (attempt === 1) {
      await chrome.tabs.reload(tabId).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 1500));
      await waitComplete(tabId);
    } else await new Promise(resolve => setTimeout(resolve, 3000));
  }
}
// Used while watching for a reply, so the user can keep working in other tabs.
const quietChat = (tabId, method, ...args) => runChat(tabId, method, args, false);
// ChatGPT's window is never brought to the front: that took the keyboard from whatever you
// were typing in, and your keys went into ChatGPT's message box. Everything runs in its tab
// behind your windows, with Chrome's focus emulation telling the page it has the focus.
async function runChat(tabId, method, args, takeFocus) {
  const going = halts.since(tabId);
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || new URL(tab.url).hostname !== 'chatgpt.com') throw new Error('The assigned ChatGPT tab is no longer on chatgpt.com.');
  const working = takeFocus && (method === 'send' || method === 'collectCodeBlocks');
  const emulating = working ? await emulateFocus(tabId) : false;
  // The tab is made the shown one inside its own window only; no window takes the focus.
  if (working) await chrome.tabs.update(tabId,{active:true});
  if (method === 'send' || method === 'collectCodeBlocks') await waitComplete(tabId);
  going();
  try {return method === 'send' ? await sendAndConfirm(tabId, args, values => runChatScript(tabId, 'send', values)) : await runChatScript(tabId, method, args);}
  catch (error) {
    if (method !== 'send' || !/editor is empty after insertion/.test(error.message || '')) throw error;
    going();
    // The editor ignored the inserted prompt: it is typed into this tab directly instead.
    if (!emulating) throw new Error("ChatGPT ignored the prompt, and it cannot be typed in without taking your keyboard: Chrome's debugging bar for Resume Manager Apply was closed with Cancel. Restart Chrome, then click Full auto again.");
    return typePrompt(tabId, args);
  }
}
// Types the prompt into the ChatGPT tab through the debugger session the extension already
// holds for focus emulation (DevTools' Input.insertText). The text goes to that tab alone, as
// if typed there, without its window or Chrome taking the keyboard from you. It is the whole
// prompt with its request reference, so the send that follows recognises it as this job's
// prompt and only presses Send.
async function typePrompt(tabId, [prompt, previousReceipt, options]) {
  const going = halts.since(tabId);
  await runChatScript(tabId, 'prepareInsert', []);
  going();
  const marker = 'RM-' + crypto.randomUUID();
  const body = prompt + '\n\nRequest reference: ' + marker + '. Do not include this reference in your response.';
  await chrome.debugger.sendCommand({tabId}, 'Input.insertText', {text:body});
  await new Promise(resolve => setTimeout(resolve, 400));
  going();
  return sendAndConfirm(tabId, [prompt, previousReceipt, options], values => runChatScript(tabId, 'send', values));
}
// Puts the Chrome window you were working in back in front, and its Resume Apply window with
// it. Only when Chrome had the focus: when you are in another program, nothing is brought up.
async function giveBackFocus(working, otherId) {
  if (!working?.focused || working.id === otherId || working.state === 'minimized') return;
  await chrome.windows.update(working.id,{focused:true}).catch(() => {});
}
async function runChatScript(tabId, method, args) {
  // Native editor commands must run in the page's editing context.
  // Keep response monitoring isolated so it can still use chrome.runtime.
  const world = method === 'send' || method === 'deleteConversation' ? 'MAIN' : 'ISOLATED';
  await chrome.scripting.executeScript({target:{tabId},world,files:['chatgpt-tools.js']});
  const result = await chrome.scripting.executeScript({target:{tabId},world,func:async (name,values) => {try{return {value:await globalThis.ResumeApplyChat[name](...values)};}catch(e){return {error:e.message};}},args:[method,args]});
  const output = result[0] && result[0].result;
  if (!output || output.error) throw new Error(output && output.error || 'The page could not run this step. Reload it and retry.');
  return output.value;
}
async function readChatJson(run, receipt, parse, expectedPrompt, {quiet=false}={}) {
  const read=quiet?quietChat:chat;
  let originalError;
  // What ChatGPT actually said, kept even when it holds no JSON: a reply that refuses to write
  // the resume is read from it (declinedResume) instead of being reported as unreadable.
  let said='';
  try {
    const result=await read(run.chatTabId,'readForReview',receipt,expectedPrompt);
    said=String(result.response || '');
    const response=parse(result.response);
    // The page does not always show the request's reference (a long message drawn shortened,
    // an id ChatGPT changed after sending): the conversation itself is asked, and the same reply
    // to this job's own request counts as matched.
    if(!result.matched) {
      let asked=null;
      const finished=await conversationReply(run,receipt,read).catch(error=>{asked=error.message;return null;});
      const same=value=>{try{return JSON.stringify(JSON.parse(value));}catch(_){return String(value);}};
      if(finished)try{if(same(parse(finished.text))===same(response))return {...result,response,matched:true};}catch(_){}
      // Why, for the issue log.
      const conversation=asked?`the conversation could not be read (${asked})`:!receipt?.marker?'no request reference to look for in the conversation':finished?'the conversation\'s reply to the request differs from the one on the page':'the conversation has no finished reply that carries the request reference';
      return {...result,response,unmatchedReason:[result.unmatchedReason,conversation].filter(Boolean).join('; ')};
    }
    return {...result,response};
  }catch(error){
    if(/still generating|still changing/.test(error.message)) {
      // The page may never finish drawing in a window that is not shown: the conversation says.
      const finished=await conversationReply(run,receipt,read);
      if(!finished)throw error;
      try {return {response:parse(finished.text),url:finished.url,matched:true};}
      catch(parseError){throw Object.assign(parseError,{reply:finished.text});}
    }
    originalError=error;
  }
  const blocks=await read(run.chatTabId,'collectCodeBlocks');
  if(!said && blocks.candidates?.length)said=String(blocks.candidates[0] || '');
  function fromCandidates(values) {
    for(const value of values)try{return parse(value);}catch(_){}
    return null;
  }
  let response=fromCandidates(blocks.candidates);
  if(response) {
    await new Promise(resolve=>setTimeout(resolve,350));
    const stable=await read(run.chatTabId,'collectCodeBlocks');
    if(stable.url!==blocks.url || !stable.candidates.some(value=>{try{return JSON.stringify(JSON.parse(parse(value)))===JSON.stringify(JSON.parse(response));}catch(_){return false;}}))throw new Error('The JSON block is still changing. Wait and read again.');
    return {response,url:blocks.url,matched:false,unmatchedReason:`read from a code block on the page, not from the reply to the request (${String(originalError?.message || '').slice(0,160)})`};
  }
  for(const token of blocks.copyTargets.slice(0,3)) {
    const result=await chrome.scripting.executeScript({target:{tabId:run.chatTabId},world:'MAIN',func:captureCodeCopy,args:[token]});
    const copied=result[0]?.result;
    response=copied?.text && fromCandidates([copied.text]);
    if(response)return {response,url:blocks.url,matched:false,unmatchedReason:'read through a code block copy button, not from the reply to the request'};
  }
  // Nothing readable on the page, which ChatGPT leaves empty in a window that is not shown:
  // the reply is read from the conversation itself.
  const finished=await conversationReply(run,receipt,read);
  if(finished) {
    said=finished.text;
    try {return {response:parse(finished.text),url:finished.url,matched:true};}catch(_){}
  }
  throw Object.assign(new Error(`The completed response could not be read from the assigned ChatGPT tab${blocks.title ? ' ('+blocks.title+')' : ''}. Open the finished conversation in that tab and retry Read. Plain JSON is supported; a code block is optional. `+(originalError?.message || '')),{reply:said});
}
// The job's own finished reply, from the conversation rather than the page, or null.
async function conversationReply(run,receipt,read=quietChat) {
  if(!receipt?.marker)return null;
  const reply=await read(run.chatTabId,'conversationReply',receipt.marker).catch(()=>null);
  return reply?.state==='finished' && reply.matched && reply.text ? reply : null;
}
// The resume prompt shows the JSON it wants, so its own example is never taken as the resume:
// with the reply not drawn yet, that example can be the only resume-shaped JSON on the page.
async function readResumeJson(run,expectedPrompt,options) {return readChatJson(run,run.resumeReceipt,source=>notPromptExample(resumeResponse(source),expectedPrompt),expectedPrompt,options);}
function answerJson(source,fields) {
  const trimmed=String(source).trim(),start=trimmed.indexOf('{'),end=trimmed.lastIndexOf('}');
  return JSON.stringify(decodeReply(start>=0 ? trimmed.slice(start,end+1) : trimmed,fields));
}
// Question ids are positional within the last request, which may cover only some fields.
const askedFields=run=>run.pickFields?run.pickFields:run.answerFieldIds?(run.fields || []).filter(field=>run.answerFieldIds.includes(field.id)):run.fields || [];
async function collectAnswers(id,run,response) {
  const asked=askedFields(run),{retry=[]}=JSON.parse(response);
  // Contact facts come from the profile only, never from ChatGPT.
  const fixed=new Set(run.fixedIds || []);
  // This job's expected pay, for a pay question ChatGPT answered without a figure (core.mjs briefAnswer).
  const job=await request(jobPath(id)).catch(()=>null);
  const pay=job?{year:expectedPay(job.jd,job.profile,'year').text,hour:expectedPay(job.jd,job.profile,'hour').text}:null;
  const generated=mergeGeneratedAnswers(asked,parseAnswers(response,asked),{pay}).filter(item=>!fixed.has(item.id));
  const answerBook=rememberAnswers(run.answerBook,run.fields || [],generated);
  // Answers just generated belong to these exact fields, including repeated labels the book cannot hold.
  const byId=new Map(generated.map(item=>[item.id,item.answer]));
  const answers=currentAnswers({...run,answerBook}).answers.map(item=>byId.has(item.id)?{id:item.id,answer:byId.get(item.id)}:item);
  await saveRun(id,{answerBook,answers,answersAt:Date.now()});
  return retry;
}
async function askQuestions(id,run,ids,{retried=false,problems=null}={}) {
  let wanted=new Set(ids),all;
  if(retried)all=run.fields;
  else try {all=await refreshQuestionOptions(id,run,ids);}
  catch(error){
    if(!/scan changed|question changed|scan was cleared|page changed/i.test(error.message))throw error;
    // The form re-rendered since the scan: read it again and ask about the same questions.
    const key=field=>outcomeKey(field)+'|'+field.pageUrl;
    const keys=new Set(run.fields.filter(field=>wanted.has(field.id)).map(key));
    await scanQuestions(id,{auto:true});
    run=await getRun(id);
    wanted=new Set(run.fields.filter(field=>keys.has(key(field))).map(field=>field.id));
    if(!wanted.size)throw new Error('The application questions changed. Scan questions again.');
    all=await refreshQuestionOptions(id,run,[...wanted]);
  }
  const fixed=new Set(run.fixedIds || []);
  const refused=field=>problems?.[field.id]?{...field,rejected:problems[field.id].error,inputHints:{...(field.inputHints || {}),...(problems[field.id].hints || {})}}:field;
  const fields=answerableQuestions(all.filter(field=>wanted.has(field.id) && !fixed.has(field.id)).map(refused));
  if(!fields.length)throw new Error('The remaining questions are answered from your profile, or left blank because the profile has no value.');
  const receipt=await chat(run.chatTabId,'send',answersPrompt(await request(jobPath(id)),fields,all),run.answerReceipt);
  // Asked once per page: a rescan must not send these again on its own.
  await saveRun(id,{answerReceipt:receipt,answerFieldIds:fields.map(field=>field.id),answerRetried:retried,askedIds:[...new Set([...(run.askedIds || []),...fields.map(field=>field.id)])]});
  await startResponseMonitor(id,'answers',receipt);
  return {receipt,count:fields.length};
}
async function startResponseMonitor(id,kind,receipt) {
  await saveRun(id,{responseMonitor:{kind,marker:receipt.marker,status:'waiting',startedAt:Date.now()},...(kind==='resume'?{pendingResumeResponse:null,pendingResumeUrl:null}:{})});
  try {await quietChat((await getRun(id)).chatTabId,'watchResponse',{id,kind,receipt});}
  catch(error){await saveRun(id,{responseMonitor:{kind,marker:receipt.marker,status:'waiting',startedAt:Date.now(),lastError:error.message}});}
}
// A job running by itself: Full auto (what automatic mode starts for each job too) or an
// auto-fill pass. Nobody is watching these, so a refusal has to end them on its own.
const SETTLED_FAILURE_MS=2*60*1000;
// ChatGPT failing to answer (an error, or no reply in time): the prompt is sent again this many
// times per job, this long after, before the job is handed to you.
const CHAT_RESENDS=3, CHAT_RESEND_WAIT_MS=20000;
// What ChatGPT has said in this job's tab, when its reply was never collected - the watch gave
// up, or the page showed an error. A refusal is still an answer: without this, a job whose reply
// said "the position requires onsite or hybrid work" sat in Waiting on You as a timeout, with
// the answer on screen all along. Returns the reason to end the job on, or '' for anything else.
async function refusalOnScreen(id,run) {
  let detail=null;
  try {
    detail=await request(jobPath(id));
    // A job that already has its resume is not ended by what a later reply says.
    if(detail.files)return '';
    await readResumeJson(run,detail.resumePrompt,{quiet:true});
    return '';
  }catch(error){return refusedJob(error.reply,detail?.resumePrompt);}
}
async function applyMethodPlans(id,plans) {
  const run=await getRun(id),done=[],failed=[];
  for(const item of run.methodItems || []) {
    const field=((await getRun(id)).fields || []).find(entry=>entry.id===item.fieldId) || ((await getRun(id)).fields || []).find(entry=>entry.label===item.label);
    const steps=plans[item.id];
    if(!field || !steps?.length){failed.push(`${item.label} (no usable plan)`);continue;}
    const outcome=await tryMethod(id,field,steps,item.answer);
    if(outcome.ok){done.push(item.label);await rememberMethod(item.key,steps);await clearFailure(id,item.label);}
    else failed.push(`${item.label} (${outcome.error})`);
  }
  await saveRun(id,{methodItems:null});
  chrome.runtime.sendMessage({event:'fill-progress',id,message:[done.length?`Filled the way ChatGPT described: ${done.join(', ')}.`:'',failed.length?`Still not filled: ${failed.join('; ')}.`:''].filter(Boolean).join(' ')}).catch(()=>{});
}
async function collectMonitoredResponse(message,sender) {
  const run=(await runs())[message.id],monitor=run?.responseMonitor;
  if(!run || sender.tab?.id!==run.chatTabId || !sender.url?.startsWith('https://chatgpt.com/') || monitor?.marker!==message.marker || monitor.kind!==message.kind || monitor.status!=='waiting')return {stop:true};
  if(locks.has(message.id))return {retry:true};
  locks.add(message.id);
  try {
    if(message.event==='chat-response-timeout' || message.event==='chat-response-error') {
      // The reply on screen may be the answer itself: ChatGPT's refusal, or the eligibility
      // error the resume prompt fixes the words of. Read it before calling this a timeout.
      if(message.kind==='resume') {
        const refused=await refusalOnScreen(message.id,run);
        if(refused){await declineResume(message.id,refused);return {stop:true};}
      }
      // A job running by itself sends the prompt again (after ChatGPT's own Retry ran out, or it
      // offered none, or no reply came) rather than stopping: a usage limit is the exception.
      const limited=/hit your limit|usage cap|reached (?:your|the) (?:limit|usage cap)|too many requests/i.test(String(message.text || ''));
      const resends=run.chatResends || 0;
      if((run.fullAuto?.active || run.autopilot?.active) && !limited && resends<CHAT_RESENDS) {
        const what=message.event==='chat-response-error'?`ChatGPT showed an error (${String(message.text || '').slice(0,120)})`:'ChatGPT did not answer in time';
        const asked=new Set(message.kind==='answers'?run.answerFieldIds || []:[]);
        await saveRun(message.id,{chatResends:resends+1,responseMonitor:{...monitor,status:'error',message:`${what}. Sending the prompt again (${resends+1} of ${CHAT_RESENDS}).`},
          // The questions count as not asked, so the step runner asks them again.
          ...(asked.size?{askedIds:(run.askedIds || []).filter(fieldId=>!asked.has(fieldId))}:{})});
        chrome.runtime.sendMessage({event:'fill-progress',id:message.id,message:`${what}. Sending the prompt again in ${CHAT_RESEND_WAIT_MS/1000} s (${resends+1} of ${CHAT_RESENDS}).`}).catch(()=>{});
        flowKick(message.id,CHAT_RESEND_WAIT_MS);
        return {stop:true};
      }
      const reason=message.event==='chat-response-error'?`ChatGPT showed an error: ${String(message.text || '').slice(0,300)} Retry in the ChatGPT tab, or send the prompt again.`:'Automatic collection timed out. Use Read or paste the completed response.';
      await saveRun(message.id,{autopilot:null,pickFields:null,responseMonitor:{...monitor,status:'error',message:reason},
        ...(run.fullAuto?.active?{fullAuto:null,fullAutoBlocker:{stage:message.kind==='resume'?'resume':'questions',message:message.event==='chat-response-error'?reason:'ChatGPT did not finish in time.',failed:message.kind==='resume',at:Date.now()}}:{})});
    }else if(message.kind==='method') {
      // ChatGPT's steps for the boxes the usual fill could not do: carried out one by one.
      const ids=(run.methodItems || []).map(item=>item.id);
      const result=await readChatJson(run,run.answerReceipt,source=>{if(!/"plans"/.test(String(source)))throw new Error('No plans JSON in the reply yet.');return JSON.stringify(parseMethodPlans(source,ids));},undefined,{quiet:true});
      await saveRun(message.id,{responseMonitor:{...monitor,status:'ready'}});
      await applyMethodPlans(message.id,JSON.parse(result.response));
      flowKick(message.id);
      return {collected:true};
    }else if(message.kind==='resume') {
      const detail=await request(jobPath(message.id));
      let matched=false;
      if(!detail.files) {
        let result;
        try {result=await readResumeJson(run,detail.resumePrompt,{quiet:true});}
        catch(error) {
          // ChatGPT's answer is that this job cannot be taken: it ends as Failed with the reason.
          const declined=refusedJob(error.reply,detail.resumePrompt);
          if(!declined)throw error;
          await declineResume(message.id,declined);
          return {collected:true};
        }
        matched=!!result.matched;
        // Whether this reply is provably the answer to this job's own resume request (its own
        // conversation, its own sent message or request reference), kept with the reply so the
        // export can record where the resume came from.
        await saveRun(message.id,{pendingResumeResponse:result.response,pendingResumeUrl:result.url,pendingResumeMatched:!!result.matched});
        // Why it could not be tied to the request, for the issue log: facts about the page only,
        // never the request or the reply (no snapshot of the ChatGPT tab).
        if(!result.matched)reportIssue(message.id,{kind:'page',stage:'resume',category:'chatgpt',text:`ChatGPT's reply could not be matched to this job's request: ${result.unmatchedReason || 'no reason recorded'}`.slice(0,1500),
          detail:{reason:result.unmatchedReason || '',conversation:/\/u?c\//.test(String(result.url || ''))}});
      }
      await saveRun(message.id,{responseMonitor:{...monitor,status:'ready'}});
      // Full auto's next step (export it, or stop for your review) is the step runner's.
      if(run.fullAuto?.active) {flowKick(message.id);return {collected:true};}
    }else {
      const result=await readChatJson(run,run.answerReceipt,source=>answerJson(source,askedFields(run)),undefined,{quiet:true});
      let next=null;
      if(run.pickFields)next=()=>completePicks(message.id,run,result.response);
      else {
        const retry=await collectAnswers(message.id,run,result.response);
        if(retry.length && !run.answerRetried) {
          // One automatic follow-up for just the missing or invalid answers.
          try {await askQuestions(message.id,run,retry,{retried:true});return {collected:true};}catch(_){}
        }
      }
      await saveRun(message.id,{responseMonitor:{...monitor,status:'ready'}});
      if(next) {
        // Marked ready first: a failure here must not re-read and re-fill the same reply.
        let outcome;
        try {outcome=await next();}catch(error){await saveRun(message.id,{autopilot:null,pickFields:null});outcome={message:error.message};}
        chrome.runtime.sendMessage({event:'fill-progress',id:message.id,message:outcome.message}).catch(()=>{});
      }
      // The answers are in: Auto-fill's next step (fill them, ask again, Next) is the runner's.
      if((await runs())[message.id]?.autopilot?.active){flowKick(message.id);return {collected:true};}
      if(next)return {collected:true};
    }
    chrome.runtime.sendMessage({event:'response-ready',id:message.id,kind:message.kind,marker:monitor.marker}).catch(()=>{});
    return {collected:true};
  }catch(error){
    // A finished reply that still has no JSON after several reads (a refusal, or a reply
    // about something else) will not become one: stop waiting and say why.
    // A long thinking pause can look finished, so the reply must stay without JSON for two
    // minutes, over several reads, before Full auto gives up on it.
    const settledReply=!/still generating|still changing|still responding/i.test(error.message);
    const failures=settledReply?(monitor.failures || 0)+1:0;
    const failingSince=settledReply?monitor.failingSince || Date.now():null;
    if(failures>=6 && Date.now()-failingSince>=SETTLED_FAILURE_MS) {
      // The prompt's eligibility refusal: this job is over, so it ends as Failed with the reason
      // instead of sitting blocked for someone to move it there. Only before a resume was
      // exported - a revised resume that refuses leaves the exported one, and the job, alone.
      // Read every way ChatGPT writes it: the error JSON, or the same words as plain text.
      const ineligible=message.kind==='resume'?refusedJob(error.reply):'';
      const job=ineligible?await request(jobPath(message.id)).catch(()=>null):null;
      if(ineligible && job && !job.files) {
        await declineResume(message.id,ineligible);
        chrome.runtime.sendMessage({event:'response-collection-progress',id:message.id}).catch(()=>{});
        return {stop:true};
      }
      const reason=message.kind==='resume'?'ChatGPT finished, but its reply has no resume JSON (it may have refused). Check the ChatGPT tab, then send the resume prompt again.':'ChatGPT finished, but its reply has no answers JSON. Check the ChatGPT tab, then ask again.';
      await saveRun(message.id,{autopilot:null,pickFields:null,responseMonitor:{...monitor,status:'error',message:reason,lastError:error.message},
        ...(run.fullAuto?.active?{fullAuto:null,fullAutoBlocker:{stage:message.kind==='resume'?'resume':'questions',message:reason,failed:message.kind==='resume',at:Date.now()}}:{})});
      chrome.runtime.sendMessage({event:'response-collection-progress',id:message.id}).catch(()=>{});
      return {stop:true};
    }
    await saveRun(message.id,{responseMonitor:{...monitor,lastError:error.message,failures,failingSince}});
    if(monitor.lastError!==error.message)chrome.runtime.sendMessage({event:'response-collection-progress',id:message.id}).catch(()=>{});
    return {retry:true};
  }
  finally{locks.delete(message.id);}
}
async function resumeResponseMonitors() {
  const all=await runs(),{runAnchors={}}=await chrome.storage.local.get('runAnchors');
  // Every job's ChatGPT tab is checked at the same time, not one after another.
  await Promise.all(Object.entries({...runAnchors,...all}).map(async ([id,value]) => {
    if(value.responseMonitor?.status!=='waiting')return;
    try {
      const run=all[id] || await recoverRun(id),receipt=run[value.responseMonitor.kind==='resume'?'resumeReceipt':'answerReceipt'];
      if(value.responseMonitor.kind==='answers' && !run.fields?.length){await saveRun(id,{responseMonitor:{...value.responseMonitor,status:'error',message:'The question scan was cleared. Scan the application again before requesting answers.'}});return;}
      if(receipt){await quietChat(run.chatTabId,'watchResponse',{id,kind:value.responseMonitor.kind,receipt});await quietChat(run.chatTabId,'checkResponse').catch(()=>{});}
    }catch(_){}
  }));
}
// A second look at every job still waiting for its resume, every heartbeat, that does not rely
// on the reply watch: ChatGPT's finished reply is read as plain text, and a refusal ends the job
// as Failed. A refusal is often a few plain lines with no resume JSON in them, and a reply that
// the watch never reported left the job waiting until someone marked it failed. A reply that is
// on screen but still uncollected after a while is named on the card, so it can be looked into.
const STALL_NOTE_MS=90*1000;
async function checkWaitingReplies() {
  const all=await runs();
  await Promise.all(Object.entries(all).map(async ([id,run]) => {
    const monitor=run.responseMonitor;
    if(!['resume','answers'].includes(monitor?.kind) || monitor.status!=='waiting' || !Number.isInteger(run.chatTabId) || locks.has(id))return;
    const waited=Date.now()-(monitor.startedAt || 0);
    if(waited<15000)return;
    let seen;
    try {seen=await quietChat(run.chatTabId,'lastReply');}catch(_){return;}
    if(!seen)return;
    const note=async text=>{if(waited>=STALL_NOTE_MS && monitor.stalled!==text)await saveRun(id,{responseMonitor:{...monitor,stalled:text}});};
    if(seen.generating || !seen.text) {
      // The page shows nothing finished, which is how ChatGPT leaves a window that is not shown.
      // If the conversation itself holds the finished reply, it is collected now, as the watch
      // would have: a resume, the answers, or a refusal that ends the job.
      const receipt=run[monitor.kind==='resume'?'resumeReceipt':'answerReceipt'];
      if(await conversationReply(run,receipt)) {
        await collectMonitoredResponse({event:'chat-response-ready',id,kind:monitor.kind,marker:monitor.marker},{tab:{id:run.chatTabId},url:'https://chatgpt.com/'}).catch(()=>{});
        return;
      }
      await note(`ChatGPT still looks busy after ${Math.round(waited/1000)}s (page ${seen.visibility || 'unknown'}${seen.busy?`; ${seen.busy}`:''}; ${seen.length || 0} characters on screen)`);
      return;
    }
    if(monitor.kind!=='resume') {
      await note(`ChatGPT's reply is on screen but was not collected (page ${seen.visibility || 'unknown'}; ${seen.length} characters)`);
      return;
    }
    // A resume is the watch's to collect, never read as a refusal here.
    let resume=false;try {resumeResponse(seen.text);resume=true;}catch(_){}
    const reason=resume?'':refusedJob(seen.text);
    if(reason) {
      if(locks.has(id))return;
      locks.add(id);
      try {
        const current=(await runs())[id];
        if(current?.responseMonitor?.status!=='waiting')return;
        const detail=await request(jobPath(id)).catch(()=>null);
        if(detail && !detail.files)await declineResume(id,reason);
      } finally {locks.delete(id);}
      return;
    }
    const words=seen.text.replace(/\s+/g,' ').slice(0,80);
    await note(`ChatGPT's reply is on screen but was not collected (page ${seen.visibility || 'unknown'}; ${seen.length} characters, found by ${seen.found || 'nothing'}): "${words}${seen.length>80?'...':''}"`);
  }));
}
const outcomeKey=field=>`${field.frameId}|${field.type}|${field.label}`;
// Only questions ChatGPT was never asked count as a round, so a form that reveals the next question
// after each answer needs many; the limit is only there to end a form that never stops.
const AUTO_ROUNDS=12,AUTO_PAGES=15;
// Each field stands alone: one that cannot be filled never stops the others.
// Choices the site would not take (no option matched, or several did) are settled here instead of
// stopping the job: the option fallbackChoice names from the site's real options is filled once;
// otherwise those options go to ChatGPT to choose from (settleFill). A place search that found
// nothing is tried once more with the city alone.
async function settleChoices(id,run,items,results) {
  // A typed-in list that showed choices, none of them the answer as worded: settled here where
  // there is nothing to ask, so no ChatGPT round is spent on it.
  for(const result of results.filter(entry=>entry.field && entry.candidates?.length && /no option on this list/i.test(entry.error || ''))) {
    const item=items.find(entry=>entry.field===result.field);
    if(!item)continue;
    if(!result.field.required && notApplicable(item.answer)){results.splice(results.indexOf(result),1);continue;}
    if(!/\b(?:city|location|town|where)\b/i.test(result.field.label || ''))continue;
    const answer=placeChoice(result.candidates,item.answer,(await request(jobPath(id)).catch(()=>null))?.profile?.location);
    if(!answer)continue;
    const {field,...rest}=item;
    const filled=await page(run.jobTabId,'fill',[[{...rest,answer,searchText:String(item.answer)}]],item.frameId).catch(()=>null);
    if(filled?.[0]?.filled)results.splice(results.indexOf(result),1,{...filled[0],field:result.field});
  }
  const failing=results.filter(result=>result.field && !result.field.manualOnly && result.error && CHOICE_FAILURE.test(result.error));
  for(const result of failing) {
    const item=items.find(entry=>entry.field===result.field);
    if(!item)continue;
    let options=result.candidates?.length?result.candidates:(Array.isArray(result.field.options)?result.field.options:[]);
    if(!options.length) {
      try {options=(await refreshQuestionOptions(id,await getRun(id),[result.field.id])).find(field=>field.id===result.field.id)?.options || [];}catch(_){options=[];}
    }
    let answer=fallbackChoice(result.field,options,item.answer);
    if(!answer && /found no results/i.test(result.error) && String(item.answer || '').includes(','))answer=String(item.answer).split(',')[0].trim();
    if(!answer) {
      // No safe pick: ChatGPT chooses from what the site really offers.
      if(options.length && !result.candidates?.length)Object.assign(result,{candidates:options.slice(0,30),query:String(item.answer || '')});
      continue;
    }
    const {field,...rest}=item;
    const filled=await page(run.jobTabId,'fill',[[{...rest,answer,searchText:answer}]],item.frameId).catch(error=>[{error:error.message}]);
    if(filled?.[0]?.filled) {
      results.splice(results.indexOf(result),1,{...filled[0],field:result.field});
      chrome.runtime.sendMessage({event:'fill-progress',id,message:`"${result.field.label}": chose "${answer}" (${result.error.replace(/\.?\s*(?:Choose|Check) it manually\.?$/i,'').trim()}).`}).catch(()=>{});
    }
  }
}
// Boxes on this page that a fill could not put their answer into for a reason another way of
// filling might get round (a custom widget, a value the box would not keep): not a page that
// changed, an upload, a box left for you, or one with no answer.
const NOT_A_METHOD_PROBLEM=/rescan|field changed|question changed|page changed|upload|resume|complete it manually|no answer|left for you|choose an exact answer/i;
function methodTargets(run) {
  const autopilot=run.autopilot || {failed:[]},answers=currentAnswers(run).answers;
  const failing=new Map(autopilot.failed.slice(autopilot.pageFailures || 0).filter(item=>item.label && !NOT_A_METHOD_PROBLEM.test(item.error || '')).map(item=>[item.label,item]));
  return (run.fields || []).filter(field=>failing.has(field.label) && !field.manualOnly && field.type!=='file' && !field.answered).map(field=>({field,answer:answers.find(item=>item.id===field.id)?.answer,failure:failing.get(field.label)}))
    .filter(item=>item.answer!=null && item.answer!=='' && !(Array.isArray(item.answer) && !item.answer.length)).slice(0,6);
}
// Plans that worked, per site and question kind, so the next job on that site fills the same
// widget without asking ChatGPT again. Steps only, with {{answer}} in place of the answer.
const methodKey=(host,field)=>`${host}|${field.type}|${field.controlKind || ''}|${String(field.label || '').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().slice(0,80)}`;
async function rememberedMethods() {return (await chrome.storage.local.get('fillMethods')).fillMethods || {};}
async function rememberMethod(key,steps) {
  const all=await rememberedMethods();
  delete all[key];all[key]={steps,at:Date.now()};
  const keys=Object.keys(all);for(const old of keys.slice(0,Math.max(0,keys.length-300)))delete all[old];
  await chrome.storage.local.set({fillMethods:all});
}
// Carries out one plan and reads the page again: whether the question now holds an answer.
async function tryMethod(id,field,steps,answer) {
  const run=await getRun(id);
  const plan=planFor(steps,answer);
  // The answer, or the option or text the plan put in, showing in the question afterwards.
  const expect=[...[].concat(answer ?? []).map(String),...plan.map(step=>step.option ?? step.text).filter(Boolean)];
  const outcome=await page(run.jobTabId,'runFillPlan',[field.localId,plan,expect],field.frameId).catch(error=>({error:error.message}));
  if(!outcome?.done)return {ok:false,error:outcome?.error || 'the plan did not run'};
  await page(run.jobTabId,'settled').catch(()=>{});
  await scanQuestions(id,{auto:true}).catch(()=>{});
  const fresh=((await getRun(id)).fields || []).filter(item=>item.label===field.label && item.type===field.type);
  const before=(run.fields || []).filter(item=>item.label===field.label && item.type===field.type);
  const same=fresh.length===1?fresh[0]:fresh[before.findIndex(item=>item.id===field.id)];
  return same?.answered || outcome.appeared?{ok:true}:{ok:false,error:'the box still shows no answer after the plan'};
}
// A box fixed by a plan no longer counts as failed.
async function clearFailure(id,label) {
  const run=await getRun(id);
  if(run.autopilot)await saveRun(id,{autopilot:{...run.autopilot,failed:run.autopilot.failed.filter(item=>item.label!==label)}});
}
async function fillFields(id,run,requested) {
  await requireReady(run);
  const items=[],results=[];
  const books=requested.length?await siteBooksForJob(id):{};
  // Questions the page refused: chosen again even where the answer already looks selected.
  const refused=new Set(run.flow?.refill || []);
  for(const item of requested) {
    const field=(run.fields || []).find(f=>f.id===item.id);
    const answer=field && !field.manualOnly && field.type!=='file'?optionAnswer(field,inSiteWording(books,field,item.answer)):null;
    if(answer==null)results.push({id:item.id,field,error:field?'Choose an exact answer or complete it manually.':'Field changed. Rescan.'});
    else items.push({...field,id:field.localId,answer,field,...(refused.has(item.id)?{reselect:true}:{}),...(item.searchText?{searchText:item.searchText}:{})});
  }
  for(const frameId of [...new Set(items.map(item=>item.frameId))]) {
    const group=items.filter(item=>item.frameId===frameId);
    try {
      const filled=await page(run.jobTabId,'fill',[group.map(({field,...item})=>item)],frameId);
      group.forEach((item,index)=>results.push({...filled[index],field:item.field}));
    }catch(error){group.forEach(item=>results.push({id:item.id,field:item.field,error:error.message}));}
  }
  // A box the page drew again while others were filled (Workday redraws its address after
  // Country, and some sites the whole step) is gone by the time its turn comes. It is the same
  // question: the page is read again and those fields, found by question, are filled once more.
  const lost=results.filter(result=>result.field && !result.field.manualOnly && /field changed or requires manual input|question changed|application field changed/i.test(result.error || ''));
  if(lost.length) {
    await page(run.jobTabId,'settled').catch(()=>{});
    await scanQuestions(id,{auto:true}).catch(()=>{});
    const fresh=(await getRun(id)).fields || [];
    const sameSlot=(a,b)=>JSON.stringify(a.experience || null)===JSON.stringify(b.experience || null);
    const again=[];
    for(const result of lost) {
      const item=items.find(entry=>entry.field===result.field);
      const alike=list=>list.filter(field=>field.label===result.field.label && field.type===result.field.type && sameSlot(field,result.field) && !field.manualOnly);
      let matches=alike(fresh);
      // A label the form repeats (a "Skill level" on every skill row): the box in the same place
      // among them, when the page still has as many of them as before.
      if(matches.length>1) {
        const before=alike(run.fields || []),at=before.indexOf(result.field);
        matches=at>=0 && before.length===matches.length?[matches[at]]:matches;
      }
      if(item && matches.length===1)again.push({result,item:{...item,...matches[0],id:matches[0].localId,answer:item.answer,field:matches[0]}});
    }
    for(const frameId of [...new Set(again.map(({item})=>item.frameId))]) {
      const group=again.filter(({item})=>item.frameId===frameId);
      const filled=await page(run.jobTabId,'fill',[group.map(({item:{field,...item}})=>item)],frameId).catch(error=>group.map(()=>({error:error.message})));
      group.forEach(({result,item},index)=>results.splice(results.indexOf(result),1,{...filled[index],field:item.field}));
    }
    run={...run,autopilot:(await getRun(id)).autopilot};
  }
  await settleChoices(id,run,items,results);
  const failedFields=results.filter(result=>result.error && result.field);
  if(failedFields.length)reportIssue(id,{kind:'field',stage:'fill',text:failedFields.map(result=>`${result.field.label}: ${result.error}`).join('; '),
    fields:failedFields.map(result=>fieldSnapshot(result.field,{...result,answer:items.find(item=>item.field===result.field)?.answer}))},run.jobTabId,{fields:failedFields.map(result=>result.field)});
  const answerBook=rememberAnswers(run.answerBook,run.fields || [],items.map(item=>({id:item.field.id,answer:item.answer})));
  // Saved for the site only once the site accepted it, in the wording it shows.
  const confirmed=results.filter(result=>result.filled && result.field).map(result=>({id:result.field.id,value:result.value ?? items.find(item=>item.field.id===result.field.id)?.answer}));
  if(confirmed.length)try {await rememberSite(await request(jobPath(id)),run.fields || [],confirmed);}catch(_){ /* saving must never fail a fill */ }
  const patch={answerBook};
  const failedChoices=results.filter(result=>result.error && result.field).map(result=>({field:result.field,answer:items.find(item=>item.field===result.field)?.answer}));
  if(failedChoices.length)patch.failedFills=withFailedFills(await getRun(id).catch(()=>run),failedChoices);
  if(run.autopilot?.active) {
    const keys=items.map(item=>`${item.pageUrl}|${outcomeKey(item.field)}`);
    patch.autopilot={...run.autopilot,attempted:[...new Set([...run.autopilot.attempted,...keys])]};
  }
  await saveRun(id,patch);
  return results;
}
const withoutField=results=>results.map(({field,candidates,query,...result})=>({...result,label:field?.label || ''}));
async function finishFill(id,results) {
  const fillResults=withoutField(results);
  await saveRun(id,{fillResults,pickFields:null,pendingFillResults:null,pickNested:false});
  // Answers can reveal more questions, so read the form again before reporting.
  const fillOutcomes=new Map(results.filter(r=>r.field).map(({field,filled,error})=>[outcomeKey(field),{filled:!!filled,error}]));
  let newQuestions=0;
  try {await page((await getRun(id)).jobTabId,'settled').catch(()=>{});newQuestions=(await scanQuestions(id,{fillOutcomes})).newQuestions;}catch(_){}
  // New questions are still open: the form is not filled yet.
  if(results.length && results.every(r=>r.filled) && !newQuestions)await request(jobPath(id)+'/status',{status:'filled'});
  const failures=fillResults.filter(r=>r.error),count=fillResults.length-failures.length;
  const summary=[`Filled ${count} of ${fillResults.length} fields.`];
  if(failures.length)summary.push(`Needs attention: ${failures.map(r=>`${r.label || 'Unknown field'} (${r.error})`).join('; ')}`);
  if(newQuestions)summary.push(`${newQuestions} new question${newQuestions===1?'':'s'} appeared. Click Ask ChatGPT.`);
  else if(!failures.length)summary.push('Check the application and submit yourself.');
  return {message:summary.join(' '),results:fillResults,newQuestions,filled:count,failures};
}
// Dropdowns that load results as you type can return several places or schools.
// ChatGPT picks from what the site really offered, by option id.
async function settleFill(id,run,results,{allowPicks=true}={}) {
  // A second round only for a choice made inside a group the first one opened ("Job Sites > ...").
  const nested=r=>r.candidates.every(value=>String(value).includes(' > '));
  const needing=allowPicks?results.filter(r=>r.candidates?.length && r.field && (allowPicks!=='nested' || nested(r))):[];
  if(needing.length) {
    try {
      const pickFields=needing.map(({field,candidates,query})=>({id:field.id,label:field.label,type:'combobox',answerFormat:'single',options:candidates,optionsStatus:'complete',searchText:query}));
      const receipt=await chat(run.chatTabId,'send',answersPrompt(await request(jobPath(id)),pickFields,run.fields),run.answerReceipt);
      await saveRun(id,{answerReceipt:receipt,pickFields,pendingFillResults:results.filter(r=>!needing.includes(r))});
      await startResponseMonitor(id,'answers',receipt);
      return {message:`Asking ChatGPT to choose from the site's results for: ${needing.map(r=>r.field.label).join(', ')}.`,results:withoutField(results)};
    }catch(_){}
  }
  const done=await finishFill(id,results);
  const current=await getRun(id);
  if(!current.autopilot?.active)return done;
  const autopilot={...current.autopilot,filled:current.autopilot.filled+done.filled,failed:liveFailures(current.autopilot,done.results,done.failures,current.fields || [])};
  await saveRun(id,{autopilot});
  // What comes next (more questions, Next) is the step runner's to decide.
  return done;
}
async function completePicks(id,run,response) {
  const picked=new Map(JSON.parse(response).answers.map(item=>[item.id,item.answer]));
  const requested=[],unresolved=[];
  for(const pick of run.pickFields) {
    const field=run.fields.find(item=>item.id===pick.id),answer=picked.get(pick.id);
    if(answer && field)requested.push({id:pick.id,answer,searchText:pick.searchText});
    else unresolved.push({id:pick.id,field,error:"None of the site's results fit. Choose it manually."});
  }
  const results=[...run.pendingFillResults,...unresolved,...await fillFields(id,run,requested)];
  const second=!!run.pickNested;
  if(!second)await saveRun(id,{pickNested:true});
  return settleFill(id,await getRun(id),results,{allowPicks:second?false:'nested'});
}
// One resume upload box, named so the same box is never filled twice across Auto-fill passes
// while a second box on the same page (a site with both an autofill box and a resume field)
// still gets the resume.
const uploadKey=field=>`${field.pageUrl}|${field.autofill?'autofill':'resume'}|${field.label}`;
// Uploads this job's own generated resume. The app serves the DOCX by this job's id and checks
// it against what it exported for the job, so another job's resume, or a file changed on disk
// since it was written, is never attached: such a file is refused and the error is shown here
// instead. Returns how to name what went in, so it can be checked at a glance.
// Which exported file goes in: the one the profile chose (DOCX unless it chose PDF), or the
// other one when the upload box names the file types it takes and the chosen one is not among
// them while the other is.
const RESUME_TYPES={docx:['.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],pdf:['.pdf','application/pdf']};
function uploadFormat(job,field) {
  const chosen=job?.uploadFormat==='pdf'?'pdf':'docx', other=chosen==='pdf'?'docx':'pdf';
  const accept=String(field?.accept || '').toLowerCase().split(',').map(value=>value.trim()).filter(Boolean).map(value=>/^\w+$/.test(value)?`.${value}`:value);
  const takes=format=>!accept.length || accept.some(value=>[...RESUME_TYPES[format],'application/*','*/*'].includes(value));
  return !takes(chosen) && takes(other) && job?.files?.[other]?other:chosen;
}
async function uploadResumeField(id,run,field) {
  const job=await request(jobPath(id));
  const file=await request(jobPath(id)+'/'+uploadFormat(job,field));
  const results=await page(run.jobTabId,'fill',[[{...field,id:field.localId,file}]],field.frameId);
  if(results[0]?.error)throw new Error(results[0].error);
  const upload=await page(run.jobTabId,'uploadFinished',[field.localId],field.frameId);
  if(upload.status!=='done')throw new Error(`${upload.message} Attach it on the form yourself, then continue.`);
  await saveRun(id,{resumeUploadedUrl:field.pageUrl,resumeUploadedFields:[...new Set([...(run.resumeUploadedFields || []),uploadKey(field)])],resumeReplaced:false,experienceSetOn:null});
  await page(run.jobTabId,'settled').catch(()=>{});
  const named=[file.resume?.title,file.resume?.company].filter(Boolean).join(' at ');
  const when=file.exportedAt?new Date(file.exportedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
  const doubt=file.source==='unmatched'?". It came from the newest reply in this job's ChatGPT chat, which could not be matched to this job's own request: check it in the app":'';
  return `${file.name}${named?` (${named})`:''}${when?`, written at ${when}`:''}${file.fromCurrentJd===false?'. It was written from an earlier reading of the job description: write the resume again if the page has changed':''}${doubt}`;
}
const pageSignature=fields=>`${fields[0]?.pageUrl || ''}|${fields.map(field=>field.label).join('|')}`;
async function pageBlocker(run) {
  try {
    await chrome.scripting.executeScript({target:{tabId:run.jobTabId,allFrames:true},files:['page-tools.js']});
    const results=await chrome.scripting.executeScript({target:{tabId:run.jobTabId,allFrames:true},func:()=>globalThis.ResumeApplyPage.blocker()});
    return results.map(item=>item.result).find(Boolean) || null;
  }catch(_){return page(run.jobTabId,'blocker').catch(()=>null);}
}
// ---------- The emailed code ----------
// Some sites email a code and wait for it to be typed back: during the application, or, as
// Greenhouse does, after Submit ("Security code for your application to ..."). The browser this
// job runs in is already signed in to Gmail, so the code is read there: a background tab searches
// only mail that arrived since the code was asked for, keeps checking while the email is on its
// way, takes the code email naming this job's company (or else the newest), opens it if its
// preview does not show the code, and types the code into the page. Nothing is stored, and the
// tab is closed again. Off unless the profile turns it on (emailCodes).
// Some sites take a few minutes to send their code.
const CODE_MAIL_WAIT_MS = 180000, CODE_MAIL_POLL_MS = 5000;
// Runs inside the Gmail tab: the search results, newest first, or {} while Gmail is still drawing.
function listMail() {
  const text = node => (node?.innerText || '').replace(/\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll('tr.zA')].filter(row => row.offsetParent);
  if (!rows.length) {
    const said = document.body?.innerText || '';
    if (/\bno (?:messages|conversations|results|emails?)\b[^.]{0,40}\b(?:match|found|here)|didn.t match any|no results/i.test(said)) return {rows: []};
    // What is on screen instead, for the issue log: no words of any email.
    return {seen: `${location.hostname}${location.pathname.slice(0, 20)}, ${document.visibilityState}, ${document.querySelectorAll('tr.zA').length} rows out of sight, ${document.querySelector('[role="main"]') ? 'mailbox drawn' : 'mailbox not drawn'}`};
  }
  return {rows: rows.slice(0, 10).map((row, index) => ({index,
    sender: row.querySelector('.yW span[email]')?.getAttribute('email') || text(row.querySelector('.yW')),
    subject: text(row.querySelector('.y6')) || text(row.querySelector('.bog')),
    preview: text(row.querySelector('.y2')),
    lastId: row.querySelector('[data-legacy-last-message-id]')?.getAttribute('data-legacy-last-message-id') || '',
    // When the newest arrived, and how many are grouped: a site sends the same words again.
    at: `${row.querySelector('.xW span[title]')?.title || text(row.querySelector('.xW'))}|${text(row.querySelector('.bx0'))}`}))};
}
// Runs inside the Gmail tab: opens one result and returns the NEWEST message of it - its text
// and links. Gmail groups mail from one sender into a conversation, and a site that sent two
// codes has both in it: only the last message counts, never an older (expired) one. A long
// message Gmail cut short ("[Message clipped] View entire message") gives the address of its
// full view instead, which the caller opens.
// askedAt: when the site was asked for its link. The message that arrived closest after that is the
// one, since another job may have asked the same site for one as well; skip passes over that many
// already used. Nothing has arrived since: {early}. Without askedAt, the newest message counts.
async function openMail(index, askedAt = 0, skip = 0, settle = false) {
  const row = [...document.querySelectorAll('tr.zA')].filter(item => item.offsetParent)[index];
  if (!row) return {};
  // The whole press on the subject, as a mouse makes it; a plain click on the row if it stays shut.
  // Its own address in the mailbox, for a tab where pressing the row opens nothing.
  const thread = row.querySelector('[data-legacy-thread-id]')?.getAttribute('data-legacy-thread-id') || '', listAt = location.hash;
  const target = row.querySelector('.y6') || row.querySelector('.xT') || row;
  for (const name of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(name, {bubbles: true, cancelable: true, view: window, button: 0}));
  const nap = ms => new Promise(resolve => setTimeout(resolve, ms));
  const press = node => {for (const name of ['mousedown', 'mouseup', 'click']) node.dispatchEvent(new MouseEvent(name, {bubbles: true, cancelable: true, view: window, button: 0}));};
  // Read whether shown or not: a button's words are blank to innerText while Gmail hides them.
  const words = a => (a.innerText?.trim() || a.textContent.trim() || a.getAttribute('aria-label') || a.querySelector('img[alt]')?.alt || a.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  // Whether Gmail draws it or not: in a tab behind others an opened email can stay undrawn, with
  // its words and links all there.
  const bodyOf = message => {const bodies = [...message.querySelectorAll('.a3s')];return bodies.filter(body => body.offsetParent).at(-1) || bodies.filter(body => body.textContent.trim()).at(-1);};
  let presses = 0, told = '';
  // When a message arrived: to the millisecond from Gmail's own id, else the minute it shows.
  const arrived = message => {
    const shown = message.querySelector('.g3[title], span[title*=":"]')?.title?.replace(/[\u202f\u00a0]/g, ' ').replace(/\bat\b/g, ' ') || '', minute = Date.parse(shown);
    const id = (message.matches('[data-legacy-message-id]') ? message : message.querySelector('[data-legacy-message-id]'))?.getAttribute('data-legacy-message-id') || '';
    if (/^[0-9a-f]{15,16}$/i.test(id)) {
      const at = Number(BigInt('0x' + id) >> 20n);
      if (Math.abs(at - (Number.isFinite(minute) ? minute : Date.now())) < (Number.isFinite(minute) ? 10 * 60000 : 3 * 86400000)) return {from: at, to: at};
    }
    return Number.isFinite(minute) ? {from: minute, to: minute + 59999} : null;
  };
  const choose = messages => {
    const timed = messages.map((message, n) => ({message, n, at: arrived(message)}));
    if (!askedAt || timed.some(item => !item.at)) return {message: messages[messages.length - 1 - skip]};
    // Five seconds for clocks that differ.
    const after = timed.filter(item => item.at.to >= askedAt - 5000).sort((a, b) => Math.max(0, a.at.from - askedAt) - Math.max(0, b.at.from - askedAt) || a.n - b.n);
    if (after.length > skip) return {message: after[skip].message, late: Math.round((after[skip].at.from - askedAt) / 1000)};
    return settle ? {message: timed.slice().reverse()[skip]?.message} : {early: true};
  };
  let steady = -1;
  for (let tries = 0; tries < 45; tries++) {
    const opened = !!document.querySelector('.a3s');
    if (tries === 6 && !opened && row.isConnected && row.offsetParent) row.click();
    if (tries === 12 && !opened && location.hash === listAt) (row.querySelector('[role="link"], .xT, .a4W') || row).dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true}));
    if (tries === 16 && !opened && /^[0-9a-f]{12,}$/i.test(thread)) location.hash = '#all/' + thread;
    // The conversation's messages, oldest first; folded ones show only their header.
    const items = [...document.querySelectorAll('[role="main"] [role="listitem"], [role="list"] > [role="listitem"]')].filter(item => item.querySelector('.a3s, .gE, .kv, .iv, .gs, .h7'));
    const drawn = items.filter(item => item.offsetParent), messages = drawn.length ? drawn : items;
    const shown = [...document.querySelectorAll('.a3s')].filter(body => body.offsetParent || body.textContent.trim());
    const pick = messages.length ? choose(messages) : {};
    if (pick.early && tries > 3) return {early: true, messages: messages.length};
    if (messages.length && !pick.message && !pick.early) return {none: true, messages: messages.length};
    const message = pick.early ? null : pick.message || shown.at(-1)?.closest('[role="listitem"]') || shown.at(-1)?.parentElement;
    if (message) {
      const newest = bodyOf(message);
      if (!newest) {
        // The one wanted is folded: opened by its header.
        // Not while it may still be loading, and not over and over: that would fold it again. Then
        // by its own address.
        if (presses < 2 && tries >= 5 + presses * 10) {presses++;press(message.querySelector('.kv, .gE, .iv, .gs, .h7') || message);}
        const own = (message.matches('[data-legacy-message-id]') ? message : message.querySelector('[data-legacy-message-id]'))?.getAttribute('data-legacy-message-id') || '';
        if (tries === 26 && /^[0-9a-f]{12,}$/i.test(own)) location.hash = '#all/' + own;
        told = `, the one wanted is ${messages.indexOf(message) + 1} of ${messages.length} and has no body`;
      } else {
        const clipped = [...message.querySelectorAll('a[href]')].find(a => /view entire message/i.test(a.innerText || ''));
        if (clipped) return {clippedUrl: clipped.href};
        // What repeats an earlier message is put behind "..." (Show trimmed content): shown first.
        const trimmed = [...message.querySelectorAll('.ajR, [data-tooltip="Show trimmed content"], [aria-label="Show trimmed content"]')].find(node => node.offsetParent && node.getAttribute('aria-expanded') !== 'true' && !node.dataset.resumeApplyOpened);
        if (trimmed) {trimmed.dataset.resumeApplyOpened = '1';press(trimmed);await nap(400);continue;}
        const anchors = [...message.querySelectorAll('.a3s a[href]')];
        // Once its links have stopped arriving.
        if (anchors.length === steady && (anchors.length || tries > 20) || tries >= 43) {
          const links = anchors.slice(0, 60).map(a => ({text: words(a), href: a.href}));
          // The short pieces the email sets by themselves (ADP's code is alone in a <span>).
          const alone = [...newest.querySelectorAll('span,td,div,p,b,strong,h1,h2,h3,h4,font,code')].filter(el => !el.children.length)
            .map(el => (el.textContent || '').trim()).filter(said => said && said.length <= 16).slice(0, 80);
          return {text: newest.innerText || newest.textContent || '', links, alone, messages: messages.length, late: pick.late,
            // With what Gmail keeps hidden (a repeat of an earlier email), word by word.
            full: [...newest.querySelectorAll('*')].filter(el => !el.children.length && !/^(?:STYLE|SCRIPT)$/.test(el.tagName)).map(el => el.textContent.trim()).filter(Boolean).join(' ').slice(0, 20000) || newest.textContent || ''};
        }
        steady = anchors.length;
      }
    }
    await nap(300);
  }
  // What stood there instead, for the issue log: counts only, no words of any email.
  const count = selector => document.querySelectorAll(selector).length;
  return {seen: `the email did not open (view ${location.hash.replace(/[^/#]{12,}/g, '...').slice(0, 30) || 'none'}${location.hash === listAt ? ', still the list' : ''}, bodies ${count('.a3s')}, shown ${[...document.querySelectorAll('.a3s')].filter(body => body.offsetParent).length}, messages ${count('[role="listitem"]')}, links ${count('.a3s a[href]')}, frames ${count('iframe')}, row id ${thread ? 'yes' : 'no'}, ${document.visibilityState}${told})`};
}
// Runs inside Gmail's full view of one message (the clipped case): its text and links.
function readFullMail() {
  const root = document.querySelector('.message, .maincontent, body') || document.body;
  return {text: root.innerText || '', links: [...root.querySelectorAll('a[href]')].slice(0, 80).map(a => ({text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120), href: a.href}))};
}
// Opens result `index` and returns its newest message {text, links}, following a clipped one.
async function newestMessage(tabId, index, {askedAt = 0, skip = 0, settle = false} = {}) {
  const opened = await inMail(tabId, openMail, [index, askedAt, skip, settle]);
  if (!opened.clippedUrl) return opened;
  await chrome.tabs.update(tabId, {url: opened.clippedUrl}).catch(() => {});
  await waitComplete(tabId).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 800));
  return inMail(tabId, readFullMail);
}
// What Gmail is asked for: mail since the code was asked for (two minutes early, for clocks that
// differ), in every folder - Spam included, where code emails often land - that says it carries a
// code. Which mail is the code is decided from the results (pickCodeMail), so the words here only
// narrow the list.
// `round` makes each look a different search (a second earlier): Gmail shows the same search
// again from memory, so an email that came in meanwhile would never appear.
const mailSearch = (since, kind = 'code', round = 0) => '#search/' + encodeURIComponent(`in:anywhere after:${Math.floor((since - 120000) / 1000) - round} ${kind === 'login' ? '(login OR "log in" OR "sign in" OR signin OR "magic link" OR link)' : kind === 'link' ? '(verify OR verification OR confirm OR activate OR activation OR validate OR complete OR welcome OR account OR link)' : '(code OR verification OR verify OR passcode OR pin OR "one-time" OR OTP OR confirm OR security)'}`);
// The mailbox of the profile's own address: a browser signed in to several Google accounts opens
// the first one (/u/0) otherwise, where the code never arrives.
const mailUrl = (since, email, kind, round = 0) => `https://mail.google.com/mail/u/0/${/^[^\s@]+@[^\s@]+$/.test(email || '') ? `?authuser=${encodeURIComponent(email)}` : ''}${mailSearch(since, kind, round)}`;
// Code emails already used (a short hash of sender, subject and preview, never the code), so two
// jobs running at once never both take the same email. Kept for this browser session only.
async function usedCodeMails() {return new Set((await chrome.storage.session.get('usedCodeMails')).usedCodeMails || []);}
async function markCodeMailUsed(key) {
  const used = [...await usedCodeMails(), key].slice(-50);
  await chrome.storage.session.set({usedCodeMails: used});
}
async function codeMailKey(row) {
  const bytes = new TextEncoder().encode(`${row.sender}|${row.subject}|${row.preview}|${row.at || ''}`);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}
// Runs inside the Gmail tab: which address this mailbox belongs to (Gmail's title reads
// "Search results - name@example.com - Gmail"), or ''.
function mailAccount() {
  return {email: (document.title.match(/[^\s@]+@[^\s@]+\.[a-z]{2,}/i) || [''])[0].toLowerCase()};
}
async function inMail(tabId, func, args = []) {
  let failed = '';
  const results = await chrome.scripting.executeScript({target: {tabId}, func, args}).catch(error => {failed = error.message;return null;});
  return results?.[0]?.result || (failed ? {seen: `Gmail's page did not answer (${failed.slice(0, 120)})`} : {});
}
// Finds what a site emailed in this browser's own Gmail: a code ({code, sender}) or a
// verification link ({href, sender}), or {reason} when there is none to use. Only mail from
// `since` on is searched, and an email already used by any job is skipped, so a second look
// finds a newer one. The newest message of a conversation is read, never an older (expired) one.
async function findInMail(run, {askedAt = 0, login = false, kind = 'code', since, company = '', email = '', siteHost = '', waitMs = CODE_MAIL_WAIT_MS, step = () => {}}) {
  let tab, last = kind === 'link' ? 'no verification email has arrived' : 'no code email has arrived';
  const deadline = Date.now() + waitMs;
  let searches = 0, unread = 0, listed = null;
  // How often each email was opened without a code being found in it.
  const emptied = new Map();
  // Stop ends the search too: its waits, and what it does in the Gmail tab, are the job's.
  const going = halts.since(run.id);
  const nap = ms => halts.guard(run.id, () => new Promise(resolve => setTimeout(resolve, ms)));
  const backToList = async () => {
    await chrome.tabs.update(tab.id, {url: mailUrl(since, email, login ? 'login' : kind, ++searches)}).catch(() => {});
    // A mailbox that could not be read is loaded afresh.
    if (unread) await chrome.tabs.reload(tab.id).catch(() => {});
    // The list of the search before stays on screen until the new one arrives.
    await nap(1500);
    await waitComplete(tab.id).catch(() => {});
  };
  try {
    tab = await chrome.tabs.create({url: mailUrl(since, email, login ? 'login' : kind), windowId: run.jobTabId ? (await chrome.tabs.get(run.jobTabId)).windowId : undefined, active: false});
    // A tab behind others is slowed down by Chrome and may not be drawn: this one is told it is seen.
    await emulateFocus(tab.id).catch(() => false);
    for (let round = 0; ; round++) {
      going();
      // Back to the search each time: an email opened on the last round would otherwise be
      // reloaded instead of the list.
      if (round) await backToList();
      else await waitComplete(tab.id).catch(() => {});
      if (!round && email) {
        await nap(1500);
        const shown = (await inMail(tab.id, mailAccount)).email;
        if (shown && shown !== email.toLowerCase()) return {reason: `Gmail here is signed in as ${shown}, not ${email}, where the site sends its email`};
      }
      // Gmail draws its list after the page loads.
      let rows = null, seen = '';
      for (let tries = 0; tries < 16 && !rows; tries++) {
        const list = await inMail(tab.id, listMail);
        rows = list.rows || null;
        seen = list.seen || seen;
        if (!rows) await nap(500);
      }
      if (!rows) {
        if (!unread++) step(`Gmail's list could not be read: ${seen || 'the page did not answer'}`);
        last = 'Gmail could not be read in this browser (is it signed in to Gmail?)';
      } else {
        unread = 0;
        last = kind === 'link' ? 'no verification email has arrived' : 'no code email has arrived';
        const used = await usedCodeMails(), keys = new Map();
        for (const row of rows) keys.set(row.index, await codeMailKey(row));
        const fresh = rows.filter(row => !used.has(keys.get(row.index)));
        // What the search showed, whenever that changes: so a mail passed over can be seen later.
        const shows = describeMails(fresh);
        if (shows !== listed) {listed = shows;step(fresh.length ? `Gmail shows ${fresh.length}: ${shows}` : 'Gmail shows no new email yet');}
        if (kind === 'link') {
          // Every conversation whose newest email came after the link was asked for, the closest
          // first; one link is never used by two jobs. After a minute and a half with nothing
          // newer, an email from just before is taken too (a site that does not send twice).
          const lastAt = row => /^[0-9a-f]{15,16}$/i.test(row.lastId || '') ? Number(BigInt('0x' + row.lastId) >> 20n) : 0;
          const settle = !askedAt || Date.now() - askedAt > 90000;
          const picks = pickLinkMails(rows, company, {login, siteHost}).sort((x, y) => askedAt && lastAt(x) && lastAt(y) ? Math.abs(lastAt(x) - askedAt) - Math.abs(lastAt(y) - askedAt) : 0);
          let opened = 0;
          for (const pick of picks) for (let skip = 0; skip < 3; skip++) {
            if (opened++) {await backToList();await nap(1200);}
            const message = await newestMessage(tab.id, pick.index, {askedAt, skip, settle});
            if (message.early) {if (!round) step(`the emails from ${pick.sender || 'the site'} so far are from before the link was asked for`);break;}
            if (message.none) break;
            const href = pickVerifyLink(message.links || [], siteHost, {login});
            const key = href && await codeMailKey({sender: 'link', subject: href, preview: ''});
            if (href && used.has(key)) continue;
            step(href ? `found the email from ${pick.sender || 'the site'}${message.late === undefined ? '' : `, ${message.late} s after the link was asked for`}` : `an email from ${pick.sender || 'the site'} held no link to use ${message.seen ? `: ${message.seen}` : `(${message.messages || 'no'} messages read). Its links: ${describeLinks(message.links) || 'none'}`}`);
            if (href) {await markCodeMailUsed(key);return {href, sender: pick.sender || ''};}
            break;
          }
          if (picks.length) last = 'the verification email holds no link that could be used';
        } else {
          let opened = 0;
          for (const pick of codeMailOrder(fresh, company, siteHost)) {
            const key = keys.get(pick.index);
            if ((emptied.get(key) || 0) >= 2) continue;
            let code = pick.code, message = {};
            if (!code) {
              if (opened++) {await backToList();await nap(1200);}
              message = await newestMessage(tab.id, pick.index);
              const said = `${message.text || ''} ${message.full || ''}`;
              if (pick.known || looksLikeCodeMail(said)) code = mailCode(message.text, message.alone) || mailCode(message.full, message.alone);
            }
            if (code) {step(`found a code email from ${pick.sender || 'the site'}`);await markCodeMailUsed(key);return {code, sender: pick.sender || ''};}
            emptied.set(key, (emptied.get(key) || 0) + 1);
            step(`an email from ${pick.sender || 'the site'} held no readable code${message.seen ? `: ${message.seen}` : ''}`);
            if (pick.known) last = 'the code email holds no code that could be read';
          }
        }
      }
      if (Date.now() + CODE_MAIL_POLL_MS > deadline) return {reason: last};
      await nap(CODE_MAIL_POLL_MS);
    }
  } catch (error) {
    going();
    return {reason: `the mailbox could not be opened (${error.message})`};
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}
// Runs one page tool in every frame of the job page: [{frameId, result}].
async function inFrames(tabId, method, args = []) {return halts.guard(tabId, () => everyFrame(tabId, method, args));}
async function everyFrame(tabId, method, args) {
  const going = halts.since(tabId);
  await chrome.scripting.executeScript({target: {tabId, allFrames: true}, files: ['page-tools.js']}).catch(() => {});
  going();
  return (await chrome.scripting.executeScript({target: {tabId, allFrames: true}, args: [method, args],
    func: (name, values) => {try {return globalThis.ResumeApplyPage[name](...values);} catch (error) {return {error: error.message};}}}).catch(() => []))
    .filter(item => item.result && !item.result.error);
}
// The frame of the job page that asks for a code, with what it says: {frameId, asking, error,
// filled}, or null when no frame asks for one any more.
async function codeAsked(tabId) {
  const asking = (await inFrames(tabId, 'codeState')).find(item => item.result.asking);
  return asking ? {frameId: asking.frameId, ...asking.result} : null;
}
// Types the code into whichever frame of the job page asks for it (Greenhouse forms are often
// embedded in a company's own careers page). A page that ignores a value set from a script (its
// boxes listen to real keys) gets the code typed through the debugger, into that tab alone -
// never through your keyboard or window. Returns {filled, frameId, typed, message}.
async function fillCodeInPage(tabId, code) {
  const results = await inFrames(tabId, 'fillCode', [code]);
  const filled = results.find(item => item.result.filled);
  if (filled) return {filled: true, frameId: filled.frameId};
  const NOT_ASKED = 'This page is not asking for a code now.';
  const asked = results.find(item => item.result.message && item.result.message !== NOT_ASKED);
  if (!asked) return {filled: false, message: NOT_ASKED};
  // Only a page that dropped the value is typed into; a code the page wants in another length
  // would be refused the same way when typed.
  if (!/did not keep|already typed/i.test(asked.result.message) || !(await emulateFocus(tabId))) return {filled: false, message: asked.result.message};
  const focused = await page(tabId, 'focusCode', [], asked.frameId).catch(() => null);
  if (!focused?.focused) return {filled: false, message: asked.result.message};
  await chrome.debugger.sendCommand({tabId}, 'Input.insertText', {text: code}).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 400));
  const state = await page(tabId, 'codeState', [], asked.frameId).catch(() => null);
  return state?.filled ? {filled: true, frameId: asked.frameId, typed: true} : {filled: false, message: asked.result.message};
}
// The job is waiting for a code the site emailed: read it from Gmail, type it, press the page's
// own Verify button, and check the site took it. A code the site refuses (expired, or from an
// older email) is followed by a newer email, and then by the page's "Resend code", once.
// Returns {filled, verified, frameId}: not filled leaves the job waiting for you, as before.
// `since` is when the code was asked for. After a Submit (afterSubmit) the caller clicks Submit
// again itself. The code is never kept or reported: only the steps and who sent it.
async function fillEmailedCode(id, run, {since = Date.now() - 10 * 60000, afterSubmit = false} = {}) {
  const job = await request(jobPath(id)).catch(() => null);
  if (!job?.emailCodes) return {filled: false};
  const say = message => chrome.runtime.sendMessage({event: 'fill-progress', id, message}).catch(() => {});
  const steps = [], step = text => steps.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  const company = job.company || job.resume?.company || '', email = job.profile?.email || '';
  let lookFrom = since, resent = false, refused = false, problem = '';
  say('The site emailed a code. Looking for it in Gmail.');
  for (let attempt = 0; attempt < 3; attempt++) {
    let siteHost = '';try {siteHost = new URL((await chrome.tabs.get(run.jobTabId)).url).hostname;} catch (_) { /* no host */ }
    const found = await findInMail(run, {kind: 'code', since: lookFrom, company, email, siteHost, step, waitMs: attempt ? 90000 : CODE_MAIL_WAIT_MS});
    if (!found.code) {
      step(`no code to use: ${found.reason}`);
      // A refused code and no newer email: ask the site for a new one, once.
      if (refused && !resent) {
        const again = (await inFrames(run.jobTabId, 'resendCode')).find(item => item.result.pressed);
        if (again) {
          resent = true;lookFrom = Date.now() - 30000;
          step(`pressed "${again.result.name}"`);
          say(`Asked the site for a new code ("${again.result.name}").`);
          continue;
        }
      }
      if (!refused) problem = `No emailed code to use: ${found.reason}`;
      break;
    }
    const from = found.sender ? ` from ${found.sender}` : '';
    // The refused code is still in the boxes: cleared first.
    if (refused) await inFrames(run.jobTabId, 'focusCode');
    const typed = await fillCodeInPage(run.jobTabId, found.code);
    if (!typed.filled) {step(`the code could not be typed: ${typed.message}`);problem = `The emailed code${from} could not be entered: ${typed.message}`;break;}
    step(typed.typed ? 'typed the code through the debugger' : 'typed the code');
    if (afterSubmit) {say(`Entered the code${from}.`);return {filled: true, frameId: typed.frameId, steps};}
    // Some pages go on by themselves once the last digit lands; the rest have a Verify button.
    await new Promise(resolve => setTimeout(resolve, 1200));
    let state = await codeAsked(run.jobTabId);
    if (state?.filled && !state.error) {
      const pressed = await page(run.jobTabId, 'submitCode', [], state.frameId).catch(() => null);
      step(pressed?.pressed ? `pressed "${pressed.name}"` : 'no Verify button by the code; waiting for the page');
    }
    for (let wait = 0; wait < 6; wait++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      await waitComplete(run.jobTabId).catch(() => {});
      state = await codeAsked(run.jobTabId);
      if (!state || state.error) break;
    }
    if (!state) {
      step('the site took the code');
      say(`Entered the code${from}; the site took it.`);
      return {filled: true, verified: true, frameId: typed.frameId, steps};
    }
    if (!state.error) {
      step('the page still asks for the code');
      problem = `The page still asks for the code after the one${from} was entered`;
      break;
    }
    refused = true;
    step(`the site refused it: ${state.error}`);
    problem = `The site refused the emailed code${from}: ${state.error}`;
    say(`${problem}. Looking for a newer email.`);
    lookFrom = Date.now() - 5 * 60000;
  }
  problem = problem || 'The emailed code could not be used';
  say(`${problem}. Enter it yourself, and auto-fill carries on.`);
  reportIssue(id, {kind: 'page', stage: 'verification-code', category: 'verification-code', text: problem, detail: {steps}}, run.jobTabId, {frameId: 0, whole: true});
  return {filled: false, steps};
}
// A site that answered a new account with "we sent you an email - verify your account" waits for
// that email's link to be opened. It is opened in a background tab of the job's own window, so
// the site's cookies match, and closed again; then the sign-in is tried once more. Once per
// page. Returns {done, reason}.
// A site that signs you in by a link it emails (join.com): the link is read from this browser's own
// Gmail and opened in the job's tab, which is then signed in and back on the application.
// When the button that makes the site send its link was pressed, by Auto-fill or by you.
const linkAskedAt = run => {const at = Math.max(run.linkAskedAt || 0, run.submitWatch?.at || 0);return Date.now() - at < 15 * 60000 ? at : 0;};
async function useLoginLink(id, run, login = true) {
  const job = await request(jobPath(id)).catch(() => null);
  if (!job?.emailCodes) return {done: false, reason: 'the profile does not let emails be read'};
  const steps = [], step = text => steps.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  let siteHost = '';try {siteHost = new URL((await chrome.tabs.get(run.jobTabId)).url).hostname;} catch (_) { /* no host */ }
  chrome.runtime.sendMessage({event: 'fill-progress', id, message: `The site emailed a ${login ? 'sign-in' : 'verification'} link. Looking for it in Gmail.`}).catch(() => {});
  const found = await findInMail(run, {kind: 'link', login, since: Date.now() - (login ? 15 : 20) * 60000, askedAt: linkAskedAt(run), company: job.company || job.resume?.company || '', email: job.profile?.email || '', siteHost, step});
  if (!found.href) {
    const reason = `No ${login ? 'sign-in' : 'verification'} link to use: ${found.reason}`;
    reportIssue(id, {kind: 'page', stage: 'sign-in', category: 'login-link', text: reason, detail: {steps}}, run.jobTabId, {frameId: 0, whole: true});
    return {done: false, reason};
  }
  const arrive = async () => {
    await new Promise(resolve => setTimeout(resolve, 2500));
    await waitComplete(run.jobTabId).catch(() => {});
    await page(run.jobTabId, 'settled').catch(() => {});
  };
  // A sign-in link leads on to the application: opened in the job's own tab. A verification link
  // is opened in a tab of its own, and the job's page read again; if that page still only waits
  // for the link, the job goes on where the link led.
  if (login) {
    await chrome.tabs.update(run.jobTabId, {url: found.href});
    await arrive();
    return {done: true};
  }
  let landed = '', tab;
  try {
    tab = await chrome.tabs.create({url: found.href, windowId: (await chrome.tabs.get(run.jobTabId)).windowId, active: false});
    await waitComplete(tab.id).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 2500));
    landed = (await chrome.tabs.get(tab.id).catch(() => null))?.url || '';
  } finally {if (tab) await chrome.tabs.remove(tab.id).catch(() => {});}
  await chrome.tabs.reload(run.jobTabId).catch(() => {});
  await arrive();
  if ((await pageBlocker(run))?.kind === 'email-link' && /^https?:/i.test(landed)) {
    await chrome.tabs.update(run.jobTabId, {url: landed});
    await arrive();
  }
  return {done: true};
}
async function useEmailedLink(id, run, reason) {
  const job = await request(jobPath(id)).catch(() => null);
  if (!job?.emailCodes) return {done: false};
  const key = pageKeyOf(run);
  if ((run.linkTried || []).includes(key)) return {done: false};
  await saveRun(id, {linkTried: [...(run.linkTried || []), key].slice(-20)});
  const say = message => chrome.runtime.sendMessage({event: 'fill-progress', id, message}).catch(() => {});
  const steps = [], step = text => steps.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  let siteHost = '';try {siteHost = new URL((await chrome.tabs.get(run.jobTabId)).url).hostname;} catch (_) { /* no host */ }
  say('The site emailed a link to verify the account. Looking for it in Gmail.');
  const found = await findInMail(run, {kind: 'link', since: Date.now() - 20 * 60000, askedAt: linkAskedAt(run), company: job.company || job.resume?.company || '', email: job.profile?.email || '', siteHost, step});
  let problem = '';
  if (!found.href) problem = `No verification link to use: ${found.reason}`;
  else {
    let tab;
    try {
      tab = await chrome.tabs.create({url: found.href, windowId: (await chrome.tabs.get(run.jobTabId)).windowId, active: false});
      await waitComplete(tab.id).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 2500));
      const landed = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => (document.body?.innerText || '').slice(0, 3000)}).then(results => results?.[0]?.result || '').catch(() => '');
      let host = '';try {host = new URL((await chrome.tabs.get(tab.id)).url).hostname;} catch (_) { /* gone */ }
      step(`opened the verification link (landed on ${host || 'an unknown page'})`);
      if (/(?:link|token)[^.]{0,40}(?:expired|invalid|no longer valid|already been used)|(?:expired|invalid)[^.]{0,30}(?:link|token)/i.test(landed)) problem = 'The verification link from the email has expired or was already used';
    } catch (error) {problem = `The verification link could not be opened (${error.message})`;}
    finally {if (tab) await chrome.tabs.remove(tab.id).catch(() => {});}
  }
  if (problem) {
    step(problem);
    say(`${problem}. Open the link in the email yourself, then sign in; auto-fill carries on.`);
    reportIssue(id, {kind: 'page', stage: 'sign-in', category: 'verify-link', text: `${problem} (verification link)`, detail: {steps, siteSaid: reason}}, run.jobTabId, {frameId: 0, whole: true});
    return {done: false, reason: `${problem}. Open the link in the email yourself, then sign in.`};
  }
  say(`Verified the account with the emailed link${found.sender ? ` from ${found.sender}` : ''}. Signing in.`);
  // The job page is read again: after verifying, Workday shows its sign-in page.
  await chrome.tabs.reload(run.jobTabId).catch(() => {});
  await waitComplete(run.jobTabId).catch(() => {});
  await page(run.jobTabId, 'settled').catch(() => {});
  // The sign-in was tried on this page already; this is the one more try the link earns.
  const now = await getRun(id);
  await saveRun(id, {authTried: (now.authTried || []).filter(item => item !== key)});
  const account = await signInToSite(id, await getRun(id));
  if (!account.done) reportIssue(id, {kind: 'page', stage: 'sign-in', category: 'verify-link', text: `Sign-in after opening the verification link failed: ${account.reason || 'the page changed'}`, detail: {steps}}, run.jobTabId, {frameId: 0, whole: true});
  return account;
}
// ---------- A site that wants an account ----------
// Applying as a guest comes first: it leaves no account behind. Where a site insists, an account
// is made with the address and password kept in Resume Manager, and a site that already has one
// is signed in to instead. Tried once for each page: a password a site keeps refusing is a
// locked account waiting to happen, so the second refusal hands the job back with what the site
// said. The password is asked for only here, is never written to the run, and never reaches
// ChatGPT - the questions it answers never include one.
async function signInToSite(id, run) {
  const said = message => chrome.runtime.sendMessage({event:'fill-progress', id, message}).catch(() => {});
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 1200));
    await waitComplete(run.jobTabId).catch(() => {});
    await page(run.jobTabId, 'settled').catch(() => {});
  };
  // The boxes come only once email is chosen (Workday: "Sign in with email"), and the choice can
  // come back after moving between Sign In and Create Account: it is made wherever it shows.
  const revealed = async () => {
    let now = await page_(run, 'authPage');
    for (let i = 0; i < 2 && now?.kind === 'reveal'; i++) {
      const shown = await page_(run, 'fillAuth', [{}]);
      if (!shown?.done) break;
      await settle();
      now = await page_(run, 'authPage');
    }
    return now;
  };
  let page_now = await revealed();
  if (!page_now || page_now.kind === 'reveal') return {done:false};
  // 1. Apply as a guest, wherever the site offers it.
  if (page_now.kind === 'guest') {
    const went = await page_(run, 'fillAuth', [{}]);
    if (went?.done) {said(`Applying as a guest ("${went.clicked}").`);return {done:true};}
    return {done:false};
  }
  const tried = new Set(run.authTried || []);
  const key = pageKeyOf(run);
  // Signed in here once and shown the sign-in page again (SuccessFactors, now and then): one more try.
  const again = tried.has(key) && (run.authOk || []).includes(key) && !(run.authAgain || []).includes(key);
  if (again) await saveRun(id, {authAgain:[...(run.authAgain || []), key]});
  if (tried.has(key) && !again) return {done:false, reason:'This site did not accept the account. Sign in on the page; auto-fill carries on.'};
  let credentials;
  try {credentials = await request(jobPath(id) + '/credentials');}
  catch (error) {
    return {done:false, reason:/No sign-in password/i.test(error.message)
      ? 'This site wants an account, and no password is saved for it. Save one under "Password for job-site accounts" in Resume Manager (Pair a browser), and it signs up by itself.'
      : `This site wants an account: ${error.message}`};
  }
  await saveRun(id, {authTried:[...tried, key]});
  // 2. Make an account. A sign-in page that offers to make one goes there first: an employer's
  //    site seldom has an account for you yet (each Workday employer keeps its own).
  if (page_now.kind === 'signin' && page_now.canSignUp) {
    const moved = await page_(run, 'switchAuth', ['signup']);
    if (moved?.done) {await settle();page_now = await revealed() || page_now;}
  }
  // The country the profile lives in, for a sign-up form that asks it.
  const country = (await request(jobPath(id)).catch(() => null))?.profile?.applicationDetails?.country || '';
  const submit = async () => {
    // Making the account is what sends the link; signing in right after does not.
    if (Date.now() - ((await getRun(id)).linkAskedAt || 0) > 90000) await saveRun(id, {linkAskedAt: Date.now()});
    if (page_now.kind === 'reveal' || (await page_(run, 'authPage'))?.kind === 'reveal') page_now = await revealed() || page_now;
    const done = await page_(run, 'fillAuth', [{...credentials, country}]);
    if (done?.kind === 'reveal') return {done:false, kind:'reveal', message:'the page kept offering "Sign in with email" without showing its boxes'};
    if (!done?.done) return {done:false, kind:page_now.kind, message:done?.message || 'the page changed'};
    // A slow site is given time: up to about ten seconds to move on, or to say what is wrong.
    let refused = '';
    for (let i = 0; i < 8; i++) {
      await settle();
      const after = await page_(run, 'authPage');
      // Gone from the account pages - or on to a code it sent, which has its own step.
      if (!after || after.kind === 'guest') return {done:true, kind:done.kind};
      // The email went in on its own page (iCIMS): the password page after it is filled now,
      // as sign-in or as a new account, whichever the site shows for this email.
      // A long application form that also makes the account (iCIMS's profile form) is not a
      // sign-in page: it is filled as the application, its password boxes included.
      if (done.kind === 'email' && after.kind !== 'email') {
        if ((await page_(run, 'blocker'))?.kind !== 'login') return {done:true, kind:done.kind};
        page_now = after;return submit();
      }
      refused = await page_(run, 'authError') || '';
      if (refused) break;
    }
    return {done:false, kind:done.kind, refused};
  };
  let result = await submit();
  // 3. Sign in - where making the account was refused (most often: it exists already) and the
  //    page offers to sign in instead. One try, so a wrong password never locks the account.
  if (!result.done && result.kind === 'signup' && (page_now.canSignIn || /exist|already|registered|taken|in use|sign in/i.test(result.refused || ''))) {
    const back = await page_(run, 'switchAuth', ['signin']);
    if (back?.done) await settle();
    page_now = await revealed() || page_now;
    if (page_now.kind === 'signin') result = await submit();
  }
  if (result.done) {
    await saveRun(id, {authOk:[...new Set([...((await getRun(id)).authOk || []), key])]});
    said(result.kind === 'signup' ? `Made an account for ${credentials.email} on this site.` : `Signed in as ${credentials.email}.`);
    return {done:true};
  }
  return {done:false, reason:result.refused ? `The site did not accept the account: ${result.refused}` : `The account could not be filled in: ${result.message || 'the page changed'}`};
}
// An emailed code is looked for at most twice on one page of a job: a site that keeps asking
// after a code it took is handed back to you rather than read from Gmail in a loop.
async function codeRound(id, run) {
  const key = pageKeyOf(run), rounds = run.codeRounds?.key === key ? run.codeRounds.n : 0;
  if (rounds >= 2) return false;
  await saveRun(id, {codeRounds: {key, n: rounds + 1}});
  return true;
}
// The page a job stands on now, so a sign-in is tried once per page rather than in a loop.
function pageKeyOf(run) {return String(run.jobTabId || '') + '|' + String(run.autopilot?.page || 0);}
// Runs one of the page tools on the job's own tab, with nothing thrown back at the caller.
async function page_(run, method, args = []) {
  try {return await page(run.jobTabId, method, args);} catch (_) {return null;}
}
// Workday's My Experience: its resume parser's entries are replaced with the jobs the resume shows
// (title, company, location, dates, current job, description) and the schools in the profile
// (school, degree, field of study, years), one entry each, before anything else on the page is
// filled. Only what Workday requires, or already filled in itself, is set: an optional box it
// left empty stays empty, and "I currently work here" always matches the job (it decides whether
// an end date is asked for). Once per page. What could not be set stops the page before Next, so
// wrong history is never sent on.
async function correctExperience(id) {
  let run=await getRun(id);
  const tagged=()=>(run.fields || []).filter(field=>field.experience);
  if(!tagged().length || run.experienceSetOn===pageKeyOf(run))return;
  const job=await request(jobPath(id)).catch(()=>null);
  const lists={work:Array.isArray(job?.experience)?job.experience:[], education:(Array.isArray(job?.profile?.education)?job.profile.education:[]).filter(school=>school && (school.institution || school.degree))};
  if(!lists.work.length && !lists.education.length){await saveRun(id,{experienceSetOn:pageKeyOf(run)});return;}
  const say=message=>chrome.runtime.sendMessage({event:'fill-progress',id,message}).catch(()=>{});
  const frameId=tagged()[0].frameId;
  let recount=false;
  for(const section of ['work','education']) {
    const shown=new Set(tagged().filter(field=>field.experience.section===section).map(field=>field.experience.index)).size;
    if(!shown || !lists[section].length || shown===lists[section].length)continue;
    const made=await page(run.jobTabId,'setHistoryCount',[section,lists[section].length],frameId).catch(()=>null);
    recount=true;
    if(made && made.count!==lists[section].length)say(`${section==='work'?'Work experience':'Education'}: the form has ${made.count} entr${made.count===1?'y':'ies'} and ${section==='work'?'the resume':'the profile'} ${lists[section].length}. Check them on the page.`);
  }
  if(recount) {
    await page(run.jobTabId,'settled',[],frameId).catch(()=>{});
    await scanQuestions(id,{auto:true});
    run=await getRun(id);
  }
  // Paylocity asks for little and shows everything: each entry is given all the resume says of it.
  const paylocity=field=>/(?:^|\.)paylocity\.com$/.test(field.site || '');
  const wanted=field=>field.required || field.answered || field.experience.key==='current' || paylocity(field);
  const answers=experienceAnswers(run.fields.filter(field=>field.experience && wanted(field)),lists.work,lists.education);
  const books=await siteBooksForJob(id);
  const items=answers.map(item=>{const field=run.fields.find(f=>f.id===item.id);return {field,item:{...field,id:field.localId,answer:inSiteWording(books,field,item.answer)}};});
  const failed=[],failedChoices=[];
  for(const frame of [...new Set(items.map(({field})=>field.frameId))]) {
    const group=items.filter(({field})=>field.frameId===frame);
    const results=await page(run.jobTabId,'fill',[group.map(({item})=>item)],frame).catch(error=>group.map(()=>({error:error.message})));
    results.forEach((result,index)=>{
      const field=group[index].field;
      if(result?.error && !(paylocity(field) && !field.required))failed.push({label:`${field.label} (${field.experience.section==='work'?'job':'school'} ${field.experience.index+1})`,error:result.error});
      if(result?.error)failedChoices.push({field,answer:group[index].item.answer});
    });
  }
  await saveRun(id,{experienceSetOn:pageKeyOf(run),...(failedChoices.length?{failedFills:withFailedFills(await getRun(id),failedChoices)}:{})});
  const current=await getRun(id);
  if(failed.length && current.autopilot?.active)await saveRun(id,{autopilot:{...current.autopilot,failed:[...current.autopilot.failed,...failed]}});
  const counted=[lists.work.length && `${lists.work.length} job${lists.work.length===1?'':'s'}`,lists.education.length && `${lists.education.length} school${lists.education.length===1?'':'s'}`].filter(Boolean).join(' and ');
  say(`Work history set from the resume and profile: ${counted}${failed.length?`; ${failed.length} field${failed.length===1?'':'s'} could not be set`:''}.`);
  await page(run.jobTabId,'settled',[],frameId).catch(()=>{});
  await scanQuestions(id,{auto:true});
}
// An application form that makes the account as you apply (iCIMS: Password and Password
// (Re-enter) among the questions): the profile's job-site password, the one every site's
// account uses, goes in. Never sent to ChatGPT, never kept with the job.
async function fillFormPasswords(id) {
  const run=await getRun(id);
  const boxes=(run.fields || []).filter(field=>field.type==='password' && !field.answered);
  if(!boxes.length)return;
  let credentials;
  try {credentials=await request(jobPath(id)+'/credentials');}
  catch(_) {return;}
  let filled=0;
  for(const frameId of new Set(boxes.map(field=>field.frameId)))
    filled+=(await page(run.jobTabId,'fillPasswords',[credentials.password],frameId).catch(()=>null))?.filled || 0;
  if(!filled)return;
  chrome.runtime.sendMessage({event:'fill-progress',id,message:`Password for the ${credentials.email} account filled in (${filled} box${filled===1?'':'es'}).`}).catch(()=>{});
  await scanQuestions(id,{auto:true});
}
// Workday's Phone Number, filled by its own resume reader with "+1": the country code is taken
// off (core.mjs phoneCorrections), since Workday asks for it in its own box and rejects it here.
async function correctPhone(id) {
  const run=await getRun(id);
  const fixes=phoneCorrections(run.fields || []);
  for(const fix of fixes) {
    const field=run.fields.find(item=>item.id===fix.id);
    const results=await page(run.jobTabId,'fill',[[{...field,id:field.localId,answer:fix.answer}]],field.frameId).catch(error=>[{error:error.message}]);
    chrome.runtime.sendMessage({event:'fill-progress',id,message:results[0]?.error?`Phone Number still has its country code: ${results[0].error}`:`Phone Number: country code taken off (${fix.answer}).`}).catch(()=>{});
  }
  if(fixes.length)await scanQuestions(id,{auto:true});
}
// Clicks the posting's Apply button or tab. When it opens the form in a new tab, that tab
// becomes the job's tab, beside its ChatGPT conversation, and the posting tab is closed.
async function reopenWorkday(id,run) {
  const tries=run.flow?.reopens || 0;
  if(tries>=2 || run.resumeReopened>=4)return false;
  if(await page(run.jobTabId,'finalButton').catch(()=>null))return false;
  if((await page(run.jobTabId,'submittedPage').catch(()=>null))?.submitted || await page(run.jobTabId,'alreadyApplied').catch(()=>null))return false;
  const url=(await request(jobPath(id)).catch(()=>null))?.url || '';
  if(!/\.myworkday(?:jobs|site)\.com\//i.test(url))return false;
  await saveRun(id,{resumeReopened:(run.resumeReopened || 0)+1});
  await saveFlow(id,{reopens:tries+1});
  await chrome.tabs.update(run.jobTabId,{url});
  await new Promise(resolve=>setTimeout(resolve,1500));
  await waitComplete(run.jobTabId);
  await page(run.jobTabId,'settled').catch(()=>{});
  await openApplicationForm(id,await getRun(id)).catch(()=>false);
  await flowNewEntry(id);
  return true;
}
async function openApplicationForm(id,run) {
  const all=await chrome.tabs.query({});
  // You already clicked Apply and it opened the form in a new tab: use that tab.
  const yours=all.filter(tab=>tab.openerTabId===run.jobTabId && tab.id!==run.chatTabId && /apply|application|candidate|job|career/i.test(tab.url || tab.pendingUrl || '')).sort((a,b)=>b.id-a.id)[0];
  if(yours) {
    await adoptJobTab(id,run,yours.id);
    const current=await getRun(id);await waitComplete(current.jobTabId);await page(current.jobTabId,'settled').catch(()=>{});
    return true;
  }
  const before=new Set(all.map(tab=>tab.id));
  const startUrl=(await chrome.tabs.get(run.jobTabId)).url;
  // Apply pressed on one page at most three times a run (a window it opens is answered, not
  // reopened): each press of some sites' Apply opens another window over the last.
  const clicks=(await getRun(id)).applyClicks || {};
  if((clicks[startUrl] || 0)>=3)return false;
  await saveRun(id,{applyClicks:{...clicks,[startUrl]:(clicks[startUrl] || 0)+1}});
  // The country picks the residence option of a data-consent step (Jobvite).
  const country=(await request(jobPath(id)).catch(()=>null))?.profile?.applicationDetails?.country || '';
  let opened=await page(run.jobTabId,'openApplication',[country]).catch(()=>null);
  // The posting may sit in an embedded frame (iCIMS shows it in an in_iframe=1 frame): its Apply is looked for there too.
  if(!opened) {
    const frames=await chrome.scripting.executeScript({target:{tabId:run.jobTabId,allFrames:true},func:()=>location.href}).catch(()=>[]);
    for(const frame of frames.filter(item=>item.frameId!==0 && /^https?:/i.test(item.result || ''))) {
      opened=await page(run.jobTabId,'openApplication',[country],frame.frameId).catch(()=>null);
      if(opened)break;
    }
  }
  if(!opened)return false;
  let child=null;
  for(let i=0;i<16 && !child;i++) {
    await new Promise(resolve=>setTimeout(resolve,250));
    child=(await chrome.tabs.query({})).find(tab=>!before.has(tab.id) && tab.openerTabId===run.jobTabId) || null;
    const job=await chrome.tabs.get(run.jobTabId).catch(()=>null);
    if(!child && job && (job.status==='loading' || job.url!==startUrl))break;
  }
  if(child) await adoptJobTab(id,run,child.id);
  else await new Promise(resolve=>setTimeout(resolve,800));
  const current=await getRun(id);
  await waitComplete(current.jobTabId);
  await page(current.jobTabId,'settled').catch(()=>{});
  // The click opened a window over the posting (a consent to agree to first): answered now, not at
  // the next press of Apply, which may never come.
  for(let round=0;round<2;round++) {
    // In the page or in a frame inside it: the site's window may hold the application as a frame.
    const answered=(await inFrames(current.jobTabId,'answerOpenDialog').catch(()=>[])).map(item=>item.result).find(result=>result?.clicked) || null;
    if(!answered?.clicked)break;
    await new Promise(resolve=>setTimeout(resolve,1200));
    await waitComplete(current.jobTabId).catch(()=>{});
    await page(current.jobTabId,'settled').catch(()=>{});
  }
  return true;
}
async function adoptJobTab(id,run,tabId) {
  await waitComplete(tabId).catch(()=>{});
  const layout=await arrangeJob(tabId,run.chatTabId).catch(()=>null);
  const tab=await chrome.tabs.get(tabId);
  await saveRun(id,{jobTabId:tabId,windowId:tab.windowId,ready:false,fields:[],answers:[],...(layout || {})});
  keepLoaded(tabId);
  await chrome.tabs.remove(run.jobTabId).catch(()=>{});
}
const answeredByYou=field=>!!field.answered && !field.preset;
// For each scanned field, whether it holds an answer on the page right now (a site default
// left as it was does not count). A frame whose page changed since the scan is left out;
// its fields keep the state the scan saw.
// What each box shows now, by field id.
async function valuesNow(run) {
  const now=new Map(),fields=run.fields || [];
  for(const frameId of new Set(fields.map(field=>field.frameId))) {
    const result=await page(run.jobTabId,'values',[],frameId).catch(()=>null);
    if(!result || result.scanId!==fields.find(field=>field.frameId===frameId)?.scanId)continue;
    for(const {id,value} of result.values)now.set(`${frameId}:${id}`,value);
  }
  return now;
}
// A site that read the resume into its form (SuccessFactors, Workday) may have put a fact of the
// profile in wrong: a name, email, phone or address that differs from the profile is put right.
const sameFact = (shown, wanted) => {
  const plain = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const a = plain(shown), b = plain(wanted);
  return a === b || /^\d+$/.test(a) && /^\d+$/.test(b) && a.slice(-10) === b.slice(-10);
};
async function filledNow(run) {
  const now=new Map(),fields=run.fields || [];
  for(const frameId of new Set(fields.map(field=>field.frameId))) {
    const result=await page(run.jobTabId,'values',[],frameId).catch(()=>null);
    if(!result || result.scanId!==fields.find(field=>field.frameId===frameId)?.scanId)continue;
    for(const {id,value,preset} of result.values)now.set(`${frameId}:${id}`,!preset && value!=null && value!=='' && value!==false && !(Array.isArray(value) && !value.length));
  }
  return now;
}
// The last page, complete. "Auto-click Submit" on (Resume Manager, Auto apply page): Submit is
// clicked and the tab watched for the site's confirmation, which moves the job to Done.
// Off, or no Submit button found: it stops here for you to submit.
async function lastPage(id,run,frameId) {
  await recordPage(id,run);
  const job=await request(jobPath(id)).catch(()=>null);
  if(!job?.autoSubmit) {
    // Everything is done but the click that sends it: the tab is brought forward with Submit
    // in view and marked, so pressing it is all that is left.
    const shown=(await inFrames(run.jobTabId,'showSubmit').catch(()=>[])).find(item=>item.result?.shown);
    if(shown) {
      await chrome.tabs.update(run.jobTabId,{active:true}).catch(()=>{});
      const tab=await chrome.tabs.get(run.jobTabId).catch(()=>null);
      if(tab?.windowId!=null)await chrome.windows.update(tab.windowId,{focused:true}).catch(()=>{});
      return finishAutoFill(id,{closing:`Everything is filled. Click "${shown.result.shown}" (marked on the page) to send it; the job moves to Done once the site confirms.`});
    }
    return finishAutoFill(id);
  }
  const clicked=await page(run.jobTabId,'clickSubmit',[],frameId).catch(()=>null);
  if(!clicked)return finishAutoFill(id,{noButton:true,closing:'Auto-click Submit is on, but no Submit or Apply button was found on this page. Check the form, then submit it yourself.'});
  const before=Array.isArray(clicked.before)?clicked.before.map(String):[];
  await submitAttempt(id,run,clicked.clicked,before,{auto:true,url:clicked.url || ''});
  return finishAutoFill(id,{submitted:clicked.clicked,closing:`Clicked "${clicked.clicked}". Confirming the application went through; the job moves to Done once it is confirmed, otherwise it is left for you to finish.`});
}
async function finishAutoFill(id,{stuck='',submitted=null,noButton=false,closing='This is the last page Auto-fill can reach. Check the form, then click Submit yourself.'}={}) {
  const run=await getRun(id),autopilot=run.autopilot || {filled:0,failed:[],note:''};
  const recalled=currentAnswers(run);
  const blankFields=answerableQuestions(run.fields || []).filter(field=>!field.manualOnly && !fillOnlyRequired(field) && !(linkKind(field) && !field.required) && !answeredByYou(field) && (recalled.answers.find(item=>item.id===field.id)?.answer ?? '')==='');
  const manualFields=(run.fields || []).filter(field=>field.manualOnly);
  const blank=blankFields.map(field=>field.label);
  const manual=manualFields.map(field=>field.noQuestionText?`${field.label} (its question text could not be read)`:field.reference?`Reference: ${field.label}`:field.label);
  // Only optional boxes left empty (a cover letter, a personal website, GPA): nothing there
  // needs you, whether or not Submit was clicked.
  const optionalOnly=[...blankFields,...manualFields].every(field=>!field.required);
  const parts=[`Auto-fill finished: ${autopilot.filled} field${autopilot.filled===1?'':'s'} filled.`];
  if(autopilot.note)parts.push(autopilot.note);
  // Next could not be pressed: never reported as a filled form ready to submit.
  if(stuck)parts.push(stuck);
  const blocking=blockingFailures(autopilot.failed),optionalFailed=autopilot.failed.filter(item=>!blocking.includes(item));
  if(blocking.length)parts.push(`Needs attention: ${blocking.map(item=>`${item.label || 'Unknown field'} (${item.error})`).join('; ')}.`);
  if(optionalFailed.length)parts.push(`Optional, left empty: ${optionalFailed.map(item=>item.label || 'Unknown field').join('; ')}.`);
  if(blank.length)parts.push(`No answer available: ${blank.join('; ')}.`);
  if(manual.length)parts.push(`Complete yourself: ${manual.join('; ')}.`);
  parts.push(closing);
  // Kept so the app shows how Auto-fill ended until the next run.
  // Nothing read and nothing filled: no application form was reached, so it is never called filled.
  const noForm=!submitted && !autopilot.filled && !(run.fields || []).length;
  const gone=noForm?await page(run.jobTabId,'postingGone').catch(()=>null):null;
  // A reason already given says more than this one.
  if(noForm && (gone || !autopilot.note))parts.splice(parts.length-1,0,gone?`This job posting no longer exists (the site says "${gone}"). Mark it failed.`:'No application questions were found on this page. Open the application form (its Apply button), then click Auto-fill again.');
  if(noForm && !/already applied/.test(autopilot.note || ''))reportIssue(id,{kind:'page',stage:'form',category:gone?'posting-gone':'no-form',text:gone?`This job posting no longer exists (the site says "${gone}").`:'No application questions were found on this page.'},run.jobTabId,{frameId:0});
  // Questions were read, but none was answered, by this or already: the form is not filled, so it
  // is never called that (SmartRecruiters, 12-16: only its photo box had been seen).
  const untouched=!submitted && !noForm && !autopilot.filled && !(run.resumeUploadedFields || []).length && !(run.fields || []).some(field=>field.answered);
  if(untouched) {
    parts.splice(parts.length-1,0,'Nothing on this form was filled: its questions could not be read. Fill it yourself.');
    reportIssue(id,{kind:'page',stage:'form',category:'no-form',text:'The page was read, but nothing on it was filled.'},run.jobTabId,{frameId:0,whole:true});
  } else if(noButton && !noForm)parts.splice(parts.length-1,0,'No Submit or Apply button was found on this page. Check the form, then submit it yourself.');
  const needsYou=noForm || !!stuck || untouched || noButton || !!autopilot.note || blockingFailures(autopilot.failed).length>0 || (blank.length>0 || manual.length>0) && !optionalOnly;
  // Questions left with no answer, or for you, are logged with their own blocks of the page, so a
  // question read wrong (a section title taken for one) can be seen later.
  const gaps=[...blankFields.map(field=>[field,'No answer available']),...manualFields.map(field=>[field,'Left for you to complete'])];
  if(gaps.length && !optionalOnly && !noForm)reportIssue(id,{kind:'field',stage:'finish',category:'field-fill',text:gaps.map(([field,why])=>`${field.label}: ${why}`).join('; ').slice(0,1500),
    fields:gaps.slice(0,20).map(([field,why])=>fieldSnapshot(field,{error:why}))},run.jobTabId,{fields:gaps.map(([field])=>field)});
  // What you then do on the page is recorded, so a page Auto-fill could not finish can be learned from.
  if(needsYou && !submitted)startHumanTrace(id,`Auto-fill stopped: ${parts.slice(1,-1).join(' ').slice(0,300)}`).catch(()=>{});
  await saveRun(id,{autopilot:null,autoSummary:{text:needsYou?'Needs you: '+parts.slice(1,-1).join(' '):submitted?`Form filled and "${submitted}" clicked. Confirming the submission.`:'Form filled. Check it, then submit it yourself.',needsYou}});
  return {message:parts.join(' '),done:true};
}
// ---------- Full auto: the whole application from one click ----------
// Opens the pages, reads the JD, has ChatGPT write the resume, exports it, then Auto-fills the
// application page by page. It clicks Submit only when "Auto-click Submit" is on. It is run by the
// step runner below: no fixed route, one small step at a time, chosen from what the job sees.
const FULL_AUTO_MIN_JD = 200;
// Many sites draw the description by script a few seconds after the page loads, so the page is
// read again for a while before the JD counts as missing. The first retries come quickly and only
// a page that keeps us waiting is given the long gaps.
const FULL_AUTO_JD_TRIES = 8, FULL_AUTO_JD_WAIT_MS = 2500;
const jdRetryWait = (attempt, waitMs) => Math.min(waitMs, Math.round(600 * 1.6 ** (attempt - 1)));
const FULL_AUTO_STEP = {pages:'Job', resume:'Resume', questions:'Questions'};
async function startFullAuto(id) {
  const job = await request(jobPath(id));
  if (['completed','unlinked'].includes(job.status)) throw new Error('This application has already ended.');
  // Already being worked (or its Submit being checked): starting again would go back over pages
  // it has done, even a confirmation page.
  const current = (await runs())[id];
  if (current?.submitWatch) return {message:'Submit was already clicked: checking whether the site took the application.'};
  if (current?.fullAuto?.active || current?.autopilot?.active && !current.autopilot.waiting) return {message:'Full auto is already running on this job.'};
  await saveRun(id,{fullAuto:{active:true,stage:'pages',startedAt:Date.now()},fullAutoBlocker:null,autoSummary:null,flow:newFlow({fullAuto:true})});
  flowKick(id);
  return {message:'Full auto started. Each step it takes is listed in the job\'s Steps.'};
}
async function stopFullAuto(id,stage,reason,{failed=false,review=false}={}) {
  await saveRun(id,{fullAuto:null,fullAutoBlocker:{stage,message:reason,failed,review,at:Date.now()}});
  if(!review)startHumanTrace(id,`Full auto stopped at ${FULL_AUTO_STEP[stage] || stage}: ${reason}`).catch(()=>{});
  // Stopped on the job page (its description not read, a page that would not load): the whole
  // page is kept, since the description is not in the form.
  if(!review){const run=await getRun(id).catch(()=>null);reportIssue(id,{kind:'page',stage,text:reason,detail:{failed}},run?.jobTabId,{frameId:stage==='pages'?0:formFrame(run),whole:stage==='pages'});}
  return {message:`Full auto stopped at ${FULL_AUTO_STEP[stage]}: ${reason} Finish this step yourself, or fix it and click Full auto again to carry on.`,blocked:stage};
}
async function startAutoFill(id) {
  await saveRun(id,{autoSummary:null,afterSubmitPage:0,loginLinkTried:0,autopilot:{active:true,round:0,filled:0,failed:[],attempted:[],note:'',page:1,pageFailures:0,previousPage:null,waiting:null},flow:newFlow()});
  flowKick(id);
  return {message:'Auto-fill started. Each step it takes is listed in the job\'s Steps.'};
}

// ---------- The step runner: one queue, small steps, chosen as it goes ----------
// Every job's work is cut into small steps (read the JD, send the prompt, scan a page, fill what is
// known, click Next...). A step does its short piece of work and ends: none of them sits waiting
// for ChatGPT or for a page. Jobs ready for a step wait in one queue; the runner takes them in
// turn, so many jobs interleave and one slow job never holds up another.
//   see:    observeFlow reads the job's situation (its pages, ChatGPT, its own state)
//   decide: decideNext (core.mjs) picks the step that fits what it sees - there is no fixed route
//   do:     the step runs (FLOW_STEPS)
//   record: the step, why it was chosen and how long it took go to the job's Steps in the app
// Then the job goes back in the queue, or is scheduled for later (a page still drawing, a retry),
// or rests until its event comes: ChatGPT's reply finished, the prompt left the tab, the job page
// loaded, the heartbeat. Steps that share Chrome's processes or the app take a limited slot
// (FLOW_LIMITS); the rest run freely.
const flowQueue = [];
const flowRunning = new Set();
const flowTimers = new Map();
const flowSlots = {page:0, export:0};
const slotWaiters = new Set();
const flowTold = new Map();
// What each running job is doing right now, and when a paused job is due: for the Queue panel.
const flowCurrent = new Map(), flowDue = new Map();
// The queue as it is now, sent to the app when it changes (a little after, so a burst of changes
// is one report), and on the heartbeat so the app knows it is still current.
let runnerTimer = null;
function reportRunner() {
  clearTimeout(runnerTimer);
  runnerTimer = setTimeout(async () => {
    try {
      const all = await runs();
      const running = [...flowRunning].map(id => ({id, ...(flowCurrent.get(id) || {step:'look', name:'Looking at the job', since:Date.now()})}));
      const later = [...flowTimers.keys()].map(id => ({id, at:flowDue.get(id) || 0, step:all[id]?.flow?.dueStep || '', name:FLOW_STEP_NAMES[all[id]?.flow?.dueStep] || 'Try again'}));
      const busy = id => flowRunning.has(id) || flowQueue.includes(id) || flowTimers.has(id) || slotWaiters.has(id);
      const resting = Object.entries(all).filter(([id, run]) => (run?.fullAuto?.active || run?.autopilot?.active || run?.submitWatch) && !busy(id))
        .map(([id, run]) => ({id, for:run.autopilot?.waiting ? 'you' : run.flow?.waitingFor || 'next look', why:run.autopilot?.waitingText || ''}));
      await request('/v1/runner',{running, queued:flowQueue.filter(id => !flowRunning.has(id)), later, slot:[...slotWaiters], resting, slots:{...flowSlots}, limits:FLOW_LIMITS});
    } catch (_) { /* the app may be closed: the next change reports again */ }
  }, 400);
}
// The same step on the same page with nothing changing: a loop, not progress.
// A step that failed is tried again after these gaps before the job is handed to you.
const FLOW_RETRY_MS = [1500, 4000, 9000];
const FLOW_STEP_NAMES = {openTabs:'Open the job pages', readJd:'Read the job description', jdMissing:'Job description not found',
  checkPosting:'Check the posting is open', sendResume:'Send the resume prompt', prefetchForm:'Open the application form',
  exportResume:'Export the resume', reviewStop:'Stop for your review', startFill:'Start the application',
  openLoginLink:'Open the emailed link', acceptConsent:'Accept the consent notice', checkErrors:'Look for what the page says is wrong', chooseEmail:'Have the code sent by email', askMethod:'Ask ChatGPT how to fill a box', enterCode:'Enter the emailed code', signIn:'Sign in', waitForYou:'Hand the page to you', resumeAfterYou:'Carry on after you',
  scan:'Read the page', noQuestions:'No questions on the page', stepDidNotMove:'Next did not move', upload:'Upload the resume', correct:"Check the site's own entries",
  fillKnown:'Fill known answers', askQuestions:'Ask ChatGPT', askRequired:'Ask ChatGPT again', advance:'Next page or Submit', finish:'Finish'};
const FLOW_STAGE = {openTabs:'pages'};
const FLOW_WAIT_TEXT = {'chatgpt-resume':'Resume prompt sent. Full auto carries on when ChatGPT finishes.',
  'chatgpt-answers':'Waiting for ChatGPT to answer the questions. Auto-fill carries on when it replies.'};
// How many times one page's refused or missing answers are fixed before the job is handed to you.
const FIX_ROUNDS = 2;
// How often this page was already fixed. Counted for the page itself, not only for this arrival on
// it: a Next that leads back to the same questions is the same page, or the rounds would never run out.
function fixRoundsOf(run) {
  const flow = run.flow || {}, rounds = flow.errorRounds;
  return rounds && (rounds.entry === flow.entry || !!rounds.page && rounds.page === pageSignature(run.fields || [])) ? rounds.n : 0;
}
function newFlow({fullAuto = false} = {}) {return {entry:1, startedAt:Date.now(), fullAuto, attempts:{}, errors:{}, log:[]};}
async function saveFlow(id, patch) {
  const run = (await runs())[id];
  if (!run) return;
  await saveRun(id,{flow:{...(run.flow || newFlow()), ...patch}});
}
// A new arrival on a page (the run starts, Next moved on, a sign-in or code got through, you
// finished what it needed): the page is read afresh and checked again.
async function flowNewEntry(id) {
  const run = (await runs())[id];
  const flow = run?.flow || newFlow();
  await saveFlow(id,{entry:(flow.entry || 0) + 1, scanned:null, drawTries:0, moveTries:0, corrected:null, uploadStopped:null});
}
// Puts a job in the queue for its next step (now, or after `delay` ms).
function flowKick(id, delay = 0) {
  reportRunner();
  if (delay > 0) {
    clearTimeout(flowTimers.get(id));
    flowDue.set(id, Date.now() + delay);
    flowTimers.set(id, setTimeout(() => {flowTimers.delete(id);flowDue.delete(id);flowKick(id);}, delay));
    return;
  }
  if (!flowQueue.includes(id)) flowQueue.push(id);
  setTimeout(flowPump, 0);
}
function flowPump() {
  for (let i = 0; i < flowQueue.length; i++) {
    const id = flowQueue[i];
    // One step at a time per job: it stays queued and runs when its step ends.
    if (flowRunning.has(id)) continue;
    flowQueue.splice(i--, 1);
    flowRunning.add(id);
    reportRunner();
    flowStep(id).catch(() => {}).finally(() => {flowRunning.delete(id);flowCurrent.delete(id);reportRunner();setTimeout(flowPump, 0);});
  }
}
function flowDrop(id) {
  const at = flowQueue.indexOf(id);
  if (at >= 0) flowQueue.splice(at, 1);
  clearTimeout(flowTimers.get(id));flowTimers.delete(id);flowDue.delete(id);
  slotWaiters.delete(id);
  reportRunner();
}
function releaseSlot(kind) {
  flowSlots[kind]--;
  for (const id of slotWaiters) {slotWaiters.delete(id);flowKick(id);}
}
// The job's situation, for decideNext: only what the next decision needs is read from the pages.
async function observeFlow(id) {
  const run = (await runs())[id] || await recoverRun(id).catch(() => null);
  const mode = run?.fullAuto?.active ? 'full' : run?.autopilot?.active ? 'fill' : run?.submitWatch ? 'submit' : null;
  const flow = run?.flow || newFlow();
  const s = {mode, entry:flow.entry || 0};
  if (!mode) return {s, run, flow};
  const job = await request(jobPath(id));
  s.ended = ['completed','unlinked'].includes(job.status);
  if (mode === 'submit') return {s:{...s, pageKey:'submit', submitChecks:run.submitWatch.checks || 0, checkMs:SUBMIT_CHECK_MS}, run, flow, job};
  if (mode === 'full') {
    let tabsOpen = true;
    try {await chrome.tabs.get(run.jobTabId);await chrome.tabs.get(run.chatTabId);} catch (_) {tabsOpen = false;}
    const jdTries = flow.jdTries || 0;
    Object.assign(s, {tabsOpen, exported:!!job.files, pendingResume:!!run.pendingResumeResponse, reviewResume:!!job.fullAutoReviewResume,
      resumeWaiting:run.responseMonitor?.kind === 'resume' && run.responseMonitor.status === 'waiting',
      jdOk:String(job.jd || '').trim().length >= FULL_AUTO_MIN_JD || String(flow.posting?.description || '').trim().length >= FULL_AUTO_MIN_JD,
      jdTries, jdMaxTries:FULL_AUTO_JD_TRIES, jdRetryMs:jdTries ? jdRetryWait(jdTries, FULL_AUTO_JD_WAIT_MS) : 0,
      postingChecked:!!flow.postingChecked, resumeSent:!!flow.resumeSent && run.responseMonitor?.kind === 'resume' && run.responseMonitor.status !== 'error' && run.responseMonitor.status !== 'cancelled',
      prefetched:!!flow.prefetched || (run.fields || []).length > 0, pageKey:'resume'});
    return {s, run, flow, job};
  }
  const autopilot = run.autopilot, pageKey = pageKeyOf(run);
  s.pageKey = pageKey;
  s.answersWaiting = ['answers','method'].includes(run.responseMonitor?.kind) && run.responseMonitor.status === 'waiting';
  if (s.answersWaiting) return {s, run, flow, job};
  s.waitingOnYou = autopilot.waiting || null;
  s.blocker = await pageBlocker(run);
  if (s.waitingOnYou) return {s, run, flow, job};
  s.codeRoundsLeft = !(run.codeRounds?.key === pageKey && run.codeRounds.n >= 2) && flow.codeGaveUp !== `${pageKey}#${flow.entry}`;
  s.linkTried = (run.loginLinkTried || 0) >= 1;
  s.signInTried = flow.signIn === `${pageKey}#${flow.entry}`;
  s.consentTries = flow.consentTries || 0;
  s.channelTried = flow.channelTried === `${pageKey}#${flow.entry}`;
  if (s.blocker && s.blocker.kind !== 'captcha') return {s, run, flow, job};
  s.scanned = flow.scanned === flow.entry;
  // Workday's Review step: a page of the form with no questions, moved on from by its Submit.
  // A SmartRecruiters page with no questions but its own Next or Submit is moved on from too.
  s.reviewStep = /\.myworkday(?:jobs|site)\.com\//i.test((await chrome.tabs.get(run.jobTabId).catch(() => null))?.url || '')
    || !(run.fields || []).length && await page(run.jobTabId,'smartFooter').catch(() => false) === true
    // Past the first page, a step with nothing to answer and a Next of its own (CareFirst's
    // application, in a frame of the site's window: the work history it read, then Next).
    // Or one inside a frame of the site's window, where only an application lives.
    || !(run.fields || []).length && (await inFrames(run.jobTabId,'hasNextStep').catch(() => [])).some(item => item.result === true && ((autopilot.page || 1) > 1 || item.frameId !== 0));
  if (!s.scanned) return {s, run, flow, job};
  const fields = run.fields || [];
  Object.assign(s, {fieldsCount:fields.length, drawTries:flow.drawTries || 0, moveTries:flow.moveTries || 0,
    samePage:!!autopilot.previousPage && autopilot.previousPage === pageSignature(fields), errorsChecked:fixRoundsOf(run) >= FIX_ROUNDS, fixFirst:flow.fixFirst === flow.entry,
    uploadDue:flow.uploadStopped !== flow.entry && !!uploadTarget(run), // History boxes drawn after that check (Paylocity reads the resume late) are checked as well.
    corrected:flow.corrected === flow.entry && !(run.experienceSetOn !== pageKeyOf(run) && fields.some(field => field.experience && /(?:^|\.)paylocity\.com$/.test(field.site || ''))),
    round:autopilot.round, maxRounds:AUTO_ROUNDS, requiredRetried:autopilot.requiredRetry === pageKey, page:autopilot.page, maxPages:AUTO_PAGES});
  if (!s.fieldsCount && s.drawTries < FLOW_DRAW_TRIES || s.samePage || s.uploadDue || !s.corrected) return {s, run, flow, job};
  const plan = await fillPlan(run);
  Object.assign(s, {requested:plan.requested.length, unasked:plan.unasked.length, blankRequired:plan.blankRequired.length, methodDue:flow.methodAsked === flow.entry ? 0 : methodTargets(run).length});
  // The questions the next step is about: the same step for other questions is progress, not a loop.
  const about = new Set([...plan.requested.map(item => item.id), ...plan.unasked, ...plan.blankRequired.map(field => field.id)]);
  s.about = fields.filter(field => about.has(field.id)).map(outcomeKey);
  return {s, run, flow, job, plan};
}
// What is left to put on this page: answers already known (filled without ChatGPT), questions
// ChatGPT has not been asked, and required ones it left blank. A field that already holds an
// answer (typed by you, or filled earlier) is left as it is; a site default you have not changed
// does not count. Read from the page now, so what you typed meanwhile counts too.
async function fillPlan(run) {
  const autopilot = run.autopilot, recalled = currentAnswers(run);
  const filled = await filledNow(run), hasValue = field => filled.has(field.id) ? filled.get(field.id) : answeredByYou(field);
  const unasked = recalled.unasked.filter(fieldId => {const field = (run.fields || []).find(item => item.id === fieldId);return !field || !hasValue(field) && !fillOnlyRequired(field);});
  const attempted = new Set(autopilot.attempted), again = new Set(run.flow?.refill || []);
  const actual = await valuesNow(run), facts = new Set(run.fixedIds || []);
  const wrongFact = field => facts.has(field.id) && ['text','email','tel','textarea'].includes(field.type) && actual.has(field.id) && actual.get(field.id) != null && actual.get(field.id) !== ''
    && typeof recalled.answers.find(item => item.id === field.id)?.answer === 'string' && !sameFact(actual.get(field.id), recalled.answers.find(item => item.id === field.id).answer);
  const due = field => again.has(field.id) || !attempted.has(`${field.pageUrl}|${outcomeKey(field)}`) && (!hasValue(field) || wrongFact(field)) && !fillOnlyRequired(field);
  const requested = answerableQuestions(run.fields).filter(field => !field.manualOnly && field.type !== 'file' && due(field))
    .map(field => ({id:field.id, answer:recalled.answers.find(item => item.id === field.id)?.answer})).filter(item => item.answer != null && item.answer !== '');
  // Required questions ChatGPT left blank (null): the page cannot move on without them. They are
  // asked once more on this page, marked required.
  const blankRequired = answerableQuestions(run.fields || []).filter(field => field.required && !field.manualOnly && field.type !== 'file' && !hasValue(field) && !fillOnlyRequired(field)
    && (recalled.answers.find(item => item.id === field.id)?.answer ?? null) === null && (run.askedIds || []).includes(field.id));
  return {requested, unasked, blankRequired};
}
// The resume box to upload to next on this page, if any. The site's "autofill with resume" box
// comes first: the site reads it and usually attaches it. A box already holding a resume (yours
// or the site's) is left alone, and none is uploaded to twice - unless a newly exported resume
// replaces the old one.
function uploadTarget(run) {
  const flow = run.flow || {}, replaced = !!run.resumeReplaced;
  const already = new Set(run.resumeUploadedFields || []);
  const thisEntry = (flow.uploaded || []).filter(key => key.startsWith(`${flow.entry}|`)).map(key => key.slice(String(flow.entry).length + 1));
  if (thisEntry.length >= 2) return null;
  const boxes = (run.fields || []).filter(field => field.type === 'file' && field.resumeUpload && !field.manualOnly);
  return [...boxes.filter(field => field.autofill), ...boxes.filter(field => !field.autofill)]
    .find(field => {const key = uploadKey(field);return !thisEntry.includes(key) && (replaced || !field.answered && !already.has(key));}) || null;
}
const settle = outcome => ({settled:outcome});
const FLOW_STEPS = {
  // ----- the resume -----
  openTabs: async id => {
    await openTabs(id,{checkReady:false});
    await requireReady(await getRun(id));
  },
  readJd: async id => {
    const flow = (await getRun(id)).flow || {};
    let best = flow.posting || null, note = '';
    try {
      const {job, message} = await command({action:'extract',id});
      // The page is the application form and its posting was not found: reading it again will
      // not turn it into a JD.
      if (job?.applicationForm && !best) throw Object.assign(new Error(message), {final:true});
      if (job?.botCheck) note = "the site's bot check is still on the page: reading it again shortly";
      // The site's server did not answer (504 Gateway Timeout): the page is loaded again for the next read.
      else if (job?.serverDown) {
        note = 'The job site is not answering right now (it shows "' + job.serverDown + '"). Try this job again later.';
        const tabId = (await getRun(id)).jobTabId;
        if (Number.isInteger(tabId)) {await new Promise(resolve => setTimeout(resolve, 4000));await chrome.tabs.reload(tabId).catch(() => {});await waitComplete(tabId).catch(() => {});}
      }
      else if (!String(job?.description || '').trim()) note = message || '';
      if (String(job?.description || '').trim().length > String(best?.description || '').trim().length) best = {title:String(job.title || ''), description:String(job.description || '')};
    } catch (error) {
      // Site access is a real blocker; a page still loading is worth another try.
      if (error.final || /Grant access/.test(error.message || '')) throw Object.assign(error, {final:true});
      note = error.message || String(error);
    }
    await saveFlow(id,{posting:best, jdTries:(flow.jdTries || 0) + 1, jdError:note});
    return {note:note || (best ? `${String(best.description).trim().length} characters` : 'nothing yet')};
  },
  jdMissing: async id => {
    const run = await getRun(id);
    const description = String(run.flow?.posting?.description || '').trim();
    // A posting the site says is gone is not a page that failed to read.
    const gone = await page(run.jobTabId,'postingGone').catch(() => null);
    return settle(await stopFullAuto(id,'resume',gone ? `This job posting no longer exists (the site says "${gone}"). Mark it failed.`
      : description ? 'The job description read from the page looks incomplete.' : run.flow?.jdError || 'No job description was found on the page.'));
  },
  // A posting that shows its description but takes no applications any more (a closed or filled
  // banner) gets no resume: nothing is spent on a job that cannot be applied to.
  checkPosting: async id => {
    const closed = await page((await getRun(id)).jobTabId,'postingClosed').catch(() => null);
    if (closed) return settle(await stopFullAuto(id,'resume',`This job posting no longer exists or is closed (the site says "${closed}"). Mark it failed.`));
    const applied = await page((await getRun(id)).jobTabId,'alreadyApplied').catch(() => null);
    if (applied) return settle(await stopFullAuto(id,'resume',`You already applied to this job (the site says "${applied}"). No resume was written for it.`));
    await saveFlow(id,{postingChecked:true});
  },
  sendResume: async id => {
    const run = await getRun(id), job = await request(jobPath(id));
    // A JD you already reviewed is kept; otherwise the one read from the page.
    const posting = String(job.jd || '').trim().length >= FULL_AUTO_MIN_JD ? {title:job.title || '', description:job.jd} : run.flow?.posting;
    // No company is needed here: ChatGPT names it in the resume JSON, or it stays blank.
    await command({action:'sendResume',id,job:{company:'',title:String(posting?.title || '').trim(),description:String(posting?.description || '').trim()}});
    await saveFlow(id,{resumeSent:Date.now()});
    const receipt = (await getRun(id)).resumeReceipt || {};
    const timing = receipt.sendMs ? ` in ${(receipt.sendMs / 1000).toFixed(1)} s` : '';
    const parts = receipt.phases ? Object.entries({'message box':receipt.phases.messageBox, insert:receipt.phases.insert, 'Send button':receipt.phases.sendButton, confirm:receipt.phases.confirm})
      .filter(([, ms]) => Number.isFinite(ms)).map(([name, ms]) => `${name} ${(ms / 1000).toFixed(1)} s`).join(', ') : '';
    const detail = parts ? ` (${parts}${receipt.phases?.method ? `; prompt ${receipt.phases.method}` : ''})` : '';
    return {note:(receipt.confirmedBy === 'request' ? `sent${timing}, confirmed by ChatGPT's request` : receipt.confirmedBy === 'page' ? `sent${timing}, confirmed on the page`
      : receipt.sendUnconfirmed ? `inserted${timing}; sending not confirmed - press Send in ChatGPT if it has not gone` : `sent${timing}`) + detail};
  },
  // The reply takes a minute or more: the application form is opened and read meanwhile.
  prefetchForm: async id => {
    const run = await getRun(id);
    if (!(run.fields || []).length) await scanQuestions(id,{auto:true,quietStatus:true}).catch(() => {});
    await saveFlow(id,{prefetched:true});
    return {note:`${((await getRun(id)).fields || []).length} fields read`};
  },
  exportResume: async id => {
    const run = await getRun(id);
    const stopped = await exportPendingResume(id,run.pendingResumeResponse);
    if (stopped) return settle(stopped);
  },
  // "Review resume in Full auto" (Resume Manager, Auto apply page) stops here for you.
  reviewStop: async id => {
    const run = await getRun(id);
    return settle(await stopFullAuto(id,'resume',`Review the resume ChatGPT wrote, then confirm it. Full auto carries on after you confirm.${run.pendingResumeMatched ? '' : " (Its reply could not be matched to this job's request for certain.)"}`,{review:true}));
  },
  startFill: async id => {
    await saveRun(id,{fullAuto:null,autoSummary:null,autopilot:{active:true,round:0,filled:0,failed:[],attempted:[],note:'',page:1,pageFailures:0,previousPage:null,waiting:null}});
    await flowNewEntry(id);
    return {note:'Resume ready'};
  },
  // ----- the application, page by page -----
  // A code the site emailed is read in this browser's own Gmail and typed in, so the job carries
  // on instead of waiting for you (see fillEmailedCode).
  // The site asks where to send a code: email, so it can be read from Gmail. Tried once per page;
  // a page that keeps asking is handed to you.
  // A consent or privacy notice over the form: agreed to, and the page read again.
  acceptConsent: async id => {
    const run = await getRun(id);
    await saveFlow(id,{consentTries:(run.flow?.consentTries || 0) + 1});
    const done = (await inFrames(run.jobTabId,'acceptPolicy')).find(item => item.result.accepted || item.result.button);
    await page(run.jobTabId,'settled').catch(() => {});
    await saveFlow(id,{scanned:null, drawTries:0});
    return {note:done?.result.accepted ? `"${done.result.button}" clicked` : done?.result.message || 'the notice did not close'};
  },
  chooseEmail: async id => {
    const run = await getRun(id), key = `${pageKeyOf(run)}#${run.flow?.entry}`, askedAt = Date.now();
    await saveFlow(id,{channelTried:key});
    const chosen = (await inFrames(run.jobTabId,'chooseCodeEmail')).find(item => item.result.picked);
    if (!chosen) return {note:'the email choice could not be made'};
    await saveFlow(id,{codeAskedAt:askedAt});
    const {name, sent, button} = chosen.result;
    chrome.runtime.sendMessage({event:'fill-progress', id, message:sent ? `Chose "${name}" for the code${button ? ` and clicked "${button}"` : ''}.` : `Chose "${name}" for the code.`}).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 1500));
    await page(run.jobTabId,'settled').catch(() => {});
    await saveFlow(id,{scanned:null});
    return {note:sent ? `email chosen${button ? `, "${button}" clicked` : ''}` : 'email chosen, no send button'};
  },
  enterCode: async id => {
    const run = await getRun(id), key = `${pageKeyOf(run)}#${run.flow?.entry}`;
    if (!(await codeRound(id,run))) {await saveFlow(id,{codeGaveUp:key});return {note:'no code rounds left on this page'};}
    // Where this job asked for the code itself, only mail from then on counts.
    const askedAt = run.flow?.codeAskedAt || 0;
    const result = await fillEmailedCode(id,run,Date.now() - askedAt < 10 * 60000 ? {since:askedAt} : {});
    if (!result?.filled) {await saveFlow(id,{codeGaveUp:key});return {note:result?.reason || 'no code entered'};}
    await page(run.jobTabId,'settled').catch(() => {});
    await flowNewEntry(id);
    return {note:'code entered'};
  },
  // A site that wants an account: as a guest where it offers one, otherwise with the account
  // Resume Manager keeps for this profile (see signInToSite), or the link the site emailed.
  signIn: async (id, s) => {
    const run = await getRun(id), key = `${pageKeyOf(run)}#${run.flow?.entry}`;
    let account = await signInToSite(id,run);
    if (!account.done && asksForEmailLink(`${account.reason || ''} ${s.blocker?.message || ''}`)) account = {...account, ...await useEmailedLink(id,await getRun(id),account.reason || s.blocker?.message)};
    if (account.done) {
      await waitComplete(run.jobTabId).catch(() => {});
      await page(run.jobTabId,'settled').catch(() => {});
      await flowNewEntry(id);
      return {note:'signed in'};
    }
    if (account.reason) reportIssue(id,{kind:'page',stage:'sign-in',category:'sign-in',text:account.reason},run.jobTabId,{frameId:0,whole:true});
    await saveFlow(id,{signIn:key, signInReason:account.reason || ''});
    return {note:account.reason || 'not signed in'};
  },
  // A CAPTCHA, a sign-in it could not do, a page only you can finish: the job waits for you and
  // carries on by itself once the page no longer needs you (the heartbeat and page loads look).
  openLoginLink: async (id, s) => {
    const run = await getRun(id);
    // Once for this job: a second link would only replace the first.
    await saveRun(id,{loginLinkTried:(run.loginLinkTried || 0) + 1});
    const used = await useLoginLink(id,run,s.blocker?.link !== 'verify');
    if (!used.done) return {note:used.reason};
    await flowNewEntry(id);
    return {note:s.blocker?.link === 'verify' ? 'verification link opened' : 'sign-in link opened'};
  },
  waitForYou: async (id, s) => {
    const run = await getRun(id), autopilot = run.autopilot;
    startHumanTrace(id, `Waiting for you: ${s.blocker?.message || ''}`).catch(() => {});
    const message = s.blocker.kind === 'login' && s.signInTried && run.flow?.signInReason ? run.flow.signInReason : s.blocker.message;
    await saveRun(id,{autopilot:{...autopilot,waiting:s.blocker.kind,waitingText:message}});
    if (autopilot.filled) await recordPage(id,run);
    // What was answered before stopping, so the card says the page is done but for this.
    const done = s.blocker.kind === 'captcha' && autopilot.filled ? ` ${autopilot.filled} field${autopilot.filled === 1 ? '' : 's'} on this page ${autopilot.filled === 1 ? 'is' : 'are'} filled; only the CAPTCHA is left.` : '';
    return settle({message:message + done, waiting:true});
  },
  noQuestions: async (id, s, decision) => {
    const run = await getRun(id), flow = run.flow || {};
    // The page after the application went in (a thank-you page, Workday's completed task): the
    // job was submitted, and is moved to Done rather than failed for having no questions.
    const done = await page(run.jobTabId,'submittedPage').catch(() => null);
    const applied = await page(run.jobTabId,'alreadyApplied').catch(() => null);
    // The same words on a job none of whose pages were ever filled here are about an earlier
    // application: never recorded as this one's, with a resume that was not sent.
    const filled = run.autopilot?.filled || (await request(jobPath(id)).catch(() => null))?.record?.pages;
    if (!filled && (applied || done?.submitted && done.said)) {
      await flowGiveUp(id, s, decision, `You already applied to this job (the site says "${applied || done.said}"). Nothing was sent this time.`);
      return {note:'stopped: the site says you already applied'};
    }
    if (applied || done?.submitted) {
      await saveRun(id,{autopilot:null});
      const said = done?.said || applied;
      await onSubmitSucceeded(id,{clicked:'Submit'},{confirmation:said || 'the confirmation page'});
      return settle({message:`This application was already submitted (${said ? `the site says "${said}"` : 'the site shows its confirmation page'}). Moved to Done.`});
    }
    // A consent window or a consent page in a frame stands before the form: answered first.
    const gate = (await inFrames(run.jobTabId,'answerOpenDialog').catch(() => [])).map(item => item.result).find(result => result?.clicked);
    if (gate) {await new Promise(resolve => setTimeout(resolve,1500));await flowNewEntry(id);return {note:`answered the window before the form ("${gate.clicked}")`};}
    // The form may still be behind an Apply or Start button: tried once more (twice per job).
    if ((flow.openTries || 0) < 2) {
      await saveFlow(id,{openTries:(flow.openTries || 0) + 1});
      if (await openApplicationForm(id,run).catch(() => false)) {await flowNewEntry(id);return {note:'clicked Apply again: reading the form it opened'};}
    }
    await flowGiveUp(id, s, decision, 'No application questions were found on this page. Open the application form (its Apply button), then click Auto-fill again.');
    return {note:'stopped: nothing on this page was clicked'};
  },
  resumeAfterYou: async (id, s, decision) => {
    const run = await getRun(id);
    await saveRun(id,{autopilot:{...run.autopilot,waiting:null,waitingText:null}});
    await page(run.jobTabId,'settled').catch(() => {});
    // You solved the CAPTCHA and submitted as well: the page is already the confirmation.
    if (run.autopilot?.filled && (await page(run.jobTabId,'submittedPage').catch(() => null))?.submitted) return FLOW_STEPS.noQuestions(id, s, decision);
    await flowNewEntry(id);
  },
  // Reads the page's questions. Called again (after a pause) while a page is still being drawn -
  // Workday after Apply, after signing in, between steps - or has not given way after Next.
  scan: async (id, s, decision) => {
    const before = await getRun(id);
    if (decision.after) {
      await waitComplete(before.jobTabId).catch(() => {});
      await page(before.jobTabId,'settled').catch(() => {});
    }
    // Folded sections opened first, so their questions are read too.
    const opened = await page(before.jobTabId,'expandSections').catch(() => null);
    if (opened?.clicked) {await new Promise(resolve => setTimeout(resolve,1500));await page(before.jobTabId,'settled').catch(() => {});}
    await scanQuestions(id,{auto:true});
    const run = await getRun(id), fields = run.fields || [], flow = run.flow || {};
    const same = !!run.autopilot?.previousPage && run.autopilot.previousPage === pageSignature(fields);
    if (run.autopilot && run.autopilot.previousPage && !same) await saveRun(id,{autopilot:{...run.autopilot,previousPage:null}});
    await saveFlow(id,{scanned:flow.entry, drawTries:fields.length ? 0 : (flow.drawTries || 0) + 1, moveTries:same ? (flow.moveTries || 0) + 1 : 0});
    return {note:`${fields.length} fields`};
  },
  stepDidNotMove: async id => {
    const current = await getRun(id);
    const gaps = (current.fields || []).filter(field => field.required && !field.answered);
    reportIssue(id,{kind:'page',stage:'next',category:'step-did-not-move',text:'Clicked Next, but the form did not move on.',fields:gaps.map(field => fieldSnapshot(field))},current.jobTabId,{fields:gaps,frameId:formFrame(current)});
    const said = (current.flow?.pageErrors || []).slice(0, 3).map(text => `"${text}"`).join('; ');
    await saveRun(id,{autopilot:{...current.autopilot,note:`Clicked Next, but the form did not move on.${said ? ` The page says: ${said}.` : ''} Check the errors it shows.`}});
    return settle(await finishAutoFill(id,{closing:'Fix those, then click Auto-fill again.'}));
  },
  // Boxes the usual fill could not put their answer into: a plan this site already taught is
  // tried first; the rest go to ChatGPT with their markup, and its steps are carried out when it
  // replies (applyMethodPlans). Once per page.
  askMethod: async id => {
    const run = await getRun(id), flow = run.flow || {};
    await saveFlow(id,{methodAsked:flow.entry});
    const host = (() => {try {return new URL(run.fields?.[0]?.pageUrl || '').host;} catch (_) {return '';}})();
    const known = await rememberedMethods(), left = [];
    let reused = 0;
    for (const target of methodTargets(run)) {
      const saved = known[methodKey(host,target.field)];
      if (saved && (await tryMethod(id,target.field,saved.steps,target.answer)).ok) {reused++;await clearFailure(id,target.field.label);continue;}
      left.push(target);
    }
    const items = [];
    for (const target of left) {
      const shown = await page(run.jobTabId,'fieldMarkup',[target.field.localId],target.field.frameId).catch(() => null);
      if (shown?.markup) items.push({id:`m${items.length + 1}`, fieldId:target.field.id, label:target.field.label, answer:target.answer, markup:shown.markup, key:methodKey(host,target.field)});
    }
    if (!items.length) return {note:reused ? `filled ${reused} with a way this site taught before` : 'nothing to ask: the boxes could not be read'};
    const receipt = await chat(run.chatTabId,'send',methodPrompt(items),(await getRun(id)).answerReceipt);
    await saveRun(id,{answerReceipt:receipt, methodItems:items.map(({markup, ...item}) => item)});
    await startResponseMonitor(id,'method',receipt);
    chrome.runtime.sendMessage({event:'fill-progress', id, message:`Asking ChatGPT how to fill: ${items.map(item => item.label).join(', ')}.`}).catch(() => {});
    return {note:`${reused ? `filled ${reused} the way this site taught before; ` : ''}asked ChatGPT how to fill ${items.length}`};
  },
  // Next did not move the page. What the page says is wrong (its error messages, the boxes it marks
  // invalid) is read. Boxes it names that have an answer are filled again, once per page; the
  // messages are kept, so a stop says in the site's own words what it wants.
  checkErrors: async id => {
    // Read again first: the page may have changed under the answers, and its error marks are new.
    await scanQuestions(id,{auto:true}).catch(() => {});
    const run = await getRun(id), fields = run.fields || [], flow = run.flow || {};
    const reports = [];
    for (const frameId of new Set([0, formFrame(run)])) reports.push(await page(run.jobTabId,'pageReport',[],frameId).catch(() => null));
    const errors = [...new Set(reports.flatMap(report => report?.errors || []))].slice(0, 8);
    const plain = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const invalid = new Set(reports.flatMap(report => report?.invalidFields || []).map(plain));
    // Each question the page marks as wrong, empty or in the wrong form, with its own words.
    const problems = new Map();
    for (const frameId of new Set([0, formFrame(run)])) for (const item of (await page(run.jobTabId,'fieldProblems',[],frameId).catch(() => null)) || []) problems.set(`${frameId}:${item.id}`, item);
    // A box an error message names, or one marked invalid, that the scan of boxes missed.
    for (const field of fields) {
      const label = plain(field.label);
      if (problems.has(field.id) || !label) continue;
      const said = errors.find(text => complaintAbout(text, field.label));
      if (invalid.has(label) || said) problems.set(field.id, {id:field.id, label:field.label, error:said || 'The page marks this answer as invalid.', empty:!field.answered});
    }
    // An optional link box the page refuses, with no link of yours for it ("N/A" put there earlier):
    // emptied, so it no longer holds the page back.
    const cleared = [];
    for (const field of fields) if (problems.has(field.id) && !field.required && linkKind(field)
      && (currentAnswers(run).answers.find(item => item.id === field.id)?.answer ?? null) === null
      && await page(run.jobTabId,'clearLink',[field.localId],field.frameId).catch(() => false)) {cleared.push(field.label);problems.delete(field.id);}
    const recalled = currentAnswers(run), known = field => (value => value != null && value !== '' && !(Array.isArray(value) && !value.length))(recalled.answers.find(item => item.id === field.id)?.answer);
    const fixed = new Set(run.fixedIds || []);
    // A phone number refused for its format: written another way at once.
    const phone = fields.find(field => problems.has(field.id) && isPhoneField(field) && !problems.get(field.id).empty);
    if (phone && await refillPhone(id, run, [{id:phone.id}])) problems.delete(phone.id);
    const targets = fields.filter(field => problems.has(field.id) && field.type !== 'file' && !field.manualOnly);
    const round = fixRoundsOf(run);
    // The first round: an answer that is known but never stuck (the box is empty) is filled again.
    // Anything else (refused, in the wrong form, or with no answer yet) is asked again, with the
    // page's reason. Profile facts (name, email, phone) are never asked: filled again only.
    const refill = targets.filter(field => fixed.has(field.id) || round === 0 && problems.get(field.id).empty && known(field));
    const ask = targets.filter(field => !refill.includes(field));
    await saveFlow(id,{errorsChecked:flow.entry, errorRounds:{entry:flow.entry, page:pageSignature(fields), n:round + 1}, fixFirst:null, moveTries:0, pageErrors:errors, refill:[...refill, ...ask].map(field => field.id), errorRetry:pageSignature(fields)});
    // Next is clicked again once these are fixed: the page is no longer taken as not having moved.
    // It is still the page it was, so it keeps its number.
    const stayed = !!run.autopilot.previousPage && run.autopilot.previousPage === pageSignature(fields);
    await saveRun(id,{autopilot:{...run.autopilot, previousPage:null, page:stayed ? Math.max(1, run.autopilot.page - 1) : run.autopilot.page}});
    let asked = 0, askError = '';
    if (ask.length) {
      try {asked = (await askQuestions(id,await getRun(id),ask.map(field => field.id),{retried:true, problems:Object.fromEntries(ask.map(field => [field.id, problems.get(field.id)]))})).count;}
      catch (error) {askError = error.message;}
    }
    const said = errors.length ? `the page says: ${errors.slice(0, 3).map(text => `"${text}"`).join('; ')}` : 'no error message on the page';
    const named = targets.slice(0, 5).map(field => `${field.label} (${problems.get(field.id).error})`).join('; ');
    if (targets.length) chrome.runtime.sendMessage({event:'fill-progress', id, message:`Next did not go through. Fixing: ${named}.`}).catch(() => {});
    return {note:`${said}${cleared.length ? `; emptied: ${cleared.join(', ')}` : ''}${targets.length ? `; to fix: ${named}` : ''}${refill.length ? `; filling ${refill.length} again` : ''}${asked ? `; asked ChatGPT again for ${asked}` : ''}${askError ? `; not asked: ${askError}` : ''}`};
  },
  // Submit was clicked (by Auto-fill, or by you): one look at whether the site took it. Called
  // again every few seconds until it is confirmed, the site asks for a code, or the wait runs out.
  confirmSubmit: async (id, s) => {
    const outcome = await submitCheck(id);
    if (outcome.done) return settle({message:outcome.message || ''});
    // Listed once when it starts and once when it ends, not at every look in between.
    return s.submitChecks ? {quiet:true} : {note:'not confirmed yet: looking again every few seconds'};
  },
  upload: async id => {
    let run = await getRun(id);
    const target = uploadTarget(run);
    if (!target) return {};
    const job = await request(jobPath(id));
    let note = 'Resume not uploaded: generate and export it first.';
    if (job.files?.docx || job.files?.pdf) try {
      const what = await uploadResumeField(id,run,target);
      // Says which resume went into which box, so the right one can be checked at a glance.
      chrome.runtime.sendMessage({event:'fill-progress',id,message:`Uploaded ${what} to "${target.label}".`}).catch(() => {});
      await scanQuestions(id,{auto:true});
      note = '';
    } catch (error) {note = `Resume not uploaded: ${error.message}`;}
    run = await getRun(id);
    const flow = run.flow || {};
    await saveRun(id,{autopilot:{...run.autopilot,note},flow:{...flow,uploaded:[...(flow.uploaded || []),`${flow.entry}|${uploadKey(target)}`],...(note ? {uploadStopped:flow.entry} : {})}});
    return {note:note || `to "${target.label}"`};
  },
  correct: async id => {
    const tabId = (await getRun(id)).jobTabId;
    // A date the site calls invalid while its boxes read right (Workday kept an earlier entry).
    const dated = await inFrames(tabId,'redoInvalidDates').catch(() => []);
    const redone = dated.reduce((sum, one) => sum + (one.result.redone || 0), 0);
    if (redone) chrome.runtime.sendMessage({event:'fill-progress',id,message:`Entered ${redone === 1 ? 'a date' : `${redone} dates`} again that the site called invalid.`}).catch(()=>{});
    // A "you must read and accept" notice linked from the form: opened and accepted.
    const consent = (await inFrames(tabId,'openRequiredConsent').catch(() => [])).find(one => one.result.opened);
    if (consent) chrome.runtime.sendMessage({event:'fill-progress',id,message:consent.result.accepted ? `Opened "${consent.result.link}" and accepted it ("${consent.result.button}").` : `Opened "${consent.result.link}", but its notice could not be accepted: accept it on the page.`}).catch(()=>{});
    await correctExperience(id);
    await correctPhone(id);
    await fillFormPasswords(id);
    await saveFlow(id,{corrected:(await getRun(id)).flow?.entry});
  },
  // Answers already known (profile, saved site answers, earlier replies) are filled first,
  // without waiting for ChatGPT. Questions they reveal are then asked together with the rest.
  fillKnown: async id => {
    const run = await getRun(id);
    const {requested} = await fillPlan(run);
    if (!requested.length) return {};
    await request(jobPath(id) + '/status',{status:'answers-reviewed'});
    const results = await fillFields(id,run,requested);
    if ((run.flow?.refill || []).length) await saveFlow(id,{refill:[]});
    const outcome = await settleFill(id,await getRun(id),results);
    return {note:outcome.message};
  },
  askQuestions: async id => {
    const run = await getRun(id);
    const {unasked} = await fillPlan(run);
    await saveRun(id,{autopilot:{...run.autopilot,round:run.autopilot.round + 1}});
    const {count} = await askQuestions(id,await getRun(id),unasked);
    return {note:`${count} question${count === 1 ? '' : 's'}`};
  },
  askRequired: async id => {
    const run = await getRun(id);
    const {blankRequired} = await fillPlan(run);
    await saveRun(id,{autopilot:{...run.autopilot,round:run.autopilot.round + 1,requiredRetry:pageKeyOf(run)}});
    const {count} = await askQuestions(id,await getRun(id),blankRequired.map(field => field.id));
    return {note:`${count} required question${count === 1 ? '' : 's'} it left blank`};
  },
  // Moves on only when this page is complete, so a form is never pushed past a gap.
  advance: async id => {
    const run = await getRun(id), autopilot = run.autopilot;
    const fields = run.fields || [];
    // A required text/choice/manual field left empty, or a required resume not uploaded, is a hard
    // stop: the form is not ready to send. Optional gaps and notes are soft.
    const requiredGap = fields.some(field => field.required && !field.answered && (field.type !== 'file' || field.manualOnly));
    // A resume this run uploaded and saw the site accept counts as there, even where the site
    // empties the file box afterwards and shows the file elsewhere (Workday).
    const uploadedHere = new Set(run.resumeUploadedFields || []);
    const resumeMissing = fields.some(field => field.required && field.type === 'file' && field.resumeUpload && !field.answered && !uploadedHere.has(uploadKey(field)));
    const hardStop = requiredGap || resumeMissing;
    // Only a failure on a required question stops the page; optional ones are left and logged.
    const needsYou = hardStop || !!autopilot.note || blockingFailures(autopilot.failed.slice(autopilot.pageFailures || 0)).length > 0;
    const counts = new Map();for (const field of fields) counts.set(field.frameId,(counts.get(field.frameId) || 0) + 1);
    // A step with no questions (Workday's Review) is still moved on from, or submitted.
    // With no questions, the frame that holds the way on (an application in a frame of the site's window).
    const frameId = fields.length ? [...counts].sort((a, b) => b[1] - a[1])[0][0] : ((await inFrames(run.jobTabId,'hasNextStep').catch(() => [])).find(item => item.result === true)?.frameId ?? 0);
    // Workday checks every step itself when its step button is clicked and stays on the step,
    // showing what is missing. So its steps are always moved on from: a gap shows up as the step
    // not moving. Elsewhere a page with a gap stops here, since another site could take it on
    // half-finished.
    // SmartRecruiters checks each page the same way and shows what is missing.
    const workday = fields.some(field => ['workday','smartrecruiters'].includes(field.site)) || /\.myworkday(?:jobs|site)\.com\//i.test((await chrome.tabs.get(run.jobTabId).catch(() => null))?.url || '');
    // A required box still empty after ChatGPT was asked for it: Next is clicked anyway, so the
    // page itself says what it is missing (and that is fixed), instead of stopping here unasked.
    const tryAnyway = requiredGap && !resumeMissing && autopilot.requiredRetry === pageKeyOf(run) && fixRoundsOf(run) < FIX_ROUNDS;
    // This page's answers are kept with the job before it is left (the Done card shows them).
    // A step with a Next of its own is moved on from even with an answer that did not go in: the
    // site then says what it is missing, which is fixed (checkErrors), and the job stops only if it
    // still holds. Never the last page: Submit is clicked only on a page with nothing required missing.
    const goOn = needsYou && !workday && !tryAnyway && (fixRoundsOf(run) < FIX_ROUNDS) && !!(await page(run.jobTabId,'hasNextStep',[],frameId).catch(() => false));
    if (!needsYou || workday || tryAnyway || goOn) await recordPage(id,run);
    const clickedAt = Date.now();
    let moved = (!needsYou || workday || tryAnyway || goOn) && await page(run.jobTabId,'clickNext',[],frameId).catch(() => null);
    // Next greyed out (ADP keeps it off until the page is complete, a resume upload included):
    // given a few seconds to come on, and never taken for the last page.
    // Up to a minute where Next was clicked just before: a slow site is still working on that click.
    const wasOff = !!moved?.disabled, working = Date.now() - (run.linkAskedAt || 0) < 90000;
    for (let tries = 0; moved?.disabled && tries < (working ? 75 : 8); tries++) {
      await new Promise(resolve => setTimeout(resolve,800));
      moved = await page(run.jobTabId,'clickNext',[],frameId).catch(() => null);
    }
    // Greyed out only while the site worked on the click before, and gone with the page since
    // (join.com sending its sign-in link): the new page is read.
    if (wasOff && !moved && (pageKeyOf(await getRun(id)) !== pageKeyOf(run) || await page(run.jobTabId,'nextButtonGone',[],frameId).catch(() => true))) {
      await page(run.jobTabId,'settled').catch(() => {});
      await flowNewEntry(id);
      return {note:'the page moved on by itself'};
    }
    if (moved && !moved.disabled) await saveRun(id,{linkAskedAt:wasOff ? Date.now() - 1000 : clickedAt});
    // Still greyed out: what the page still wants is looked for and fixed, twice at most.
    const rounds = fixRoundsOf(run);
    if (moved?.disabled && rounds < FIX_ROUNDS) {await saveFlow(id,{fixFirst:run.flow?.entry});return {note:`"${moved.name}" is greyed out: looking for what the page still needs`};}
    if (moved?.disabled) return settle(await finishAutoFill(id,{stuck:`"${moved.name}" stayed greyed out${working ? ' after it was clicked: the site may be slow' : ''}. Finish this page, then click Auto-fill again.`, closing:`"${moved.name}" stays greyed out: the page still needs something it marks as required (often the resume upload or an answer the page did not take). Finish it on the page, then click Auto-fill again to continue.`}));
    // Workday showing no form at all: it went to Candidate Home or the careers page after signing
    // in, or opened the form blank. The application is opened again from its posting, twice at most.
    if (!moved && !fields.length && workday && await reopenWorkday(id,run)) return {note:'the site left the application: opened it again'};
    if (!moved) {
      if (needsYou) {
        // Auto-click Submit on, nothing required missing (only optional items or notes remain),
        // and this page has a final button: submit it rather than stopping.
        const job = await request(jobPath(id)).catch(() => null);
        if (job?.autoSubmit && !hardStop && await page(run.jobTabId,'finalButton',[],frameId).catch(() => null)) return settle(await lastPage(id,run,frameId));
        return settle(await finishAutoFill(id,{closing:'Stopped before Next. Finish those items, then click Auto-fill again to continue.'}));
      }
      return settle(await lastPage(id,run,frameId));
    }
    await saveRun(id,{autopilot:{...autopilot,round:0,attempted:[],page:autopilot.page + 1,pageFailures:autopilot.failed.length,previousPage:pageSignature(fields)}});
    await new Promise(resolve => setTimeout(resolve,400));
    await waitComplete(run.jobTabId);
    await page(run.jobTabId,'settled').catch(() => {});
    await flowNewEntry(id);
    return {note:`on to page ${autopilot.page + 1}`};
  },
  // The page limit: the application is not finished, and the job never says it is.
  finish: async id => {
    const run = await getRun(id);
    await saveRun(id,{autopilot:{...run.autopilot,note:`Stopped after ${AUTO_PAGES} pages without reaching the end of the application.`}});
    return settle(await finishAutoFill(id,{closing:'Check the page, then click Auto-fill again to continue.'}));
  },
};
// Tells the job's Resume Apply window what happened, once per change.
function flowTell(id, message) {
  if (!message || flowTold.get(id) === message) return;
  flowTold.set(id, message);
  chrome.runtime.sendMessage({event:'fill-progress',id,message}).catch(() => {});
}
// Each step, why it was chosen and how long it took: kept with the job (its Steps in the app, and
// the issue log's state) so where the time went can be seen.
async function flowRecord(id, entry) {
  const run = (await runs())[id];
  if (run) await saveRun(id,{flow:{...(run.flow || newFlow()), log:[...((run.flow || {}).log || []), entry].slice(-60)}});
  request(jobPath(id) + '/step', entry).catch(() => {});
}
// One step for one job: see, decide, do, record. Then the job goes back in the queue, is
// scheduled for later, or rests until its event.
async function flowStep(id) {
  // A step you started yourself (a button in its window) finishes first.
  if (halts.has(id)) return;
  if (locks.has(id)) {flowKick(id, 500);return;}
  locks.add(id);
  let seen = null, decision = null;
  const startedAt = Date.now();
  try {
    seen = await observeFlow(id);
    decision = decideNext(seen.s);
    if (decision.stop) {flowTold.delete(id);return;}
    if (decision.wait) {
      flowTell(id, decision.wait === 'you' ? decision.why : FLOW_WAIT_TEXT[decision.wait] || decision.why);
      if (seen.flow.waitingFor !== decision.wait) {
        await saveFlow(id,{waitingFor:decision.wait});
        flowRecord(id,{at:Date.now(), step:'wait', name:'Waiting', why:decision.why, ms:Date.now() - startedAt});
      }
      return;
    }
    const kind = FLOW_STEP_KIND[decision.step];
    if (kind && flowSlots[kind] >= FLOW_LIMITS[kind]) {slotWaiters.add(id);return;}
    // A page still drawing is given a moment before it is read again; nothing waits meanwhile.
    if (decision.after && !(seen.flow.dueStep === decision.step && seen.flow.dueAt <= Date.now())) {
      await saveFlow(id,{dueStep:decision.step, dueAt:Date.now() + decision.after});
      flowKick(id, decision.after);
      return;
    }
    // The same step on the same page again and again with nothing changing is a loop.
    const tried = seen.flow.attempts || {}, {key, total} = flowTryKeys(decision.step, seen.s);
    const tries = (tried[key] || 0) + 1, totalTries = (tried[total] || 0) + 1;
    if (!['scan','readJd','confirmSubmit'].includes(decision.step) && (tries > FLOW_SAME_STEP_LIMIT || totalTries > FLOW_STEP_LIMIT)) {
      await flowGiveUp(id, seen.s, decision, `It kept repeating "${FLOW_STEP_NAMES[decision.step] || decision.step}" on this page with nothing changing.`);
      return;
    }
    const attempts = Object.fromEntries(Object.entries(seen.flow.attempts || {}).filter(([name]) => name.endsWith(`|${seen.s.entry || 0}`)));
    await saveFlow(id,{attempts:{...attempts, [key]:tries, [total]:totalTries}, dueStep:null, dueAt:0, waitingFor:null});
    flowCurrent.set(id,{step:decision.step, name:FLOW_STEP_NAMES[decision.step] || decision.step, why:decision.why, since:Date.now()});
    reportRunner();
    if (kind) flowSlots[kind]++;
    let result;
    try {result = await FLOW_STEPS[decision.step](id, seen.s, decision) || {};}
    finally {if (kind) releaseSlot(kind);}
    const errors = (await runs())[id]?.flow?.errors || {};
    if (errors[decision.step]) await saveFlow(id,{errors:{...errors, [decision.step]:0}});
    if (!result.quiet) await flowRecord(id,{at:startedAt, step:decision.step, name:FLOW_STEP_NAMES[decision.step] || decision.step, why:decision.why, ms:Date.now() - startedAt, ...(result.note ? {note:String(result.note).slice(0, 300)} : {}), ...(result.phases ? {phases:result.phases} : {})});
    if (result.settled) {flowTell(id, result.settled.message);return;}
    flowKick(id);
  } catch (error) {
    await flowFailed(id, seen?.s, decision, error, startedAt).catch(() => {});
  } finally {locks.delete(id);rememberFlow(id).catch(() => {});}
}
// A step that failed is tried again after a growing gap; one that cannot work (site access, an
// ended job, ChatGPT signed out) or keeps failing hands the job to you with the reason.
const FLOW_FINAL = /Grant access|already ended|not open|no longer on chatgpt|signed out|Unknown command|cannot be typed in/i;
async function flowFailed(id, s, decision, error, startedAt) {
  if (halts.has(id) || isStopped(error)) return;
  const message = error?.message || String(error);
  const step = decision?.step || 'observe';
  const run = (await runs())[id];
  if (!run || !(run.fullAuto?.active || run.autopilot?.active)) return;
  const errors = run.flow?.errors || {}, count = errors[step] || 0;
  flowRecord(id,{at:startedAt, step, name:FLOW_STEP_NAMES[step] || step, why:decision?.why || '', ms:Date.now() - startedAt, error:message.slice(0, 300)});
  if (!error?.final && !FLOW_FINAL.test(message) && count < FLOW_RETRY_MS.length) {
    // The form changed after it was read: the same stale reading would fail again, so it is read afresh.
    const stale = /scan questions again|scan and review again|rescan/i.test(message);
    await saveFlow(id,{errors:{...errors, [step]:count + 1}, ...(stale ? {scanned:null} : {})});
    flowKick(id, FLOW_RETRY_MS[count]);
    return;
  }
  await flowGiveUp(id, s, decision, message);
}
async function flowGiveUp(id, s, decision, reason) {
  const run = (await runs())[id];
  if (!run) return;
  let outcome;
  if (run.fullAuto?.active) outcome = await stopFullAuto(id, FLOW_STAGE[decision?.step] || 'resume', reason);
  else if (run.autopilot?.active) {
    // Inside Full auto the application stops as Full auto at Questions, as it always did.
    if (run.flow?.fullAuto) {await saveRun(id,{autopilot:null});outcome = await stopFullAuto(id,'questions',reason);}
    else {
      await saveRun(id,{autopilot:{...run.autopilot,note:reason}});
      outcome = await finishAutoFill(id,{closing:'Finish this page yourself, or click Auto-fill again.'});
    }
  }
  else if (run.submitWatch) {
    await saveRun(id,{submitWatch:null,autoSummary:{text:`Needs you: the submission could not be checked (${reason}). Check the page.`,needsYou:true}});
    outcome = {message:`The submission could not be checked: ${reason}`};
  }
  if (outcome) flowTell(id, outcome.message);
}
// Every job that is running and not resting on ChatGPT is looked at again: one whose page you
// finished (a CAPTCHA, a sign-in) carries on, and a job the extension was restarted in the
// middle of picks up where it was.
async function flowHeartbeat() {
  await restoreFlows().catch(() => {});
  reportRunner();
  for (const [id, run] of Object.entries(await runs())) {
    if (!(run?.fullAuto?.active || run?.autopilot?.active || run?.submitWatch)) continue;
    if (flowRunning.has(id) || flowQueue.includes(id) || flowTimers.has(id) || slotWaiters.has(id)) continue;
    flowKick(id);
  }
}
// ---------- Carrying on after Chrome or the extension restarts ----------
// A job's run lives in session storage, which Chrome empties when it restarts or the extension is
// reloaded. So each running job's state (what Full auto or Auto-fill was doing, what it was waiting
// for, and the addresses of its job page and its ChatGPT conversation) is also kept in local
// storage after every step, and dropped once the job stops. After a restart the job's tabs are
// found again by those addresses (a ChatGPT conversation's address belongs to that job alone), or
// its windows are reopened, and it carries on from its step.
const FLOW_KEEP = ['fullAuto','autopilot','flow','responseMonitor','resumeReceipt','answerReceipt','pendingResumeResponse','pendingResumeUrl','pendingResumeMatched','submitWatch','codeRounds'];
const flowKey = id => `flow:${id}`;
async function rememberFlow(id) {
  const run = (await runs())[id];
  if (!(run?.fullAuto?.active || run?.autopilot?.active || run?.submitWatch)) {await chrome.storage.local.remove(flowKey(id));return;}
  const kept = Object.fromEntries(FLOW_KEEP.filter(key => run[key] !== undefined).map(key => [key, run[key]]));
  if (kept.flow) kept.flow = {...kept.flow, log:(kept.flow.log || []).slice(-10)};
  const urls = {};
  for (const [name, tabId] of [['jobUrl', run.jobTabId], ['chatUrl', run.chatTabId]]) {
    const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
    if (tab?.url) urls[name] = tab.url;
  }
  await chrome.storage.local.set({[flowKey(id)]:{...kept, ...urls, savedAt:Date.now()}});
}
async function forgetFlows() {
  const stored = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(stored).filter(key => key.startsWith('flow:')));
}
// The job's tabs after a restart: its ChatGPT conversation by its own address, and its job page by
// the address it was on, in the same window where Chrome put both back.
async function tabsAfterRestart(saved) {
  if (!saved.chatUrl || !/\/c\//.test(saved.chatUrl) || !saved.jobUrl) return null;
  const chats = (await chrome.tabs.query({})).filter(tab => tab.url === saved.chatUrl);
  for (const chat of chats) {
    const pages = (await chrome.tabs.query({})).filter(tab => tab.url === saved.jobUrl && tab.id !== chat.id);
    const job = pages.find(tab => tab.windowId === chat.windowId) || (pages.length === 1 ? pages[0] : null);
    if (job) return {jobTabId:job.id, chatTabId:chat.id, windowId:job.windowId, ready:false};
  }
  return null;
}
let flowsRestored = false;
async function restoreFlows() {
  if (flowsRestored) return;
  flowsRestored = true;
  const stored = await chrome.storage.local.get(null), live = await runs();
  for (const [key, saved] of Object.entries(stored)) {
    if (!key.startsWith('flow:')) continue;
    const id = key.slice(5), current = live[id];
    // Still running in this session (Chrome only put the extension to sleep): nothing to restore.
    if (current?.fullAuto?.active || current?.autopilot?.active || current?.submitWatch) continue;
    try {
      const job = await request(jobPath(id));
      if (['completed','unlinked'].includes(job.status)) {await chrome.storage.local.remove(key);continue;}
      let reopened = false;
      if (!current?.jobTabId) {
        const found = await tabsAfterRestart(saved) || await recoverRun(id).catch(() => null);
        if (found) await saveRun(id, found);
        else {await openTabs(id,{checkReady:false});reopened = true;}
      }
      const state = Object.fromEntries(FLOW_KEEP.filter(name => saved[name] !== undefined).map(name => [name, saved[name]]));
      const flow = {...(state.flow || newFlow()), entry:(state.flow?.entry || 0) + 1, scanned:null, drawTries:0, moveTries:0, corrected:null, dueStep:null, dueAt:0, waitingFor:null};
      // Windows opened afresh hold no ChatGPT conversation and no submitted form: a reply that was
      // being waited for is asked for again, and a submission that cannot be checked is yours.
      if (reopened) {
        if (state.responseMonitor?.status === 'waiting') {delete state.responseMonitor;delete state.resumeReceipt;delete state.answerReceipt;flow.resumeSent = null;flow.prefetched = false;}
        if (state.submitWatch) {delete state.submitWatch;state.autoSummary = {text:'Needs you: Chrome restarted after Submit was clicked. Check whether the application went through.',needsYou:true};}
      }
      await saveRun(id,{...state, flow, ...(state.autopilot ? {autopilot:{...state.autopilot, previousPage:null}} : {})});
      flowRecord(id,{at:Date.now(), step:'restore', name:'Carry on after a restart', why:'Chrome or the extension restarted in the middle of this job', ms:0, note:reopened ? 'its windows were opened again' : 'its tabs were found again'});
      flowKick(id);
    } catch (_) {flowsRestored = false;}
  }
}
// The job page finished loading: a job waiting for you there is looked at at once.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const entry = Object.entries(await runs()).find(([, run]) => run?.jobTabId === tabId && run.autopilot?.waiting);
  if (entry) flowKick(entry[0], 800);
});
// Exports the collected resume for Full auto; returns how Full auto stopped if it failed.
async function exportPendingResume(id,response) {
  const run=await getRun(id).catch(()=>null);
  const source=run?.pendingResumeMatched?'matched':'unmatched';
  try {await request(jobPath(id)+'/resume',{response,source});}
  catch (error) {
    // ChatGPT's resume names no hiring company: it is yours to type, on the job in Resume
    // Manager. Nothing was written, nothing failed, and the job carries on by itself once it
    // has a company - so the resume ChatGPT wrote is kept for that.
    if(error?.code==='COMPANY_NEEDED')
      return stopFullAuto(id,'resume',"This job has no hiring company: ChatGPT's resume names none. Type it on this job in Resume Manager and it carries on by itself.");
    const ended=await failDuplicateCompany(id,error);
    if(ended)return {message:ended.message,blocked:'resume'};
    return stopFullAuto(id,'resume',`The resume could not be exported: ${error.message}`,{failed:true});
  }
  await saveRun(id,{pendingResumeResponse:null,pendingResumeUrl:null,pendingResumeMatched:false});
  return null;
}
function waitComplete(tabId) {return halts.guard(tabId, () => loaded(tabId));}
async function loaded(tabId) {
  const going = halts.since(tabId);
  const until = Date.now() + 60000;
  const from = Date.now();
  let reloaded = false, before = '', looked = 0;
  while (Date.now() < until) {
    going();
    const tab = await chrome.tabs.get(tabId);
    // A tab Chrome discarded does not load again until it is reloaded.
    if (tab.discarded && !reloaded) {reloaded = true;await chrome.tabs.reload(tabId).catch(() => {});}
    else if (tab.status === 'complete') return tab;
    // One picture or tracker that never arrives keeps a page "loading" for minutes with all of it
    // there. From 12 seconds on, a page whose content is up and stays the same is taken as it is.
    else if (Date.now() - from > 12000 && Date.now() - looked > 2000) {
      looked = Date.now();
      const seen = await Promise.race([
        chrome.scripting.executeScript({target:{tabId}, injectImmediately:true, func:() => {
          const size = (document.body?.innerText || '').trim().length, boxes = document.querySelectorAll('input:not([type="hidden"]),select,textarea').length;
          return document.readyState !== 'loading' && (size > 600 || boxes > 1) ? `${location.href}|${Math.round(size / 50)}|${boxes}` : '';
        }}).then(results => results?.[0]?.result || '', () => ''),
        new Promise(resolve => setTimeout(() => resolve(''), 1500))]);
      if (seen && seen === before) return tab;
      before = seen;
    }
    await new Promise(resolve => setTimeout(resolve,500));
  }
  throw new Error('Page load timed out. Finish any sign-in or verification and retry.');
}
async function requireReady(run) {
  // Jobs opened before tabs were kept loaded are covered here too.
  await Promise.all([keepLoaded(run.jobTabId),keepLoaded(run.chatTabId)]);
  await Promise.all([waitComplete(run.jobTabId),waitComplete(run.chatTabId)]);
  const tab = await chrome.tabs.get(run.jobTabId);
  if (!tab.url || !await chrome.permissions.contains({origins:[new URL(tab.url).origin + '/*']})) throw new Error('Grant access to the current job-site origin from Open / check tabs.');
  if (!run.ready) {
    // Only the job page is waited on. ChatGPT's own page never stops moving (its composer,
    // sidebar and animations), so settling it only ever spent the wait and then said no.
    if (!await page(run.jobTabId,'settled')) throw new Error('The job page is still loading. Wait and check the pages again.');
    if (run.id) {await saveRun(run.id,{ready:true,needsSiteAccess:false});await request(jobPath(run.id)+'/status',{status:'tabs-ready'});}
  }
  return tab;
}
const PANEL_WIDTH = 400;
// Where the app says it is: every job window, and the Resume Apply window docked to it, belong
// on that screen. Kept from the last state the app sent.
async function appArea() {
  const {appArea: area} = await chrome.storage.session.get('appArea');
  return area && area.width > 0 && area.height > 0 ? area : null;
}
const rememberAppArea = state => {
  const area = state && state.appArea;
  if (area && area.width > 0 && area.height > 0) chrome.storage.session.set({appArea:area}).catch(() => {});
};
async function jobWindowArea() {
  // The app's screen first: a job window belongs where the app is, not where Chrome last was.
  const fromApp = await appArea();
  if (fromApp) return fromApp;
  const {jobWindowArea: saved} = await chrome.storage.session.get('jobWindowArea');
  if (saved) return saved;
  // The user's own browser window (usually maximized) marks out the screen to use.
  const windows = await chrome.windows.getAll({windowTypes:['normal']});
  const jobWindows = new Set(Object.values(await runs()).map(run => run.windowId).filter(Boolean));
  const base = windows.find(win => win.focused && !jobWindows.has(win.id)) || windows.find(win => !jobWindows.has(win.id)) || windows[0];
  const area = base && base.width ? {left:base.left || 0, top:base.top || 0, width:base.width, height:base.height} : null;
  if (area) await chrome.storage.session.set({jobWindowArea:area});
  return area;
}
// A job window's size whenever it is shown: medium, not filling the screen. Most of the app's
// screen, centred, with room on the right for its docked Resume Apply window. Without a screen
// to go by, Chrome places it.
function mediumBounds(area) {
  if (!area || !(area.width > 0) || !(area.height > 0)) return null;
  const width = Math.max(640, Math.min(area.width - PANEL_WIDTH, Math.max(900, Math.round(area.width * 0.6))));
  const height = Math.max(480, Math.min(area.height, Math.max(600, Math.round(area.height * 0.8))));
  return {left:area.left + Math.max(0, Math.round((area.width - width - PANEL_WIDTH) / 2)), top:area.top + Math.max(0, Math.round((area.height - height) / 2)), width, height};
}
// Each job gets a window of its own, holding the job page and that job's ChatGPT, made
// medium-sized on the app's screen. Never minimized (see openTabs): in automatic mode it opens
// behind the window you are using, without the focus, so it does not take over your screen.
async function openJobWindow(url, id, {focus = true} = {}) {
  const bounds = mediumBounds(await jobWindowArea().catch(() => null));
  const create = first => chrome.windows.create(bounds ? {url:first, type:'normal', focused:focus, ...bounds} : {url:first, type:'normal', focused:focus})
    .catch(() => chrome.windows.create({url:first, type:'normal', focused:focus}));
  // A job that opens by itself while the app sits on another virtual desktop opens there, not
  // on the one you are looking at: the window starts on a blank page whose title the app finds
  // it by, is moved, and only then loads the job. Opened from its card (focus), it stays where
  // you are, since you asked to see it.
  const apart = !focus && await appDesktopApart();
  if (!apart) {
    const win = await create(url);
    await saveRun(id,{windowId:win.id, windowSlot:null});
    return win.tabs[0];
  }
  const marker = 'RM-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const win = await create(chrome.runtime.getURL('place.html') + '#' + marker);
  await waitComplete(win.tabs[0].id).catch(() => {});
  const placed = await request('/v1/desktop/place', {marker}).catch(error => ({moved:false, reason:error.message}));
  if (!placed.moved && !placed.already) {
    desktopNote = placed.unsupported ? placed.reason : '';
    chrome.runtime.sendMessage({event:'fill-progress', id, message:`This job's window opened on the desktop in view, not the app's: ${placed.reason || 'the move failed'}.`}).catch(() => {});
  }
  const tab = await chrome.tabs.create({url, windowId:win.id, active:true});
  await chrome.tabs.remove(win.tabs[0].id).catch(() => {});
  await saveRun(id,{windowId:win.id, windowSlot:null});
  // Chrome started without the options for jobs treats a window on another desktop as hidden
  // and slows it down: said once, with what fixes it.
  if (placed.moved && !desktopSlowSaid) setTimeout(async () => {
    const shown = await chrome.scripting.executeScript({target:{tabId:tab.id}, func:() => document.visibilityState}).then(results => results?.[0]?.result).catch(() => null);
    if (shown !== 'hidden' || desktopSlowSaid) return;
    desktopSlowSaid = true;
    chrome.runtime.sendMessage({event:'fill-progress', id, message:'Chrome is slowing this job\'s window because it is on another desktop. In Resume Manager, press "Restart Chrome for jobs" (under Pair a browser) so jobs there run at full speed.'}).catch(() => {});
  }, 6000);
  return tab;
}
// Whether the app is on a virtual desktop other than the one in view (asked of the app, and
// kept for a few seconds so jobs opening together ask once). A Windows version the move does not
// support is remembered, so it is not tried again for each job.
let desktopApart = null, desktopNote = '', desktopSlowSaid = false;
async function appDesktopApart() {
  if (desktopNote) return false;
  if (desktopApart && Date.now() - desktopApart.at < 5000) return desktopApart.value;
  const status = await request('/v1/desktop').catch(() => ({known:false}));
  desktopApart = {at:Date.now(), value:!!(status.known && status.inView === false)};
  return desktopApart.value;
}
// A job window minimized before windows stopped being minimized is brought back, medium-sized,
// so its pages are drawn and run at full speed again.
async function unminimize(windowId) {
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (!win || win.state !== 'minimized') return;
  const bounds = mediumBounds(await jobWindowArea().catch(() => null));
  await chrome.windows.update(windowId,{state:'normal', focused:false}).catch(() => {});
  if (bounds) await chrome.windows.update(windowId,bounds).catch(() => {});
}
// The job page beside its ChatGPT: split where the window is on screen, only grouped while it
// is minimized (the split is made when it is shown, see presentJobWindow).
// Showing a window and the focus that follows both ask for the split: they share one attempt,
// since a second one made at the same moment fails on a tab that is already split.
const arranging = new Map();
function arrangeJob(jobTabId, chatTabId) {
  if (arranging.has(jobTabId)) return arranging.get(jobTabId);
  const attempt = (async () => {
    const tab = await chrome.tabs.get(jobTabId);
    const win = await chrome.windows.get(tab.windowId).catch(() => null);
    const layout = await arrangeWorkspace(chrome, jobTabId, chatTabId, {split:!win || win.state !== 'minimized'});
    return {...layout, splitPending:!!layout.splitPending};
  })().finally(() => arranging.delete(jobTabId));
  arranging.set(jobTabId, attempt);
  return attempt;
}
// Showing one job: it comes in front of the others, medium-sized on the app's screen, never
// filling it. The other jobs' windows are left as they are, behind it, not minimized: they may
// be working, and a minimized window stops ChatGPT drawing its reply. A split view that waited
// for the window to be shown is made now.
async function presentJobWindow(id) {
  const run = await ensureRun(id);
  let tab;try {tab = await chrome.tabs.get(run.jobTabId);} catch (_) {throw new Error("This job's window was closed. Click Reopen.");}
  const win = await chrome.windows.get(tab.windowId);
  if (win.state !== 'normal') {
    await chrome.windows.update(tab.windowId,{state:'normal'}).catch(() => {});
    const bounds = mediumBounds(await jobWindowArea().catch(() => null));
    if (bounds) await chrome.windows.update(tab.windowId,bounds).catch(() => {});
  }
  if (run.splitPending && run.chatTabId) {
    const layout = await arrangeJob(tab.id, run.chatTabId).catch(() => null);
    const settled = await chrome.tabs.get(tab.id).catch(() => tab);
    if (layout) await saveRun(id,{...layout, layoutNotice:layout.layoutNotice || '', windowId:settled.windowId});
    tab = settled;
  }
  await chrome.tabs.update(tab.id,{active:true}).catch(() => {});
  return {run:await getRun(id), tab};
}
// The job's own Resume Apply window: a narrow window without tabs or address bar, docked
// to the right of the job window, that only ever works on this job. Opens by itself.
const jobPanelUrl = id => chrome.runtime.getURL('panel.html?job=' + encodeURIComponent(id));
async function openPanelWindow(id, jobWindowId, existingId) {
  const current = await chrome.windows.get(jobWindowId);
  // A maximized job window stays maximized: the Resume Apply window sits over its right edge.
  const filled = current.state === 'maximized' || current.state === 'fullscreen';
  const area = await jobWindowArea().catch(() => null);
  const {job, panel} = panelBounds(current, area, PANEL_WIDTH);
  let shrink = 0;
  if (current.state === 'normal' && job.width < current.width) {
    await chrome.windows.update(jobWindowId,{width:job.width}).catch(() => {});
    shrink = current.width - job.width;
  }
  const place = filled ? {left:Math.max(current.left || 0, (current.left || 0) + (current.width || 0) - PANEL_WIDTH), top:current.top || 0, width:PANEL_WIDTH, height:current.height || undefined}
    : current.state === 'normal' ? panel : {};
  if (existingId) {
    let open = false;try {await chrome.windows.get(existingId);open = true;} catch (_) { /* closed: open it again */ }
    if (open) {await chrome.windows.update(existingId,{...place,focused:false}).catch(() => {});return {id:existingId, shrink};}
  }
  // On a screen too small to dock it, Chrome refuses the position; open it where Chrome chooses.
  const win = await chrome.windows.create({url:jobPanelUrl(id),type:'popup',focused:false,...place})
    .catch(() => chrome.windows.create({url:jobPanelUrl(id),type:'popup',focused:false,width:PANEL_WIDTH}));
  return {id:win.id, shrink};
}
// Opens (or brings back) the job's Resume Apply window, docked to the right of its window.
async function showDetails(id) {
  const run = await ensureRun(id);
  let tab;try {tab = await chrome.tabs.get(run.jobTabId);} catch (_) {throw new Error("This job's window was closed. Choose Reopen windows.");}
  // Its Resume Apply window docks to the job window's edge, so the job window is brought back
  // first: docking against a minimized one would place it off the side of the screen.
  ({tab} = await presentJobWindow(id));
  const docked = await openPanelWindow(id, tab.windowId, run.panelWindowId);
  await saveRun(id,{panelWindowId:docked.id, panelShrink:(run.panelWindowId === docked.id ? run.panelShrink || 0 : 0) + docked.shrink});
  raising = Date.now();
  await chrome.windows.update(tab.windowId,{focused:true}).catch(() => {});
  raising = Date.now();
  await chrome.windows.update(docked.id,{focused:true}).catch(() => {});
  return {message:"Showing this job's details in Chrome."};
}
// Clicking a job window brings its Resume Apply window up with it; closing the job
// window closes its Resume Apply window.
let raising = 0;
chrome.windows.onFocusChanged.addListener(async windowId => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  // A job window you brought back yourself (from the taskbar) gets the split view it was opened
  // without while it was minimized.
  const [pendingId, pending] = Object.entries(await runs()).find(([, item]) => item.windowId === windowId && item.splitPending && item.chatTabId) || [];
  if (pending) {
    const win = await chrome.windows.get(windowId).catch(() => null);
    if (win && win.state !== 'minimized') {
      const layout = await arrangeJob(pending.jobTabId, pending.chatTabId).catch(() => null);
      if (layout) await saveRun(pendingId,{...layout, layoutNotice:layout.layoutNotice || ''});
    }
  }
  if (Date.now() - raising < 800) return;
  const run = Object.values(await runs()).find(item => item.windowId === windowId && item.panelWindowId);
  if (!run) return;
  raising = Date.now();
  await chrome.windows.update(run.panelWindowId,{focused:true}).catch(() => {});
  await chrome.windows.update(windowId,{focused:true}).catch(() => {});
});
chrome.windows.onRemoved.addListener(async windowId => {
  for (const [id, run] of Object.entries(await runs())) {
    if (run.windowId === windowId && run.panelWindowId) {await chrome.windows.remove(run.panelWindowId).catch(() => {});await saveRun(id,{panelWindowId:null});}
    else if (run.panelWindowId === windowId) {
      if (run.panelShrink > 0) {
        try {const win = await chrome.windows.get(run.windowId);if (win.state === 'normal') await chrome.windows.update(run.windowId,{width:win.width + run.panelShrink});} catch (_) { /* job window gone */ }
      }
      await saveRun(id,{panelWindowId:null, panelShrink:0});
    }
  }
});
// The job description from the posting behind an application-form link, trying each
// known source in turn (the site's public posting data, then the posting page itself).
// `sources` replaces the link's own when given (see postingFallbacks).
async function postingDescription(link, {renderIn = null, sources = jdSources(link)} = {}) {
  for (const source of sources) {
    try {
      const res = await fetch(source.url, {headers:{Accept:source.kind === 'page' ? 'text/html' : 'application/json'}, credentials:'omit', signal:AbortSignal.timeout(15000)});
      if (!res.ok) continue;
      const posting = parseJdSource(source, await res.text());
      if (posting) return {...posting, url:source.kind === 'page' ? source.url : link};
    } catch (_) { /* try the next source */ }
  }
  // A posting page built by script (ClearCompany) has no text to fetch: open it in a
  // background tab of the job's window, read it once it has rendered, and close it.
  if (renderIn != null) for (const source of sources.filter(item => item.kind === 'page')) {
    const posting = await renderedPosting(source.url, renderIn).catch(() => null);
    if (posting) return {...posting, url:source.url};
  }
  return null;
}
// The job posting on the page. Some sites (iCIMS) show it inside a frame, with the top page
// holding little or only other text: then the frames are read too. A description from a
// site's own container or posting data wins over one guessed from the page's text.
const solid = job => job && job.found !== 'page' && String(job.description || '').trim().length >= 200;
async function pageJob(tabId) {
  const top = await page(tabId,'job');
  if (solid(top)) return top;
  let best = null;
  const rank = job => (solid(job) ? 1e9 : 0) + String(job?.description || '').length;
  // The frame can still be loading after the page itself has finished: a few more tries.
  for (let attempt = 0; attempt < 5; attempt++) {
    let frames = 0;
    try {
      await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['page-tools.js']});
      const results = await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:() => {try {return globalThis.ResumeApplyPage.job();} catch (_) {return null;}}});
      frames = results.length;
      const found = results.map(item => item.result).filter(item => item && item.description).sort((a,b) => rank(b) - rank(a))[0];
      if (found && rank(found) > rank(best)) best = found;
    } catch (_) { /* a frame the extension cannot read */ }
    if (frames < 2 || solid(best)) break;
    await new Promise(resolve => setTimeout(resolve,1000));
  }
  if (best && rank(best) > rank(top)) return best;
  return top;
}
async function renderedPosting(url, windowId) {
  const tab = await chrome.tabs.create({url, windowId, active:false});
  try {
    await waitComplete(tab.id);await page(tab.id,'settled').catch(() => {});
    let found = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      found = await pageJob(tab.id).catch(() => null);
      if (String(found?.description || '').trim().length >= 200) break;
      await new Promise(resolve => setTimeout(resolve,1500));
    }
    // A page that turns out to be an application form too is no posting.
    const description = trimApplicationForm(String(found?.description || '').trim());
    if (found?.found === 'page' && looksLikeApplicationForm(description)) return null;
    return description.length >= 200 ? {title:found.title || '', company:found.company || '', description} : null;
  } finally {await chrome.tabs.remove(tab.id).catch(() => {});}
}
// Opening a job's windows. In automatic mode they are made minimized, so nothing flashes onto
// your screen: the board is where those jobs are watched, and a click on a card brings its
// window up. With automatic mode off they open medium-sized on the app's screen. "Reopen
// windows" always shows them, medium-sized and in front.
async function openTabs(id, {checkReady = true, show = false} = {}) {
  const job = await request(jobPath(id));
  let run = (await runs())[id] || await recoverRun(id) || {};
  let jobTab, chatTab;
  try {jobTab = await chrome.tabs.get(run.jobTabId);} catch (_) { /* not opened yet */ }
  try {chatTab = await chrome.tabs.get(run.chatTabId);} catch (_) { /* not opened yet */ }
  // Each job gets its own window with the job site and its own new ChatGPT conversation
  // side by side, and its own Resume Apply window docked on the right.
  // Automatic mode opens the window minimized from the start; otherwise it opens medium-sized.
  const automatic = !!job.automatic && !show;
  const created = !jobTab;
  // Never minimized, automatic mode included: ChatGPT does not draw its reply in a minimized
  // window and Chrome slows a minimized page down, which left jobs waiting. An automatic job's
  // window opens behind the one you are using instead, without taking the focus.
  // A job that opens by itself (assigned on the board, Full auto, automatic mode) never takes the
  // focus: the window you are working in stays in front and keeps the keyboard. Only Open on the
  // card, or Reopen windows, brings it to the front.
  const working = show ? null : await chrome.windows.getLastFocused().catch(() => null);
  if (!jobTab) jobTab = await openJobWindow(job.url,id,{focus:show});
  else if (automatic) await unminimize(jobTab.windowId);
  const freshChat = !chatTab;
  if (!chatTab) chatTab = await chrome.tabs.create({url:'https://chatgpt.com/',windowId:jobTab.windowId,active:false});
  // A Resume Apply tab from an earlier layout is replaced by the docked window.
  if (run.panelTabId) {await chrome.tabs.remove(run.panelTabId).catch(() => {});}
  const layout = await arrangeJob(jobTab.id,chatTab.id);
  let panelWindowId = null;
  if (run.panelWindowId) {try {await chrome.windows.get(run.panelWindowId);panelWindowId = (await openPanelWindow(id,jobTab.windowId,run.panelWindowId)).id;} catch (_) { /* closed */ }}
  await chrome.tabGroups.update(layout.groupId,{title:(job.company || job.title || 'Job application').slice(0,80),color:'blue',collapsed:false});
  const hasAccess = await chrome.permissions.contains({origins:[new URL(job.url).origin+'/*']});
  run = await saveRun(id,{jobTabId:jobTab.id,chatTabId:chatTab.id,panelTabId:null,panelWindowId,windowId:jobTab.windowId,deleteChat:job.deleteChat !== false,...(freshChat ? {chatConversation:''} : {}),...layout,layoutNotice:layout.layoutNotice || '',ready:false,autoOpened:true,needsSiteAccess:!hasAccess,autoOpenError:''});
  await Promise.all([keepLoaded(jobTab.id),keepLoaded(chatTab.id)]);
  await chrome.storage.session.set({activeJobId:id});
  await request(jobPath(id)+'/status',{status:'tabs-opened'});
  await chrome.tabs.update(jobTab.id,{active:true});
  // Reopen windows shows the job, medium-sized and in front. Otherwise a window already open is
  // left as it is, so a window you are looking at is never put away under you.
  if (show) {
    const {tab} = await presentJobWindow(id);
    await chrome.windows.update(tab.windowId,{focused:true}).catch(() => {});
  } else if (automatic && created) {
    // The window the job tab is in now, which the split view may have changed.
    const settled = await chrome.tabs.get(jobTab.id).catch(() => null);
    if (settled?.windowId != null) await saveRun(id,{windowId:settled.windowId});
  }
  // Windows draws a new window on top even without the focus. The Chrome window you were
  // working in is put back in front of it.
  if (!show && created) await giveBackFocus(working, jobTab.windowId);
  if (checkReady) await requireReady(run);
  return {message:layout.layout === 'split' ? 'Job site and ChatGPT are side by side.' : layout.layoutNotice,layout:layout.layout};
}
async function openNewAssignments(state) {
  for (const job of state.jobs.filter(job => job.status === 'assigned')) {
    const existing = (await runs())[job.id];
    if (existing && existing.autoOpenAttempted || locks.has(job.id)) continue;
    locks.add(job.id);
    try {
      await saveRun(job.id,{autoOpenAttempted:true});
      await openTabs(job.id,{checkReady:false});
    } catch (error) {if (!isStopped(error)) await saveRun(job.id,{autoOpenError:error.message});}
    finally {locks.delete(job.id);}
    chrome.runtime.sendMessage({event:'jobs-updated',id:job.id}).catch(() => {});
  }
}
// Steps started from the app: each runs exactly as the same button in the job's Resume
// Apply window would, one at a time per job, and its outcome is reported to the app.
const runningCommands = new Set();
const APP_COMMANDS = {
  open: id => command({action:'open',id}),
  // Detect the job description, then send the resume prompt to this job's ChatGPT.
  prepare: async id => {const {job} = await command({action:'extract',id});return command({action:'sendResume',id,job});},
  // The resume as you edited it in the app's review, when you changed it there.
  confirmResume: (id, queued) => command({action:'confirmResume',id,confirmed:true,...(typeof queued?.response==='string' ? {response:queued.response} : {})}),
  auto: id => command({action:'auto',id}),
  fullAuto: id => command({action:'fullAuto',id}),
  scan: id => command({action:'scan',id}),
  fill: async id => {
    const run = await getRun(id);
    const answers = currentAnswers(run).answers.filter(item=>item.answer!=null && item.answer!=='' && !(Array.isArray(item.answer) && !item.answer.length)).map(item => ({id:item.id, answer:item.answer}));
    if (!answers.length) throw new Error('There are no answers to fill yet. Ask ChatGPT first.');
    return command({action:'fill',id,approved:true,answers});
  },
  ask: id => command({action:'sendAnswers',id}),
  complete: id => command({action:'complete',id,confirmed:true}),
  fail: id => command({action:'complete',id,confirmed:true,outcome:'failed'}),
  // Reads ChatGPT's revised resume for review; confirming it replaces the exported one.
  replaceResume: id => command({action:'readResume',id}),
  details: id => showDetails(id),
  // Stop what this job is doing now, from its card in the app.
  stop: id => command({action:'stop',id}),
  // Brings the job's window to the front with its application tab showing; its Resume Apply
  // window comes up with it.
  focus: async id => {
    // Resume Apply first, then the job window on top of it, so typing goes to the job page.
    // The focus handler that brings Resume Apply along is held off meanwhile.
    raising = Date.now();
    // A click on its card shows that job medium-sized on the app's screen, in front of
    // everything else, and puts the job window shown before it away.
    const {run, tab} = await presentJobWindow(id);
    raising = Date.now();
    if (run.panelWindowId) {
      // Docked again to the job window's new edge.
      const docked = await openPanelWindow(id, tab.windowId, run.panelWindowId).catch(() => null);
      if (docked) await saveRun(id,{panelShrink:(run.panelShrink || 0) + docked.shrink});
      raising = Date.now();
      await chrome.windows.update(run.panelWindowId,{focused:true}).catch(() => {});
    }
    raising = Date.now();
    await chrome.windows.update(tab.windowId,{focused:true});
    return {message:'Showing this job in Chrome.'};
  },
};
function runAppCommands(state) {
  for (const job of state.jobs || []) for (const queued of job.commands || []) {
    if (runningCommands.has(queued.id) || !APP_COMMANDS[queued.action]) continue;
    runningCommands.add(queued.id);
    (async () => {
      let outcome;
      // Waits while the same job is busy with a step started from its window. Showing the
      // window changes nothing in the job, so it never waits - and Stop must not wait for the
      // very step it is there to stop.
      const quick = queued.action === 'focus' || queued.action === 'details' || queued.action === 'stop';
      // Ending the application ends whatever step is in hand rather than waiting for it.
      const asked = Date.now();
      if (['complete','fail'].includes(queued.action) && locks.has(job.id)) await stopRun(job.id).catch(() => {});
      const overtaken = () => !['complete','fail'].includes(queued.action) && (stoppedAt.get(job.id) || 0) > asked;
      for (let i = 0; !quick && i < 3000 && (locks.has(job.id) || halts.has(job.id)) && !overtaken(); i++) await new Promise(resolve => setTimeout(resolve, 100));
      // Still busy after five minutes: report it rather than run two steps of one job at once.
      const busy = !quick && (locks.has(job.id) || overtaken());
      if (!quick && !busy) locks.add(job.id);
      try {
        // A step that was waiting its turn when you pressed Stop is not begun after it.
        if (!quick && overtaken()) throw stoppedError();
        if (busy) throw new Error('This job is still busy with another step. Try again when it finishes.');
        const result = await APP_COMMANDS[queued.action](job.id, queued);outcome = {ok:true, message:result?.message || 'Done.'};
      }
      catch (error) {outcome = {ok:isStopped(error), message:error.message || String(error)};}
      finally {if (!quick && !busy) locks.delete(job.id);}
      await request(jobPath(job.id) + '/command-result', {commandId:queued.id, ...outcome}).catch(() => {});
      // The job's Resume Apply window shows the change too.
      if (!quick) chrome.runtime.sendMessage({event:'fill-progress', id:job.id, message:outcome.message}).catch(() => {});
      runningCommands.delete(queued.id);
    })();
  }
}
// Everything this app had this browser open: each job's own window - the job page beside its
// ChatGPT - and any Resume Apply window docked to it. Closed when the app closes, so nothing it
// opened is left behind. Tabs you opened yourself are never touched, and a job whose windows
// close this way is not ended: the board offers Reopen windows for it next time.
async function closeAppWindows() {
  // Closing the app's windows ends what was running in them: nothing is carried on next time.
  await forgetFlows().catch(() => {});
  for (const id of [...flowQueue]) flowDrop(id);
  const all = await runs();
  for (const [id, run] of Object.entries(all)) {
    if (!run) continue;
    if (run.chatTabId) await chat(run.chatTabId,'stopResponseWatch').catch(() => {});
    if (run.panelWindowId) await chrome.windows.remove(run.panelWindowId).catch(() => {});
    const tabs = [run.jobTabId, run.chatTabId].filter(Number.isInteger);
    if (tabs.length) await closeJobTabs(tabs).catch(() => {});
    await saveRun(id,{jobTabId:null, chatTabId:null, panelWindowId:null, windowId:null, ready:false});
  }
}
// Start over (from the app): close the job's tabs and details window, stop watching its
// ChatGPT, forget its run, and tell the app it is done.
// Chrome keeps a closed tab group as a saved group in your account. Taking the job's tabs out
// of their group first deletes it, so finished jobs leave no groups behind.
async function closeJobTabs(tabs) {
  for (const tab of tabs) await chrome.tabs.ungroup(tab).catch(() => {});
  await chrome.tabs.remove(tabs).catch(() => {});
}
const cleaning = new Set();
function cleanUpJobs(ids) {
  for (const id of ids) {
    if (cleaning.has(id)) continue;
    cleaning.add(id);
    (async () => {
      try {
        // Whatever it is doing is cut off first, so nothing of it goes on (or is written) after.
        if (locks.has(id)) {
          await stopRun(id).catch(() => {});
          for (let i = 0; i < 100 && locks.has(id); i++) await new Promise(resolve => setTimeout(resolve, 100));
        }
        const all = await runs(), run = all[id] || ((await chrome.storage.local.get('runAnchors')).runAnchors || {})[id] || {};
        if (run.chatTabId) await chat(run.chatTabId,'stopResponseWatch').catch(() => {});
        await deleteJobChat(id,run).catch(() => {});
        if (run.panelWindowId) await chrome.windows.remove(run.panelWindowId).catch(() => {});
        const tabs = [run.jobTabId, run.chatTabId, run.panelTabId].filter(Number.isInteger);
        if (tabs.length) await closeJobTabs(tabs);
        await (runWrites = runWrites.then(async () => {
          const current = await runs();delete current[id];await chrome.storage.session.set({runs:current});
          const {runAnchors={}} = await chrome.storage.local.get('runAnchors');delete runAnchors[id];await chrome.storage.local.set({runAnchors});
        }).catch(() => {}));
        reported.delete(id);
        await request('/v1/cleanup-done', {jobId:id});
        chrome.runtime.sendMessage({event:'jobs-updated', id}).catch(() => {});
      } catch (_) { /* tried again on the next update */ } finally {cleaning.delete(id);}
    })();
  }
}
// This extension is loaded unpacked from the app's own folder, so a new build of Resume Manager
// puts newer files on disk while Chrome keeps running the old ones until it is reloaded by hand.
// It checks now and then, and reloads itself once no job is part-way through a step (a job
// waiting for ChatGPT's answers holds no lock, but a reload then would lose them). Its jobs are
// handed over across the reload (see restored), and their windows stay open, so they pick up
// where they were.
let diskChecked = 0;
async function newerOnDisk() {
  if (Date.now() - diskChecked < 20000) return false;
  diskChecked = Date.now();
  if (locks.size || runningCommands.size || Object.values(await runs()).some(jobInFlight)) return false;
  try {
    const onDisk = await (await fetch(chrome.runtime.getURL('manifest.json'), {cache:'no-store'})).json();
    const running = chrome.runtime.getManifest().version;
    if (!onDisk?.version || onDisk.version === running) return false;
    console.info(`[Resume Apply] ${onDisk.version} is on disk and ${running} is running: reloading.`);
    await chrome.storage.local.set({handover:{at:Date.now(), session:await chrome.storage.session.get(null)}});
    chrome.runtime.reload();
    return true;
  } catch (_) {return false;}
}
function startWatcher() {
  if (watching) return;
  watching = true;
  (async () => {
    let cursor = '', refreshed = false;
    try {
      while ((await chrome.storage.local.get('credentials')).credentials) {
        try {
          const state = await request('/v1/events?after='+encodeURIComponent(cursor));
          // New jobs' windows open in the background: steps queued for jobs already open
          // start straight away instead of waiting for them.
          // Resume Manager is closing: the windows it had this browser open go with it.
          if (state.closing) {await closeAppWindows();await request('/v1/closed',{ok:true}).catch(() => {});return;}
          if (await newerOnDisk()) return;
          cursor = state.cursor || '';rememberAppArea(state);openNewAssignments(state).catch(() => {});runAppCommands(state);cleanUpJobs(state.cleanup || []);
          // Once per start: tell the app what each open job is really doing now, replacing
          // anything left over from before Chrome or the extension restarted.
          if (!refreshed) {
            refreshed = true;
            const all = await runs();
            for (const job of state.jobs || []) if (!['completed','unlinked'].includes(job.status)) reportProgress(job.id, all[job.id] || {});
          }
        } catch (_) {await new Promise(resolve => setTimeout(resolve,10000));}
      }
    } finally {watching = false;}
  })();
}

async function scanQuestions(id,{fillOutcomes=null,auto=false,openForm=2,quietStatus=false}={}) {
  const run = await getRun(id);await requireReady(run);
  // The form may hold the user's own corrections: keep them before reading it again.
  await harvestAnswers(id,run).catch(()=>{});
  let results, warning = '';
  try {
    await chrome.scripting.executeScript({target:{tabId:run.jobTabId,allFrames:true},files:['page-tools.js']});
    results = await chrome.scripting.executeScript({target:{tabId:run.jobTabId,allFrames:true},func:() => globalThis.ResumeApplyPage.scan()});
  } catch (_) {
    results = [{frameId:0,result:await page(run.jobTabId,'scan')}];
    warning = ' Some embedded frames could not be accessed; complete those fields manually or open the form directly.';
  }
  const fields = results.flatMap(result => (result.result && result.result.fields || []).map(field => ({...field,localId:field.id,id:`${result.frameId}:${field.id}`,frameId:result.frameId,pageUrl:result.result.url,site:result.result.site})))
    // A question whose text could not be read reaches neither ChatGPT nor the saved answers: you answer it on the page.
    .map(field=>field.type!=='file' && missingQuestionText(field)?{...field,manualOnly:true,noQuestionText:true}:field);
  // Still on the posting (no form yet, and none read before): open the application behind its
  // Apply button or tab, then read that. Never after a form was read, so a confirmation page's
  // "Apply" links to other jobs are left alone.
  // Up to two clicks: Workday's Apply opens a dialog whose Autofill with Resume opens the form.
  if(openForm>0 && !(run.fields || []).length && fields.length<2 && !fields.some(field=>field.type==='file') && await openApplicationForm(id,run))
    return scanQuestions(id,{fillOutcomes,auto,openForm:openForm-1,quietStatus});
  if(run.responseMonitor?.kind==='answers')await chat(run.chatTabId,'stopResponseWatch').catch(()=>{});
  // Same page rescanned: keep what was already asked and answered for each question.
  const carried=carryPageState(run,fields);
  const recalled=currentAnswers({fields,answerBook:run.answerBook,askedIds:carried.askedIds,answers:carried.answers});
  const known=await knownAnswers(await request(jobPath(id)),recalled.fields);
  const answers=recalled.answers.map(item=>{
    if(item.answer!=null && !known.employerIds.has(item.id))return item;
    if(known.fixed.has(item.id))return {id:item.id,answer:known.profile.get(item.id) ?? null};
    const answer=known.site.has(item.id)?known.site.get(item.id):known.profile.get(item.id);
    return answer==null?item:{id:item.id,answer};
  });
  const reusedIds=answers.filter((item,index)=>item.answer!=null && recalled.answers[index].answer==null).map(item=>item.id);
  // Answered without ChatGPT, or contact facts it must never be asked.
  const askedIds=[...new Set([...carried.askedIds,...reusedIds,...known.fixed])];
  const unasked=recalled.unasked.filter(fieldId=>!askedIds.includes(fieldId));
  const seen=new Map();for(const field of known.fields)seen.set(outcomeKey(field),(seen.get(outcomeKey(field)) || 0)+1);
  const marked=known.fields.map(field=>seen.get(outcomeKey(field))===1 && fillOutcomes?.has(outcomeKey(field))?{...field,fillResult:fillOutcomes.get(outcomeKey(field))}:field);
  await saveRun(id,{fields:marked,answers,answersAt:answers.some(item=>item.answer!=null && item.answer!=='' && !(Array.isArray(item.answer) && !item.answer.length))?Date.now():null,askedIds,fixedIds:[...known.fixed],answerReceipt:null,answerFieldIds:null,answerRetried:false,pickFields:null,pendingFillResults:null,...(fillOutcomes || auto?{}:{autopilot:null}),...(run.responseMonitor?.kind==='answers'?{responseMonitor:null}:{})});
  if(!fillOutcomes && !quietStatus)await request(jobPath(id) + '/status',{status:'questions-scanned'});
  const earlier=answerableQuestions(fields).length-recalled.unasked.length;
  const notes=[earlier?`Reused ${earlier} earlier answer${earlier===1?'':'s'}.`:'',reusedIds.length?`${reusedIds.length} filled from your profile or saved site answers.`:''].filter(Boolean).join(' ');
  // Boxes on the page that look like questions but could not be read. Nothing can fill them, so
  // they are named here rather than left to be noticed as an empty field after submitting.
  const unread=results.flatMap(result=>(result.result && result.result.missed) || []);
  const unreadNote=unread.length?` ${unread.length} box${unread.length===1?'':'es'} on this page could not be read, so ${unread.length===1?'it stays':'they stay'} yours to fill: ${unread.slice(0,4).map(item=>`${item.label} (${item.reason})`).join('; ')}${unread.length>4?`; and ${unread.length-4} more`:''}.`:'';
  return {newQuestions:unasked.length,message:`Scanned ${fields.length} fields.${notes?' '+notes:''} ${unasked.length?'Click Ask ChatGPT to generate answers.':'Review the answers below.'}${unreadNote}${warning}`};
}
async function refreshQuestionOptions(id,run,ids) {
  await requireReady(run);
  const refreshed=new Map(),targets=run.fields.filter(field=>ids.includes(field.id));
  for(const frameId of [...new Set(targets.map(field=>field.frameId))]) {
    const fields=targets.filter(field=>field.frameId===frameId);
    const result=await page(run.jobTabId,'discoverOptions',[fields.map(field=>field.localId)],frameId);
    if(fields.some(field=>field.scanId!==result.scanId || field.pageUrl!==result.url))throw new Error('The application scan changed. Scan questions again before asking GPT.');
    for(const field of result.fields)refreshed.set(`${frameId}:${field.id}`,field);
  }
  const fields=run.fields.map(field=>({...field,...refreshed.get(field.id),id:field.id,localId:field.localId}));
  await saveRun(id,{fields});return fields;
}
async function command(message) {
  const {action,id} = message;
  if (action === 'pair') {
    const credentials = await request('/v1/pair',{code:message.code,name:message.name},true);
    await chrome.storage.local.set({credentials});await chrome.alarms.create('heartbeat',{periodInMinutes:0.5});
    startWatcher();
    return {message:'Connected to Resume Manager.'};
  }
  if (action === 'state') {const state = await request('/v1/state');rememberAppArea(state);return {...state,runs:await runs(),...(await chrome.storage.session.get(['suggestedTab','activeJobId']))};}
  if (action === 'forget') {await chrome.storage.local.remove(['credentials','runAnchors']);await chrome.storage.session.clear();return {message:'Local credentials removed. Unlink the slot in the app to free it.'};}
  if (!id) throw new Error('Select an assigned job first.');
  if (action === 'open') return openTabs(id,{show:true});
  if (action === 'adopt') {
    const {suggestedTab} = await chrome.storage.session.get('suggestedTab');
    if (!suggestedTab || !/^https?:/.test(suggestedTab.url) || new URL(suggestedTab.url).hostname === 'chatgpt.com') throw new Error('Click the extension icon from the application tab first.');
    const current = (await runs())[id] || {};
    await saveRun(id,{...current,jobTabId:suggestedTab.id,ready:false,fields:[],answers:[]});
    return openTabs(id);
  }
  if (action === 'detail') {
    const job=await request(jobPath(id)),run=(await runs())[id] || {};
    return {job,run,siteMemory:await siteMemory(job,run).catch(()=>[])};
  }
  if (action === 'clearSiteAnswers') {
    const job=await request(jobPath(id)),site=String(message.site || '');
    await (siteWrites=siteWrites.then(()=>request('/v1/site-answers',{site,book:null})).catch(()=>{}));
    return {message:`Saved answers for ${site} cleared for this profile.`};
  }
  // Stop comes before anything else: nothing is waited for first.
  if (action === 'stop' || action === 'stopFullAuto') {
    const stopped = await stopRun(id);
    traceWrites=traceWrites.then(()=>flushHumanTrace(id,'you stopped the job')).catch(()=>{});
    return stopped;
  }
  if (['complete','fullAuto'].includes(action)) await (traceWrites=traceWrites.then(()=>flushHumanTrace(id,action==='complete'?'the application was marked ended':'you started Full auto again'))).catch(()=>{});
  if (action === 'complete') {
    if (message.confirmed !== true) throw new Error('Confirm that the application ended.');
    const previous=(await runs())[id];
    if(previous?.chatTabId)await chat(previous.chatTabId,'stopResponseWatch').catch(()=>{});
    if(previous?.responseMonitor)await saveRun(id,{responseMonitor:{...previous.responseMonitor,status:'cancelled'}});
    await request(jobPath(id) + '/complete',{confirmed:true,...(['submitted','failed'].includes(message.outcome) ? {outcome:message.outcome} : {})});
    closeRunWindows(previous,300,id);
    return {message:"Application marked ended in Resume Manager. Its tabs are closed."};
  }
  if (action === 'fullAuto') return startFullAuto(id);
  if (action === 'debugScan') return debugScan(id);
  // Background checks never open windows; a step you start does.
  const run = action === 'readResume' && message.response ? (await runs())[id] || {} : ['pollAnswers','autoResume'].includes(action) ? await getRun(id) : await ensureRun(id);
  // A step you take yourself after Full auto stopped clears its "needs you" notice.
  if (run.fullAutoBlocker && !['pollAnswers','autoResume'].includes(action)) await saveRun(id,{fullAutoBlocker:null});
  if (action === 'extract') {
    await requireReady(run);
    const found = await pageJob(run.jobTabId) || {};
    const jobTab = await chrome.tabs.get(run.jobTabId);
    const tabUrl = jobTab.url || found.url || '';
    // Text guessed from the page loses the application form that follows the JD. Text that is
    // only the form (application questions) is no JD at all.
    let pageText = plainJd(found.description || '');
    if (found.found === 'page') pageText = trimApplicationForm(pageText);
    const formText = looksLikeApplicationForm(pageText);
    // Only its pay or legal notice was found: no JD either.
    const noticeText = !formText && found.found === 'page' && onlyNotices(pageText);
    const usable = !formText && !noticeText && pageText.trim().length >= 200;
    // The page is the application form: the posting is read from elsewhere, without leaving
    // the form. First the posting behind this link and behind the link Resume Manager opened
    // (the site may have moved on from it), then posting links on the page itself.
    const onForm = formText || !usable || found.found === 'page' && (found.fields || 0) >= 3;
    const opened = await request(jobPath(id)).then(job => job.url || '').catch(() => '');
    const sources = onForm ? postingFallbacks({tabUrl, openedUrl:opened, links:found.postingLinks || []}) : jdSources(tabUrl);
    if (found.greenhouseJob) sources.unshift({kind:'greenhouse', url:`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(found.greenhouseJob.board)}/jobs/${found.greenhouseJob.id}`});
    const posting = sources.length ? await postingDescription(tabUrl, {sources, renderIn:usable ? null : jobTab.windowId}).catch(() => null) : null;
    // The JD is sent as plain text: no HTML tags. The hiring company is not read from the job
    // site: it comes only from ChatGPT's resume JSON, and stays blank when ChatGPT names none.
    const base = {...found, fields:undefined, postingLinks:undefined, greenhouseJob:undefined, company:''};
    if (posting) return {job:{...base, title:posting.title || found.title, description:plainJd(posting.description), descriptionSource:posting.url},
      message:onForm ? 'This page is the application form, so the job description was read from the job posting. Check it before sending.' : 'The job description was read from the job posting. Check it before sending.'};
    // Application questions are never handed on as the JD.
    if (formText) return {job:{...base, description:'', applicationForm:true},
      message:'This page is the application form, not the job description, and the job posting could not be found from its link. Open the job posting page and click Detect JD again, or paste the description here.'};
    if (noticeText) return {job:{...base, description:''},
      message:'Only the pay or legal notice of this posting could be read, not the job description. Open the posting itself and click Detect JD again, or paste the description here.'};
    return {job:{...base, description:pageText}};
  }
  if (action === 'sendResume') {
    const job = await request(jobPath(id) + '/jd', message.job);
    const receipt = await chat(run.chatTabId,'send',job.resumePrompt,run.resumeReceipt);
    await saveRun(id,{resumeReceipt:receipt});await startResponseMonitor(id,'resume',receipt);return {message:receipt.sendUnconfirmed ? 'Prompt inserted, but sending was not confirmed. Check the ChatGPT tab before retrying.' : receipt.manualSend ? 'Prompt inserted. Press Send in ChatGPT, then read the response here.' : 'Resume prompt sent. Monitoring ChatGPT; the completed JSON will appear here for review and export.'};
  }
  if (action === 'readResume' || action === 'confirmResume') {
    const detail = await request(jobPath(id));
    let response;
    if(action==='confirmResume') {
      if(message.confirmed!==true || !run.pendingResumeResponse)throw new Error('Read and review the response first.');
      // You may edit the JSON while reviewing it: part of it or all of it. What you confirm is
      // what is exported, so it is not compared with ChatGPT's reply again.
      const edited=typeof message.response==='string' && message.response.trim() ? message.response.trim() : null;
      if(edited && edited!==run.pendingResumeResponse) {
        try {response=resumeResponse(edited);}
        catch(error) {throw new Error(`Your edited resume JSON can't be used: ${/No complete resume JSON/.test(error.message) ? 'it must be valid JSON with company, title, summary, skills, experience and education.' : error.message}`);}
      } else if(!run.pendingResumeUrl) {
        // A pasted resume: there is no ChatGPT reply to compare it with.
        response=run.pendingResumeResponse;
      } else {
        const current=await readResumeJson(run,detail.resumePrompt);
        if(current.url!==run.pendingResumeUrl || resumeResponse(current.response)!==run.pendingResumeResponse)throw new Error('The ChatGPT response changed. Click Read again and review the new response.');
        response=run.pendingResumeResponse;
      }
    } else if(message.response) response=resumeResponse(message.response);
    else {
      let result;
      // Read by hand, and ChatGPT refused over something the posting requires - in its own
      // words or as the prompt's eligibility error: the job ends as Failed with that reason,
      // the same as it would on its own.
      try {result=await readResumeJson(run,detail.resumePrompt);}
      catch(error) {
        const declined=!detail.files && refusedJob(error.reply,detail.resumePrompt);
        if(!declined)throw error;
        return declineResume(id,declined);
      }
      response=resumeResponse(result.response);
      // A revised resume replaces the exported one: always shown for review first.
      if(detail.files) {
        await saveRun(id,{pendingResumeResponse:response,pendingResumeUrl:result.url});
        return {needsResumeConfirmation:true,responsePreview:response,message:"This is ChatGPT's latest resume. Review it, then confirm to replace the exported resume (PDF and DOCX)."};
      }
      if(!result.matched) {
        await saveRun(id,{pendingResumeResponse:response,pendingResumeUrl:result.url});
        return {needsResumeConfirmation:true,responsePreview:response,message:'The response is ready, but automatic request matching was unavailable. Review the resume below and confirm it belongs to this job before exporting.'};
      }
    }
    // A resume whose JSON names no hiring company is exported as it is, with the company blank.
    const company=action==='confirmResume' && typeof message.company==='string' ? message.company.trim().slice(0,250) : '';
    // Where this resume came from, kept on the job so the file uploaded to a job site can be
    // traced back: you reviewed and confirmed it, or it is ChatGPT's reply to this job's own
    // request (a reply that could not be matched is never exported without your confirmation).
    const source=action==='confirmResume' || message.response ? 'confirmed' : 'matched';
    let job;
    try {job=await request(jobPath(id)+'/resume',{response,source,...(detail.files?{replace:true}:{}),...(company?{company}:{})});}
    catch(error) {
      const ended=await failDuplicateCompany(id,error);
      if(ended)return ended;
      throw error;
    }
    // Full auto stopped only so you could review this resume: it carries on with the application.
    if(action==='confirmResume' && run.fullAutoBlocker?.stage==='resume' && run.fullAutoBlocker.review && !detail.files) {
      await saveRun(id,{pendingResumeResponse:null,pendingResumeUrl:null,fullAuto:{active:true,stage:'questions',startedAt:Date.now()},flow:newFlow({fullAuto:true}),fullAutoBlocker:null,...(run.responseMonitor?.kind==='resume'?{responseMonitor:{...run.responseMonitor,status:'ready'}}:{})});
      flowKick(id);
      return {job,message:'Resume exported. Full auto carries on with the application.'};
    }
    // A replaced resume is uploaded again on the form, over the old file.
    await saveRun(id,{pendingResumeResponse:null,pendingResumeUrl:null,pendingResumeMatched:false,...(detail.files?{resumeUploadedUrl:null,resumeUploadedFields:[],resumeReplaced:true}:{}),...(run.responseMonitor?.kind==='resume'?{responseMonitor:{...run.responseMonitor,status:'ready'}}:{})});
    return {job,message:detail.files?'Resume replaced with the revised one. Auto-fill uploads it on the form next time.':'PDF, DOCX, and JD.txt exported by Resume Manager.'};
  }
  if (action === 'scan') return scanQuestions(id);
  if (action === 'saveAnswers') {
    await requireReady(run);
    const saved=await harvestAnswers(id,run);
    if(saved==null)throw new Error('Scan this application page first, then save its answers.');
    return {message:saved?`Saved ${saved} answer${saved===1?'':'s'} for this site. Later applications on it will reuse them.`:'Saved answers for this site are already up to date.'};
  }
  if (action === 'pollAnswers') {
    if(run.responseMonitor?.kind!=='answers' || run.responseMonitor.status!=='waiting')return {run};
    const tab=await chrome.tabs.get(run.chatTabId);
    const event=Date.now()-run.responseMonitor.startedAt>20*60*1000?'chat-response-timeout':'chat-response-ready';
    if(event==='chat-response-ready') {
      const state=await chat(run.chatTabId,'responseState',run.answerReceipt);
      if(state.generating || state.draftPending || !state.requestMatched && state.signature===run.answerReceipt?.responseBaseline)return {run};
    }
    await collectMonitoredResponse({event,id,kind:'answers',marker:run.responseMonitor.marker},{tab,url:tab.url});
    return {run:(await runs())[id]};
  }
  if (action === 'sendAnswers') {
    if (!run.fields || !run.fields.length) throw new Error('Scan questions first.');
    const answerable = answerableQuestions(run.fields);
    if (!answerable.length) throw new Error('No answerable questions were found. Upload files and complete consent or signature controls on the application.');
    const recalled = currentAnswers(run);
    // With nothing new to ask, another click retries the questions still blank.
    const fixed = new Set(run.fixedIds || []);
    const blank = answerable.filter(field=>!fixed.has(field.id) && (recalled.answers.find(item=>item.id===field.id)?.answer ?? '')==='').map(field=>field.id);
    const targets = recalled.unasked.length ? recalled.unasked : blank;
    if (!targets.length) return {message:'Every question already has an answer. Review them and fill.'};
    const {receipt,count:asked} = await askQuestions(id,run,targets);
    return {message:receipt.sendUnconfirmed ? 'Prompt inserted, but sending was not confirmed. Check the ChatGPT tab before retrying.' : receipt.manualSend ? 'Question prompt inserted. Press Send in ChatGPT, then read answers here.' : `Sent ${asked} application questions. Monitoring ChatGPT; completed answers will appear in the preview.`};
  }
  if (action === 'readAnswers') {
    // Question ids are positional, so a reply only applies to the scan it was asked about.
    if(!run.answerReceipt)throw new Error('Click Ask ChatGPT for this scan before reading answers.');
    const response=message.response ? answerJson(message.response,askedFields(run)) : (await readChatJson(run,run.answerReceipt,source=>answerJson(source,askedFields(run)))).response;
    if(run.pickFields) {
      if(run.responseMonitor?.kind==='answers')await saveRun(id,{responseMonitor:{...run.responseMonitor,status:'ready'}});
      return completePicks(id,run,response);
    }
    await collectAnswers(id,run,response);
    if(run.responseMonitor?.kind==='answers')await saveRun(id,{responseMonitor:{...run.responseMonitor,status:'ready'}});
    return {message:'Answers loaded into the preview. Edit and approve before filling.'};
  }
  if(action==='uploadResume') {
    await requireReady(run);
    const field=(run.fields || []).find(field=>field.id===message.fieldId);
    if(!field || field.type!=='file' || !field.resumeUpload || field.manualOnly)throw new Error('Scan the resume upload field first.');
    const what=await uploadResumeField(id,run,field);
    // The upload can change the form, so read it again once the site settles.
    try {
      const rescan=await scanQuestions(id);
      return {message:`Uploaded ${what}. ${rescan.message}`};
    }catch(_){
      await saveRun(id,{fields:[],answers:[],answerReceipt:null,answerFieldIds:null});
      return {message:`Uploaded ${what}. After the site finishes processing it, scan again before filling the remaining answers.`};
    }
  }
  if (action === 'fill') {
    if (message.approved !== true || !Array.isArray(message.answers)) throw new Error('Review and approve answers before filling.');
    await request(jobPath(id) + '/status',{status:'answers-reviewed'});
    const results=await fillFields(id,run,message.answers);
    await saveRun(id,{filledAt:Date.now()});
    return settleFill(id,await getRun(id),results);
  }
  if (action === 'auto') return startAutoFill(id);
  if (action === 'autoResume') {
    if(!run.autopilot?.waiting)return {run};
    const blocked=await pageBlocker(run);
    if(blocked)return {message:blocked.message,waiting:true};
    await saveRun(id,{autopilot:{...run.autopilot,waiting:null,waitingText:null}});
    await flowNewEntry(id);
    flowKick(id);
    return {message:'Carrying on with Auto-fill.'};
  }
  throw new Error('Unknown command.');
}
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if(message.event==='human-step'){addHumanStep(message.step,sender.tab?.id);return false;}
  if(message.event==='page-submitting'){rememberSubmitted(message,sender).catch(()=>{});return false;}
  if(message.event==='submit-clicked'){submitClicked(message,sender).catch(()=>{});return false;}
  // A background ChatGPT tab asks to be checked again soon: its own timers run late there.
  if(message.event==='chat-check-later') {
    if(sender.tab?.id && sender.url?.startsWith('https://chatgpt.com/'))setTimeout(()=>quietChat(sender.tab.id,'checkResponse').catch(()=>{}),Math.min(5000,Math.max(200,Number(message.delay) || 1500)));
    return false;
  }
  if(message.event==='chat-response-ready' || message.event==='chat-response-timeout' || message.event==='chat-response-error'){collectMonitoredResponse(message,sender).then(respond,error=>respond({error:error.message}));return true;}
  if (!sender.url || !sender.url.startsWith(chrome.runtime.getURL('panel.html'))) return false;
  const key = ['detail','pollAnswers'].includes(message.action) ? message.action+':'+message.id : message.id || message.action;
  if(message.action==='pollAnswers' && locks.has(key)) {
    runs().then(all=>respond({ok:true,run:all[message.id] || {},pending:true}),error=>respond({error:error.message}));return true;
  }
  // Stop never waits for the step it is there to stop.
  if(message.action==='stop' || message.action==='stopFullAuto') {
    command(message).then(result=>respond({ok:true,...result}),error=>respond({error:error.message || String(error)}));return true;
  }
  if (halts.has(key)) {respond({error:'This job is still stopping. Try again in a moment.'});return false;}
  if (locks.has(key)) {respond({error:'This step is already running. Please wait.'});return false;}
  locks.add(key);
  command(message).then(result => {locks.delete(key);respond({ok:true,...result});},error => {locks.delete(key);respond({error:error.message || String(error)});});
  return true;
});
chrome.action.onClicked.addListener(tab => {
  // open() must run directly in the toolbar gesture, before awaiting storage or network calls.
  chrome.sidePanel.open({windowId:tab.windowId}).catch(error => console.error('Side panel:',error));
  if (tab && /^https?:/.test(tab.url || '') && new URL(tab.url).hostname !== 'chatgpt.com') chrome.storage.session.set({suggestedTab:{id:tab.id,url:tab.url}});
  startWatcher();
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'heartbeat') {resumeResponseMonitors();checkWaitingReplies().catch(() => {});resumeSubmitWatches().catch(() => {});confirmSubmittedJobs().catch(() => {});flowHeartbeat().catch(() => {});startWatcher();request('/v1/state').then(state => {rememberAppArea(state);return openNewAssignments(state);}).catch(() => {});}
});
chrome.runtime.onStartup.addListener(() => {chrome.alarms.create('heartbeat',{periodInMinutes:0.5});startWatcher();flowHeartbeat().catch(() => {});});
chrome.runtime.onInstalled.addListener(() => {chrome.alarms.create('heartbeat',{periodInMinutes:0.5});startWatcher();});
startWatcher();

resumeResponseMonitors();
