'use strict';
// Questions for you: every question a job left blank or for you, from all jobs, in one list per
// profile, so each is answered once. An answer you give is saved to the profile's "My answers"
// (by the window that holds the profile, see extension-workspace.js), where every job after it
// uses it and where it stays editable and deletable. The same question in other words (one
// wording inside the other) is one entry. Kept in its own small file, apart from the issue log,
// so clearing the logs does not lose what is still waiting for an answer.
const fs = require('node:fs');
const path = require('node:path');

const MAX_ITEMS = 300, MAX_JOBS = 30;
// A question as words only: "Are you 18 or older? *" -> "are you 18 or older".
const norm = text => String(text || '').toLowerCase().replace(/\(required\)|\*|required$/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const clean = text => String(text || '').replace(/\s*\*\s*$/, '').replace(/\s*\(required\)\s*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 300);
// Not questions you answer: files, passwords, the digits of an emailed code.
const NOT_A_QUESTION = /^(?:digit \d+(?: of \d+)?|resume|cv|cover letter|attach(?:ment)?s?|upload.*|password|confirm password|select|choose|month|year|day)$|captcha/i;
// A fill cut short by the page itself, not a question that needs an answer from you.
const NOT_ABOUT_THE_ANSWER = /page changed|frame with id|questions? changed|scan was cleared|window was closed|no tab with id|still loading|error page/i;
const valueText = value => Array.isArray(value) ? value.join('; ') : value == null ? '' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);

function createAnswerInbox({file, now = Date.now}) {
  let state = {profiles: {}};
  try {const read = JSON.parse(fs.readFileSync(file, 'utf8'));if (read && typeof read.profiles === 'object') state = read;} catch (_) { /* a new inbox */ }
  let timer = null;
  function persist() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      try {fs.mkdirSync(path.dirname(file), {recursive: true});const temp = `${file}.tmp`;fs.writeFileSync(temp, JSON.stringify(state));fs.renameSync(temp, file);} catch (_) { /* kept in memory */ }
    }, 400);
  }
  const itemsOf = profileId => (state.profiles[profileId] = state.profiles[profileId] || {});
  // The entry a question belongs to: the same words, or one wording inside the other.
  function findKey(items, key) {
    if (items[key]) return key;
    if (key.length < 12) return '';
    return Object.keys(items).find(other => other.length >= 12 && (other.includes(key) || key.includes(other))) || '';
  }
  // Fields a job reported it could not fill or left for you (fieldSnapshot in background.js).
  function note(profileId, job, fields, {host = '', at = now()} = {}) {
    if (!profileId || !Array.isArray(fields)) return;
    const items = itemsOf(profileId);
    let changed = false;
    for (const field of fields) {
      if (!field || field.type === 'file' || field.type === 'password' || NOT_ABOUT_THE_ANSWER.test(field.error || '')) continue;
      // Only questions that got no answer: one that had an answer the site would not take is a
      // fill problem (the issue log has it), and an answer typed here would not change it.
      if (valueText(field.answer).trim()) continue;
      const question = clean(field.label), key = norm(question);
      if (key.length < 3 || NOT_A_QUESTION.test(question)) continue;
      const found = findKey(items, key);
      const item = found ? items[found] : (items[key] = {key, question, count: 0, jobs: [], sites: {}, companies: [], firstAt: at, status: 'open'});
      if (!item.jobs.includes(job.id)) {
        item.jobs = [...item.jobs, job.id].slice(-MAX_JOBS);
        item.count = (item.count || 0) + 1;
        if (host) item.sites[host] = (item.sites[host] || 0) + 1;
        if (job.company && !item.companies.includes(job.company)) item.companies = [...item.companies, job.company].slice(-10);
      }
      // A question you answered that a later job still could not fill: your answer did not fit.
      if (item.status === 'answered' && at - (item.answeredAt || 0) > 60000 && item.lastJob !== job.id) {item.status = 'open';item.reopened = true;}
      item.lastJob = job.id;
      item.lastAt = Math.max(item.lastAt || 0, at);
      item.required = !!field.required || !!item.required;
      if (Array.isArray(field.options) && field.options.length) item.options = field.options.slice(0, 40).map(option => String(option).slice(0, 160));
      const tried = valueText(field.answer);
      item.tried = tried ? tried.slice(0, 200) : item.tried || '';
      item.why = String(field.error || '').slice(0, 200);
      changed = true;
    }
    if (!changed) return;
    // The oldest answered or dismissed entries go first when the list is full.
    const keys = Object.keys(items);
    if (keys.length > MAX_ITEMS) {
      const order = keys.sort((a, b) => (items[a].status === 'open') - (items[b].status === 'open') || (items[a].lastAt || 0) - (items[b].lastAt || 0));
      for (const key of order.slice(0, keys.length - MAX_ITEMS)) delete items[key];
    }
    persist();
  }
  function list(profileId) {
    const items = Object.values(itemsOf(profileId));
    const rank = item => item.status === 'open' ? 0 : item.status === 'answered' ? 1 : 2;
    return items.sort((a, b) => rank(a) - rank(b) || (b.required - a.required) || b.count - a.count || (b.lastAt || 0) - (a.lastAt || 0))
      .map(item => ({...item, sites: Object.entries(item.sites || {}).sort((a, b) => b[1] - a[1]).map(([host]) => host).slice(0, 5)}));
  }
  function set(profileId, key, patch) {
    const item = itemsOf(profileId)[key];
    if (!item) throw Object.assign(new Error('That question is no longer in the list.'), {status: 404});
    Object.assign(item, patch);
    persist();
    return list(profileId);
  }
  const answered = (profileId, key, answer) => set(profileId, key, {status: 'answered', answer: String(answer || '').slice(0, 2000), answeredAt: now(), reopened: false});
  const dismiss = (profileId, key) => set(profileId, key, {status: 'dismissed', dismissedAt: now()});
  const reopen = (profileId, key) => set(profileId, key, {status: 'open'});
  const openCount = profileId => Object.values(itemsOf(profileId)).filter(item => item.status === 'open').length;
  function flush() {if (timer) {clearTimeout(timer);timer = null;try {fs.writeFileSync(file, JSON.stringify(state));} catch (_) { /* kept in memory */ }}}
  // Filled once from the issue log the app already kept, so questions from before the inbox
  // existed are in it too. profileOf finds a job's profile; a job no longer known is left out.
  function seed(lines, profileOf) {
    if (state.seeded) return 0;
    let n = 0;
    for (const line of lines) {
      if (line.kind !== 'field' || !Array.isArray(line.fields)) continue;
      const profileId = profileOf(line.job && line.job.id);
      if (!profileId) continue;
      const at = Date.parse(line.at) || now();
      note(profileId, {id: line.job.id, company: line.job.company || ''}, line.fields, {host: line.site && line.site.host || '', at});
      n++;
    }
    state.seeded = true;persist();
    return n;
  }
  return {note, list, answered, dismiss, reopen, openCount, flush, seed};
}

module.exports = {createAnswerInbox, norm};
