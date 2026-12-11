const {test} = require('node:test');
const assert = require('node:assert/strict');
const core = import('../chrome-extension/core.mjs');

// A job in Full auto that has everything up to the step being tested.
const full = extra => ({mode:'full', tabsOpen:true, jdOk:true, postingChecked:true, jdTries:1, jdMaxTries:8, ...extra});
// A job in Auto-fill whose page is read and checked, with nothing left to do.
const fill = extra => ({mode:'fill', scanned:true, fieldsCount:5, corrected:true, round:0, maxRounds:4, page:1, maxPages:15, ...extra});

test('nothing runs for a job that is not running or has ended', async () => {
  const {decideNext} = await core;
  assert.equal(decideNext({}).stop, 'not-running');
  assert.equal(decideNext({mode:'full', ended:true}).stop, 'ended');
});

test('the resume half: each step chosen from what the job has', async () => {
  const {decideNext} = await core;
  assert.equal(decideNext(full({tabsOpen:false})).step, 'openTabs');
  assert.equal(decideNext(full({jdOk:false, jdTries:0})).step, 'readJd');
  assert.equal(decideNext(full({jdOk:false, jdTries:0})).after, undefined, 'the first read is not delayed');
  assert.equal(decideNext(full({jdOk:false, jdTries:2, jdRetryMs:960})).after, 960, 'a re-read waits for the page to draw');
  assert.equal(decideNext(full({jdOk:false, jdTries:8})).step, 'jdMissing');
  assert.equal(decideNext(full({postingChecked:false})).step, 'checkPosting');
  assert.equal(decideNext(full()).step, 'sendResume');
  assert.deepEqual(decideNext(full({resumeSent:true})).wait, 'chatgpt-resume');
});

test('while ChatGPT writes the resume the form is opened, then the job rests until the reply', async () => {
  const {decideNext} = await core;
  assert.equal(decideNext(full({resumeWaiting:true, prefetched:false})).step, 'prefetchForm');
  assert.equal(decideNext(full({resumeWaiting:true, prefetched:true})).wait, 'chatgpt-resume');
  assert.equal(decideNext(full({resumeWaiting:true, pendingResume:true})).step, 'exportResume', 'the reply being in wins over waiting');
  assert.equal(decideNext(full({pendingResume:true, reviewResume:true})).step, 'reviewStop');
  assert.equal(decideNext(full({exported:true})).step, 'startFill');
  // A job whose resume is already exported never sends another prompt or reads the JD again.
  assert.equal(decideNext(full({exported:true, jdOk:false, postingChecked:false})).step, 'startFill');
});

test('the application half: no fixed route, the page decides', async () => {
  const {decideNext} = await core;
  assert.equal(decideNext(fill({scanned:false})).step, 'scan');
  assert.equal(decideNext(fill({uploadDue:true})).step, 'upload');
  assert.equal(decideNext(fill({corrected:false})).step, 'correct');
  assert.equal(decideNext(fill({requested:3})).step, 'fillKnown');
  assert.equal(decideNext(fill({unasked:2})).step, 'askQuestions');
  assert.equal(decideNext(fill({unasked:2, round:4})).step, 'advance', 'ChatGPT asked enough times on this page');
  assert.equal(decideNext(fill({blankRequired:1})).step, 'askRequired');
  assert.equal(decideNext(fill({blankRequired:1, requiredRetried:true})).step, 'advance');
  assert.equal(decideNext(fill()).step, 'advance');
  assert.equal(decideNext(fill({page:15})).step, 'finish');
});

test('a sign-in, a code or a CAPTCHA in the middle of a form is handled where it appears', async () => {
  const {decideNext} = await core;
  const code = {kind:'verification-code', message:'Enter the code'}, login = {kind:'login', message:'Sign in'}, captcha = {kind:'captcha', message:'Solve the CAPTCHA'};
  assert.equal(decideNext(fill({blocker:code, codeRoundsLeft:true})).step, 'enterCode');
  assert.equal(decideNext(fill({blocker:code, codeRoundsLeft:false})).step, 'waitForYou');
  assert.equal(decideNext(fill({blocker:login})).step, 'signIn');
  assert.equal(decideNext(fill({blocker:login, signInTried:true})).step, 'waitForYou');
  // A CAPTCHA beside the questions does not stop them being answered: only Next waits for you.
  assert.equal(decideNext(fill({blocker:captcha, requested:2})).step, 'fillKnown');
  assert.equal(decideNext(fill({blocker:captcha})).step, 'waitForYou');
  // Waiting for you: rests while the page still needs you, carries on once it does not.
  assert.equal(decideNext(fill({waitingOnYou:'login', blocker:login})).wait, 'you');
  assert.equal(decideNext(fill({waitingOnYou:'login', blocker:null})).step, 'resumeAfterYou');
  // ChatGPT answering: nothing else happens on the page meanwhile.
  assert.equal(decideNext(fill({answersWaiting:true, requested:3})).wait, 'chatgpt-answers');
});

test('a page still drawing, or one that did not move after Next, is read again after a pause', async () => {
  const {decideNext, FLOW_DRAW_TRIES, FLOW_MOVE_TRIES, FLOW_RESCAN_MS} = await core;
  const drawing = decideNext(fill({fieldsCount:0, drawTries:1}));
  assert.equal(drawing.step, 'scan');
  assert.equal(drawing.after, FLOW_RESCAN_MS);
  // Given up on drawing: the empty page goes on to Next / finish as before.
  assert.equal(decideNext(fill({fieldsCount:0, drawTries:FLOW_DRAW_TRIES})).step, 'advance');
  assert.equal(decideNext(fill({samePage:true, moveTries:1})).step, 'scan');
  // Still not moved: what the page says is wrong is read once, then it is read again as before.
  assert.equal(decideNext(fill({samePage:true, moveTries:2})).step, 'checkErrors');
  assert.equal(decideNext(fill({samePage:true, moveTries:2, errorsChecked:true})).step, 'scan');
  assert.equal(decideNext(fill({samePage:true, moveTries:FLOW_MOVE_TRIES, errorsChecked:true})).step, 'stepDidNotMove');
});

test('every step the runner can choose has a slot kind or runs freely, and the limits are sane', async () => {
  const {FLOW_STEP_KIND, FLOW_LIMITS} = await core;
  for (const kind of new Set(Object.values(FLOW_STEP_KIND))) assert.ok(FLOW_LIMITS[kind] >= 1, kind);
  assert.equal(FLOW_STEP_KIND.sendResume, undefined, 'ChatGPT sends are not limited');
});

test('after Submit the site is checked until it confirms: first at once, then every few seconds', async () => {
  const {decideNext} = await core;
  const first = decideNext({mode:'submit', submitChecks:0, checkMs:2000});
  assert.equal(first.step, 'confirmSubmit');
  assert.equal(first.after, undefined);
  assert.equal(decideNext({mode:'submit', submitChecks:3, checkMs:2000}).after, 2000);
  assert.equal(decideNext({mode:'submit', ended:true}).stop, 'ended', 'confirmed: the job has ended');
});

test('a form that reveals new questions after each answer is progress, not a loop', async () => {
  const {flowTryKeys} = await import('../chrome-extension/core.mjs');
  const at = about => flowTryKeys('fillKnown', {pageKey:'1|2', entry:3, about});
  assert.notEqual(at(['0|text|Salary']).key, at(['0|text|Stack']).key);
  assert.equal(at(['a','b']).key, at(['b','a']).key);
  assert.equal(at(['a']).total, at(['b']).total);
  assert.ok(at(['a']).key.endsWith('|3') && at(['a']).total.endsWith('|3'));
});

test('failures from questions gone from the page, or filled since, no longer hold the job', async () => {
  const {liveFailures} = await import('../chrome-extension/core.mjs');
  const bad = label => ({label, error:'x'});
  const autopilot = {pageFailures:1, failed:[bad('Earlier page'), bad('To month'), bad('County')]};
  const fields = [{label:'County'}, {label:'Salary'}];
  assert.deepEqual(liveFailures(autopilot, [], [], fields).map(x => x.label), ['Earlier page','County']);
  assert.deepEqual(liveFailures(autopilot, [{label:'County',filled:true}], [], fields).map(x => x.label), ['Earlier page']);
  assert.deepEqual(liveFailures(autopilot, [{label:'County',filled:true},bad('County')], [bad('County')], fields).map(x => x.label), ['Earlier page','County','County']);
  assert.equal(liveFailures(autopilot, [], [], []).length, 3);
});
