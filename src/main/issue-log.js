// The issue log: why a job could not be automated, kept so a bug can be found and fixed.
//
// Every problem a job meets (a "Needs you" stop, an error, a field the extension could not
// fill) is written as one JSON line to logs/issues-YYYY-MM-DD.jsonl in the app's data folder,
// together with the job site, the stage it happened at and what the page offered. Each job's
// final outcome is written too, so a site's record shows what worked as well as what did not.
//
// The report (buildReport) reads the jobs the app keeps and these lines, and says per site:
// how many jobs ran fully automatically, which ones stopped and exactly why, which job pages'
// descriptions could not be read, and which fields failed and with what error.
//
// Nothing secret is written: the job-site password and emailed codes never reach the log, and
// the profile's email, phone and street are masked wherever they appear. URLs keep their host
// and path only (query strings carry sign-in tokens on some sites, iCIMS among them).
const fs = require('node:fs');
const path = require('node:path');

const KEEP_DAYS = 14;
// Page snapshots (the extension's safe copy of the page's markup) are kept in
// logs/snapshots/DAY/, at most this much in all: the oldest days go first.
const MAX_SNAPSHOT_BYTES = 300 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const LOG_VERSION = 1;

// Which application system a job page belongs to, by its host. Anything else is its own host.
const ATS = [
  [/myworkday(?:jobs|site)\.com$/, 'Workday'], [/icims\.com$/, 'iCIMS'], [/greenhouse\.io$/, 'Greenhouse'],
  [/lever\.co$/, 'Lever'], [/ashbyhq\.com$/, 'Ashby'], [/jobvite\.com$/, 'Jobvite'],
  [/smartrecruiters\.com$/, 'SmartRecruiters'], [/taleo\.net$/, 'Taleo'], [/successfactors\.(?:com|eu)$|\bsapsf\./, 'SuccessFactors'],
  [/oraclecloud\.com$/, 'Oracle Recruiting'], [/saashr\.com$|ultipro\.com$|\bukg\b/, 'UKG'], [/bamboohr\.com$/, 'BambooHR'],
  [/workable\.com$/, 'Workable'], [/rippling\.com$/, 'Rippling'], [/paylocity\.com$/, 'Paylocity'], [/(?:^|\.)adp\.com$/, 'ADP'],
  [/dayforcehcm\.com$/, 'Dayforce'], [/applytojob\.com$/, 'JazzHR'], [/breezy\.hr$/, 'Breezy'], [/recruitee\.com$/, 'Recruitee'],
  [/teamtailor\.com$/, 'Teamtailor'], [/eightfold\.ai$/, 'Eightfold'], [/avature\.net$/, 'Avature'], [/phenompeople\.com$/, 'Phenom'],
];
function siteOf(url) {
  let host = '', pathname = '';
  try {const parsed = new URL(url);host = parsed.hostname.toLowerCase();pathname = parsed.pathname;} catch (_) { /* no usable URL */ }
  const ats = (ATS.find(([pattern]) => pattern.test(host)) || [])[1] || '';
  return {ats: ats || 'Other', host, path: pathname.slice(0, 200), key: ats || host || 'unknown'};
}

// What kind of problem a message describes. The first that fits wins, so specific kinds come
// before general ones.
const CATEGORIES = [
  ['debug-scan', /^site scan you asked for/i, 'Site scan (you asked for it)'],
  ['human-steps', /^what you did after automation stopped/i, 'What you did after automation stopped'],
  ['posting-gone', /job posting no longer exists/i, 'Job posting no longer exists'],
  ['stopped-by-you', /stopped by you/i, 'Stopped by you'],
  ['marked-failed', /^marked failed: (?:no resume was exported|marked failed)$/i, 'Marked failed by you'],
  ['jd-not-read', /no job description was found|job description (?:could not be|was not) read|job description is empty|job description read from the page looks incomplete|description (?:is )?too short/i, 'Job description not read'],
  ['eligibility', /no resume for this job|security clearance|onsite or hybrid|without a fully remote|not eligible/i, 'Not eligible (ChatGPT error JSON)'],
  ['duplicate-company', /folder named .* already exists/i, 'Company folder already exists'],
  ['hiring-company', /hiring company/i, 'Hiring company missing'],
  ['resume-export', /resume (?:could not be exported|export failed)/i, 'Resume export failed'],
  ['resume-review', /review the resume chatgpt wrote|read and review the response first/i, 'Paused for your resume review'],
  ['chatgpt-no-json', /no (?:resume|answers) json/i, 'ChatGPT reply had no JSON'],
  ['chatgpt-composer', /composer not found|unsent draft|draft, but its full text/i, 'ChatGPT box not usable (sign-in, draft)'],
  ['chatgpt-timeout', /collection timed out|not collected/i, 'ChatGPT reply not collected'],
  ['chatgpt', /chatgpt|sending was not confirmed|prompt inserted/i, 'ChatGPT step'],
  ['already-ended', /already marked ended/i, 'Job already ended'],
  ['window-closed', /window was closed|no window with id|no tab with id/i, 'Job window closed'],
  ['page-loading', /still loading/i, 'Page still loading'],
  ['questions-changed', /questions? changed|question scan was cleared/i, 'Questions changed while filling'],
  ['captcha', /captcha/i, 'CAPTCHA'],
  ['verify-link', /verification link|link in the (?:verification |verify )?e-?mail|verify(?:ing)? (?:the |your )?(?:account|e-?mail) by (?:its|the) link/i, 'Emailed verification link'],
  ['verification-code', /verification|one-time|\bcode\b[^.]*(?:e-?mail|sent)|(?:e-?mail|sent)[^.]*\bcode\b/i, 'Emailed verification code'],
  ['sign-in', /\baccount\b|sign.?in|log ?in|password/i, 'Sign-in / account'],
  ['no-form', /no application questions were found|open the application form/i, 'Application form not reached'],
  ['resume-upload', /resume not uploaded|upload/i, 'Resume upload'],
  ['submit-unconfirmed', /not confirmed submitted|no submit or apply button/i, 'Submit not confirmed'],
  ['step-did-not-move', /did not move on/i, 'Next clicked, form did not move on'],
  ['field-fill', /needs attention|no answer available|complete yourself|choose it manually|check (?:this field )?manually|rescan/i, 'Fields not filled'],
  ['page', /error page|page changed|frame with id/i, 'Page error'],
];
function categorize(message) {
  const found = CATEGORIES.find(([, pattern]) => pattern.test(message || ''));
  return found ? found[0] : 'other';
}
const CATEGORY_NAMES = Object.fromEntries([...CATEGORIES.map(([key, , name]) => [key, name]), ['other', 'Other']]);

// The fields a stop message names: "Needs attention: Degree (school 1) (No matching dropdown
// option appeared. ...); Postal Code (...)", "No answer available: Phone Extension; GPA".
function splitTop(list) {
  const parts = [];let depth = 0, start = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth = Math.max(0, depth - 1);
    else if (list[i] === ';' && !depth) {parts.push(list.slice(start, i).trim());start = i + 1;}
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}
function fieldsIn(message) {
  const fields = [];
  const text = String(message || '');
  const attention = /Needs attention: (.*?)(?:\.\s+(?=No answer available|Complete yourself|This is the last|Stopped before|Fix those|Auto-click|Clicked|$)|$)/.exec(text);
  if (attention) for (const part of splitTop(attention[1].replace(/\.$/, ''))) {
    // The last bracketed group is the error; anything before it is the question.
    let depth = 0, open = -1;
    for (let i = part.length - 1; i >= 0; i--) {
      if (part[i] === ')') depth++;
      else if (part[i] === '(') {depth--;if (!depth) {open = i;break;}}
    }
    if (open > 0 && part.endsWith(')')) fields.push({label:part.slice(0, open).trim(), error:part.slice(open + 1, -1).trim()});
    else fields.push({label:part, error:''});
  }
  const blank = /No answer available: (.*?)(?:\.\s|\.$|$)/.exec(text);
  if (blank) for (const label of splitTop(blank[1])) fields.push({label, error:'No answer available'});
  const manual = /Complete yourself: (.*?)(?:\.\s|\.$|$)/.exec(text);
  if (manual) for (const label of splitTop(manual[1])) fields.push({label, error:'Left for you to complete'});
  return fields;
}

// Values that must never be written: the profile's own contact facts and the site password.
function masker(secrets = []) {
  const known = [...new Set(secrets.map(value => String(value || '').trim()).filter(value => value.length >= 4))]
    .sort((a, b) => b.length - a.length);
  return value => {
    let out = String(value ?? '');
    for (const secret of known) out = out.split(secret).join('<masked>');
    return out
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
      .replace(/(?<![\d/])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/g, '<phone>')
      .replace(/https?:\/\/[^\s"'<>)]+/g, url => {const site = siteOf(url);return site.host ? `https://${site.host}${site.path}` : '<url>';});
  };
}
function maskDeep(value, mask, depth = 0) {
  if (depth > 6) return null;
  if (typeof value === 'string') return mask(value).slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 60).map(item => maskDeep(item, mask, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      // Never kept, whatever is in them.
      if (/password|secret|token|cookie|code$|^code|base64/i.test(key)) continue;
      out[key] = maskDeep(item, mask, depth + 1);
    }
    return out;
  }
  return typeof value === 'number' || typeof value === 'boolean' || value === null ? value : null;
}

const dayOf = time => new Date(time).toISOString().slice(0, 10);

function createIssueLog({dir, now = Date.now, appVersion = ''} = {}) {
  function files() {
    try {return fs.readdirSync(dir).filter(name => /^issues-\d{4}-\d{2}-\d{2}(?:-\d+)?\.jsonl$/.test(name)).sort();}
    catch (_) {return [];}
  }
  // Older than KEEP_DAYS days: removed. Snapshots past their size limit too, oldest first.
  const snapshotRoot = () => path.join(dir, 'snapshots');
  function snapshotDays() {try {return fs.readdirSync(snapshotRoot()).filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();} catch (_) {return [];}}
  function prune() {
    const oldest = dayOf(now() - KEEP_DAYS * 86400000);
    for (const name of files()) if (name.slice(7, 17) < oldest) {try {fs.unlinkSync(path.join(dir, name));} catch (_) { /* tried again later */ }}
    const days = snapshotDays().map(day => {
      const folder = path.join(snapshotRoot(), day);
      let bytes = 0;try {for (const name of fs.readdirSync(folder)) bytes += fs.statSync(path.join(folder, name)).size;} catch (_) { /* gone */ }
      return {day, folder, bytes};
    });
    let total = days.reduce((sum, item) => sum + item.bytes, 0);
    for (const item of days) {
      if (item.day >= oldest && total <= MAX_SNAPSHOT_BYTES) continue;
      try {fs.rmSync(item.folder, {recursive:true, force:true});total -= item.bytes;} catch (_) { /* tried again later */ }
    }
  }
  // The extension's snapshot as one HTML file: what was recorded, each failed field's block,
  // any list open on the page, then the form. Masked again here, with this profile's facts.
  function saveSnapshot(shot, mask, line) {
    if (!shot || typeof shot !== 'object') return '';
    const piece = value => mask(typeof value === 'string' ? value : '').slice(0, 450000);
    const day = line.at.slice(0, 10);
    const name = `${line.at.slice(11, 19).replace(/:/g, '')}-${String(line.job.id || 'job').replace(/[^\w-]/g, '').slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}.html`;
    const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const fields = shot.fields && typeof shot.fields === 'object' ? Object.entries(shot.fields).slice(0, 12) : [];
    const labels = new Map((line.fields || []).map(field => [field && field.localId, field && field.label]));
    const html = [
      '<!doctype html><meta charset="utf-8">',
      `<title>${escape(mask(line.text).slice(0, 120))}</title>`,
      '<!-- Resume Manager issue snapshot. Typed values were removed on the page; contact facts are masked. -->',
      `<pre>${escape(JSON.stringify({at:line.at, job:line.job, site:line.site, stage:line.stage, category:line.category, text:line.text, page:mask(shot.url || ''), title:mask(shot.title || ''), pageTools:shot.version ?? null}, null, 1))}</pre>`,
      ...fields.map(([id, markup], index) => `<h2>Field ${index + 1}${labels.get(id) ? ': ' + escape(labels.get(id)) : ''}</h2>\n${piece(markup)}`),
      ...(Array.isArray(shot.lists) ? shot.lists.slice(0, 4).map((markup, index) => `<h2>Open list ${index + 1}</h2>\n${piece(markup)}`) : []),
      `<h2>Page</h2>\n${piece(shot.page)}`,
    ].join('\n');
    const folder = path.join(snapshotRoot(), day);
    fs.mkdirSync(folder, {recursive:true});
    fs.writeFileSync(path.join(folder, name), html, {encoding:'utf8', mode:0o600});
    return `snapshots/${day}/${name}`;
  }
  let prunedOn = '';
  // Writes one record. A full day's file goes on in issues-DAY-2.jsonl and so on.
  function record(entry, {secrets = []} = {}) {
    if (!dir) return null;
    // Your own steps are recorded only with debug logging on.
    if (entry.category === 'human-steps' && !debug()) return null;
    try {
      fs.mkdirSync(dir, {recursive:true});
      const today = dayOf(now());
      if (prunedOn !== today) {prunedOn = today;prune();}
      const mask = masker(secrets);
      const site = siteOf(entry.url || '');
      const text = mask(entry.text || '').slice(0, 2000);
      const line = {
        v:LOG_VERSION, at:new Date(now()).toISOString(), kind:entry.kind || 'event',
        job:{id:entry.jobId || '', company:mask(entry.company || ''), title:mask(entry.title || '')},
        site:{ats:site.ats, host:site.host, path:site.path},
        stage:entry.stage || '', category:entry.category || categorize(text), level:entry.level || '',
        text, fields:entry.fields ? maskDeep(entry.fields, mask) : fieldsIn(text),
        ...(entry.detail ? {detail:maskDeep(entry.detail, mask)} : {}),
        versions:{app:appVersion, ...(entry.versions ? maskDeep(entry.versions, mask) : {})},
      };
      if (entry.snapshot && (entry.category === 'debug-scan' || debug())) {try {const saved = saveSnapshot(entry.snapshot, mask, line);if (saved) line.snapshot = saved;} catch (_) { /* the record is kept without it */ }}
      let name = `issues-${today}.jsonl`;
      for (let part = 2; part < 50; part++) {
        let size = 0;try {size = fs.statSync(path.join(dir, name)).size;} catch (_) { /* new file */ }
        if (size < MAX_FILE_BYTES) break;
        name = `issues-${today}-${part}.jsonl`;
      }
      fs.appendFileSync(path.join(dir, name), JSON.stringify(line) + '\n', {encoding:'utf8', mode:0o600});
      return line;
    } catch (_) {return null;} // logging must never break a job
  }
  // Every record kept, oldest first.
  function read() {
    const out = [];
    for (const name of files()) {
      let content = '';try {content = fs.readFileSync(path.join(dir, name), 'utf8');} catch (_) {continue;}
      for (const line of content.split('\n')) {if (line.trim()) try {out.push(JSON.parse(line));} catch (_) { /* a torn line */ }}
    }
    return out;
  }
  // Debug logging: page snapshots and the steps you take after a stop. On unless turned off
  // (Site results window); kept in logs/settings.json, which Clear logs leaves in place. Off,
  // the log still says why each job stopped, without the pages. A Scan job site you press
  // yourself keeps its snapshot either way.
  const settingsFile = () => path.join(dir, 'settings.json');
  function debug() {try {return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).debug !== false;} catch (_) {return true;}}
  function setDebug(on) {
    try {fs.mkdirSync(dir, {recursive:true});fs.writeFileSync(settingsFile(), JSON.stringify({debug:on !== false}), {encoding:'utf8', mode:0o600});} catch (_) { /* stays as it was */ }
    return debug();
  }
  // What the logs take on disk.
  function sizeOf(target) {
    let bytes = 0, count = 0;
    try {
      const stat = fs.statSync(target);
      if (!stat.isDirectory()) return {bytes:stat.size, count:1};
      for (const name of fs.readdirSync(target)) {const inner = sizeOf(path.join(target, name));bytes += inner.bytes;count += inner.count;}
    } catch (_) { /* gone */ }
    return {bytes, count};
  }
  function usage() {
    const logs = files().reduce((sum, name) => sum + sizeOf(path.join(dir, name)).bytes, 0);
    const snaps = sizeOf(snapshotRoot());
    return {bytes:logs + snaps.bytes, logBytes:logs, snapshotBytes:snaps.bytes, logFiles:files().length, snapshots:snaps.count, debug:debug()};
  }
  // Clear logs: every issue record and page snapshot. Jobs, their history and Site results
  // (kept with the jobs, not here) stay.
  function clear() {
    const before = usage();
    for (const name of files()) {try {fs.unlinkSync(path.join(dir, name));} catch (_) { /* in use: left */ }}
    try {fs.rmSync(snapshotRoot(), {recursive:true, force:true});} catch (_) { /* left */ }
    const after = usage();
    return {...after, freed:Math.max(0, before.bytes - after.bytes)};
  }
  return {record, read, dir, debug, setDebug, usage, clear, files:() => files().map(name => path.join(dir, name))};
}

// ---------- The report ----------
const AUTO_SUBMIT = /Form filled and ".*" clicked|Clicked ".*"\. Confirming/;
const USER_STEP = /^You started: (?!Auto-fill|Full auto|Detect JD|Confirm resume|Use revised resume)/;
function jobResult(job) {
  const events = job.events || [];
  const texts = events.map(event => event.text || '');
  if (job.outcome === 'submitted') {
    const auto = texts.some(text => AUTO_SUBMIT.test(text));
    return auto ? 'auto-submitted' : 'submitted-by-you';
  }
  if (job.outcome === 'failed' || job.status === 'completed') return 'failed';
  return 'open';
}
// The stops a job met, from its own history: every "Needs you", error and refusal, in order.
function jobStops(job) {
  const stops = [];
  for (const event of job.events || []) {
    const text = String(event.text || '');
    if (USER_STEP.test(text) || /^(?:Marked ended|Submitted:)/.test(text)) continue;
    if (event.level !== 'attention' && event.level !== 'error' && !/^Needs you:|stopped at|^Marked failed:/i.test(text)) continue;
    const clean = text.replace(/^(?:Needs you:|Auto-fill:|fullAuto:|Mark as failed:)\s*/i, '');
    // A note, not a stop: the resume came from the conversation's newest reply.
    if (/^Resume written from /i.test(clean)) continue;
    if (!stops.some(stop => stop.text === clean)) stops.push({at:event.at, text:clean, category:categorize(clean)});
  }
  return stops;
}
const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const when = time => time ? new Date(time).toISOString().replace('T', ' ').slice(0, 16) : '';
function count(map, key, by = 1) {map.set(key, (map.get(key) || 0) + by);return map;}

function buildReport({jobs = [], issues = [], appVersion = '', generatedAt = Date.now(), secrets = []} = {}) {
  const mask = masker(secrets);
  const rows = jobs.map(job => {
    const site = siteOf(job.url || '');
    const stops = jobStops(job).map(stop => ({...stop, text:mask(stop.text)}));
    const texts = (job.events || []).map(event => event.text || '');
    const jdRead = texts.some(text => /^Job description read/.test(text)) || !!job.jd;
    const jdMissing = !jdRead && stops.some(stop => stop.category === 'jd-not-read');
    return {job, site, stops, result:jobResult(job), jdMissing, company:mask(job.company || ''), title:mask(job.title || ''), link:site.host ? `${site.host}${site.path}` : ''};
  });
  const bySite = new Map();
  for (const row of rows) {if (!bySite.has(row.site.key)) bySite.set(row.site.key, []);bySite.get(row.site.key).push(row);}
  const sites = [...bySite.entries()].sort((a, b) => b[1].length - a[1].length);
  const lines = [];
  const first = Math.min(...jobs.map(job => job.createdAt || Infinity)), last = Math.max(...jobs.map(job => job.completedAt || job.createdAt || 0));
  const total = result => rows.filter(row => row.result === result).length;
  lines.push('# Resume Manager issue report', '');
  lines.push(`Generated ${when(generatedAt)} UTC by Resume Manager ${appVersion}. ${jobs.length} jobs${Number.isFinite(first) ? `, ${when(first)} to ${when(last)}` : ''}.`, '');
  lines.push('How to read it: "Automated" jobs were filled and submitted with no help. "Finished by you" were submitted after Auto-fill stopped. Each stop is quoted exactly as the app recorded it; field problems list the question and the error the extension gave.', '');
  lines.push('## Summary', '');
  lines.push(`- Automated end to end: ${total('auto-submitted')}`, `- Finished by you: ${total('submitted-by-you')}`, `- Failed: ${total('failed')}`, `- Still open: ${total('open')}`, `- Job description not read: ${rows.filter(row => row.jdMissing).length}`, '');

  lines.push('## By site', '');
  lines.push('| Site | Jobs | Automated | Finished by you | Failed | Open | JD not read | Main reasons it stopped |', '|---|---|---|---|---|---|---|---|');
  for (const [key, list] of sites) {
    const reasons = new Map();
    for (const row of list) for (const category of new Set(row.stops.map(stop => stop.category))) count(reasons, category);
    const top = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([category, n]) => `${CATEGORY_NAMES[category]} (${n})`).join('; ');
    const n = result => list.filter(row => row.result === result).length;
    lines.push(`| ${cell(key)} | ${list.length} | ${n('auto-submitted')} | ${n('submitted-by-you')} | ${n('failed')} | ${n('open')} | ${list.filter(row => row.jdMissing).length} | ${cell(top) || '-'} |`);
  }
  lines.push('');

  const noJd = rows.filter(row => row.jdMissing);
  lines.push('## Job descriptions that could not be read', '');
  if (!noJd.length) lines.push('None.', '');
  else {
    lines.push('| Site | Page | Company / title | Recorded |', '|---|---|---|---|');
    for (const row of noJd) lines.push(`| ${cell(row.site.key)} | ${cell(row.link)} | ${cell(row.company || row.title || '-')} | ${cell(row.stops.find(stop => stop.category === 'jd-not-read')?.text)} |`);
    lines.push('');
  }

  lines.push('## Why automation stopped, by site', '');
  for (const [key, list] of sites) {
    const stopped = list.filter(row => row.stops.length && row.result !== 'auto-submitted');
    if (!stopped.length) continue;
    lines.push(`### ${key} (${stopped.length} of ${list.length} jobs stopped)`, '');
    const byCategory = new Map();
    for (const row of stopped) for (const stop of row.stops) {
      if (!byCategory.has(stop.category)) byCategory.set(stop.category, []);
      byCategory.get(stop.category).push({row, stop});
    }
    for (const [category, items] of [...byCategory.entries()].sort((a, b) => b[1].length - a[1].length)) {
      lines.push(`**${CATEGORY_NAMES[category]}** - ${items.length}`, '');
      if (category === 'field-fill' || category === 'step-did-not-move') {
        const fields = new Map();
        for (const {stop} of items) for (const field of fieldsIn(stop.text)) count(fields, `${field.label.replace(/\((?:school|job) \d+\)/, '').trim()} - ${field.error}`);
        if (fields.size) for (const [what, n] of [...fields.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) lines.push(`- ${what} (${n})`);
      }
      for (const {row, stop} of items.slice(-5)) lines.push(`- ${when(stop.at)} ${row.company || row.title || 'job'} - ${row.link}: "${cell(stop.text).slice(0, 500)}"`);
      lines.push('');
    }
  }

  // Every field that failed, across sites: the fixes with the most effect come first.
  const fields = new Map();
  for (const row of rows) for (const stop of row.stops) for (const field of fieldsIn(stop.text)) {
    if (field.error === 'No answer available' || field.error === 'Left for you to complete') continue;
    const key = `${field.label.replace(/\((?:school|job) \d+\)/, '').trim()}\u0000${field.error}`;
    if (!fields.has(key)) fields.set(key, {n:0, sites:new Set()});
    const entry = fields.get(key);entry.n++;entry.sites.add(row.site.key);
  }
  lines.push('## Field failures, all sites', '');
  if (!fields.size) lines.push('None.', '');
  else {
    lines.push('| Question | Error | Times | Sites |', '|---|---|---|---|');
    for (const [key, entry] of [...fields.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 60)) {
      const [label, error] = key.split('\u0000');
      lines.push(`| ${cell(label)} | ${cell(error)} | ${entry.n} | ${cell([...entry.sites].join(', '))} |`);
    }
    lines.push('');
  }

  // What the extension saw on the page when a field failed: the control, the answer tried and
  // the options the site offered. Present for jobs run since the issue log began.
  const detailed = issues.filter(issue => (issue.kind === 'field' || issue.detail) && !['debug-scan', 'human-steps'].includes(issue.category));
  lines.push('## Page details recorded by the extension', '');
  if (!detailed.length) lines.push('None yet: these are recorded for jobs run from this version on.', '');
  else {
    const bySiteIssue = new Map();
    for (const issue of detailed) {const key = issue.site?.ats === 'Other' ? issue.site.host : issue.site?.ats || 'unknown';if (!bySiteIssue.has(key)) bySiteIssue.set(key, []);bySiteIssue.get(key).push(issue);}
    for (const [key, list] of bySiteIssue) {
      lines.push(`### ${key}`, '', '```json');
      for (const issue of list.slice(-40)) lines.push(JSON.stringify({at:issue.at, job:issue.job?.company, page:`${issue.site?.host || ''}${issue.site?.path || ''}`, stage:issue.stage, category:issue.category, text:issue.text, fields:issue.fields, detail:issue.detail, snapshot:issue.snapshot || null, versions:issue.versions}));
      lines.push('```', '');
    }
  }

  // Scan job site (the extension's debug button) and the steps you took yourself after
  // automation stopped: newest first, each in full in issues.jsonl.
  const scans = issues.filter(issue => issue.category === 'debug-scan' || issue.category === 'human-steps').slice(-30).reverse();
  lines.push('## Site scans and your own steps', '');
  if (!scans.length) lines.push('None yet. When a site is not read or Full auto stops, press Scan job site in the extension; your own steps after a stop are recorded by themselves.', '');
  for (const issue of scans) {
    lines.push(`### ${when(issue.at)} ${CATEGORY_NAMES[issue.category]} - ${issue.job?.company || issue.job?.title || 'job'} (${issue.site?.host || ''}${issue.site?.path || ''})`, '', issue.text, '');
    if (issue.snapshot) lines.push(`Page snapshot: ${issue.snapshot}`, '');
    if (issue.category === 'human-steps') {
      const steps = (issue.detail?.steps || []).flat();
      if (issue.detail?.startedBecause) lines.push(`Started because: ${issue.detail.startedBecause}`, '');
      lines.push('```json', ...steps.map(step => JSON.stringify(step)), '```', '');
    } else lines.push('```json', JSON.stringify({fields:issue.fields, detail:issue.detail, versions:issue.versions}, null, 1).slice(0, 60000), '```', '');
  }

  // Each job that did not run through, with its stops in order.
  const notAuto = rows.filter(row => row.result !== 'auto-submitted' && row.stops.length).sort((a, b) => (b.job.createdAt || 0) - (a.job.createdAt || 0)).slice(0, 200);
  lines.push('## Jobs that needed help (newest first)', '');
  for (const row of notAuto) {
    lines.push(`- **${cell(row.company || row.title || 'Job')}** (${row.site.key}, ${row.result}) ${row.link}`);
    for (const stop of row.stops.slice(-6)) lines.push(`  - ${when(stop.at)} [${CATEGORY_NAMES[stop.category]}] ${cell(stop.text).slice(0, 600)}`);
  }
  lines.push('');
  return lines.join('\n');
}

// ---------- Site results ----------
// How well each site runs, for the app's Site results table: over the last `days` days, the
// jobs that ended there and how (automated end to end, finished by you, failed), the share
// automated this week against the weeks before, and the reason it stops most. A site that ran
// on its own before and has stopped doing so this week is flagged: the site most likely changed,
// and it is the first thing to look at in the issue log.
const DAY_MS = 86400000;
function siteStats(jobs = [], {now = Date.now(), days = 30} = {}) {
  const since = now - days * DAY_MS, weekStart = now - 7 * DAY_MS;
  const sites = new Map();
  for (const job of jobs) {
    const at = job.completedAt || job.createdAt || 0;
    if (at < since) continue;
    const result = jobResult(job);
    const site = siteOf(job.url || '');
    if (!sites.has(site.key)) sites.set(site.key, {site:site.key, ats:site.ats, jobs:0, automated:0, byYou:0, failed:0, open:0, week:{ended:0, automated:0}, before:{ended:0, automated:0}, reasons:new Map(), last:0});
    const entry = sites.get(site.key);
    entry.jobs++;entry.last = Math.max(entry.last, at);
    if (result === 'auto-submitted') entry.automated++;
    else if (result === 'submitted-by-you') entry.byYou++;
    else if (result === 'failed') entry.failed++;
    else entry.open++;
    // Only jobs that went through count towards how often a site runs on its own: a job you
    // marked failed (expired, not for you) says nothing about the automation.
    if (result === 'auto-submitted' || result === 'submitted-by-you') {
      const window = at >= weekStart ? entry.week : entry.before;
      window.ended++;if (result === 'auto-submitted') window.automated++;
    }
    if (result !== 'auto-submitted') for (const category of new Set(jobStops(job).map(stop => stop.category)))
      if (!['resume-review', 'marked-failed', 'stopped-by-you', 'already-ended'].includes(category)) count(entry.reasons, category);
  }
  const share = window => window.ended ? Math.round(100 * window.automated / window.ended) : null;
  return [...sites.values()].map(entry => {
    const submitted = entry.automated + entry.byYou;
    const top = [...entry.reasons.entries()].sort((a, b) => b[1] - a[1])[0];
    const before = share(entry.before), week = share(entry.week);
    return {
      site:entry.site, ats:entry.ats, jobs:entry.jobs, automated:entry.automated, byYou:entry.byYou, failed:entry.failed, open:entry.open,
      rate:submitted ? Math.round(100 * entry.automated / submitted) : null, week, before,
      topReason:top ? {category:top[0], name:CATEGORY_NAMES[top[0]], count:top[1]} : null,
      // Ran on its own at least twice before, and this week at least two went through and none
      // (or far fewer) on their own.
      changed:entry.before.automated >= 2 && before >= 30 && entry.week.ended >= 2 && week <= before / 3,
      last:entry.last,
    };
  }).sort((a, b) => (b.changed - a.changed) || (b.jobs - a.jobs));
}

module.exports = {createIssueLog, buildReport, siteStats, siteOf, categorize, fieldsIn, masker, jobResult, jobStops, CATEGORY_NAMES};
