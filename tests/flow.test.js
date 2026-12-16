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
  // ADP asks where to send the code: email, once; a page that keeps asking is handed to you.
  const channel = {kind:'code-channel', message:'Choose Email'};
  assert.equal(decideNext(fill({blocker:channel, codeRoundsLeft:true})).step, 'chooseEmail');
  assert.equal(decideNext(fill({blocker:channel, channelTried:true})).step, 'waitForYou');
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
  // Given up on drawing: an empty page stops for you (only Workday's Review step goes on).
  assert.equal(decideNext(fill({fieldsCount:0, drawTries:FLOW_DRAW_TRIES})).step, 'noQuestions');
  assert.equal(decideNext(fill({samePage:true, moveTries:1})).step, 'scan');
  // Still not moved: what the page says is wrong is read once, then it is read again as before.
  assert.equal(decideNext(fill({samePage:true, moveTries:2})).step, 'checkErrors');
  assert.equal(decideNext(fill({samePage:true, moveTries:2, errorsChecked:true})).step, 'scan');
  assert.equal(decideNext(fill({samePage:true, moveTries:FLOW_MOVE_TRIES, errorsChecked:true})).step, 'stepDidNotMove');
});

test('a page that did not take the answers is fixed before Next is clicked again, a set number of times', async () => {
  const {decideNext} = await core;
  // Next greyed out, or Submit refused: what the page still wants is found first.
  assert.equal(decideNext(fill({fixFirst:true})).step, 'checkErrors');
  // ...but a resume box to fill comes before it, since that is often what the page waits for.
  assert.equal(decideNext(fill({fixFirst:true, uploadDue:true})).step, 'upload');
  // Rounds used up: on as usual, and a page that still does not move is handed to you.
  assert.equal(decideNext(fill({fixFirst:true, errorsChecked:true})).step, 'advance');
  // Fixed answers waiting for ChatGPT are waited for, then filled.
  assert.equal(decideNext(fill({answersWaiting:true, fixFirst:true})).wait, 'chatgpt-answers');
  assert.equal(decideNext(fill({requested:2})).step, 'fillKnown');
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

test('a page with no questions is never clicked through, except Workday review', async () => {
  const {decideNext} = await core;
  assert.equal(decideNext(fill({fieldsCount:0, drawTries:8})).step, 'noQuestions');
  assert.equal(decideNext(fill({fieldsCount:0, drawTries:8, reviewStep:true})).step, 'advance');
  assert.equal(decideNext(fill({fieldsCount:0, drawTries:3})).step, 'scan');
});

test('a job checking its Submit reports itself busy', async () => {
  const {runProgress} = await core;
  assert.deepEqual(runProgress({submitWatch:{at:1}}), {text:'Confirming the application went through', level:'busy', key:'submit-check'});
});

test('a saved answer is used only for its own question, not one that shares a word with it', async () => {
  const {ownAnswerFor, ownAnswers} = await core;
  const own = ownAnswers({customAnswers:[{question:'Do you identify by your legal gender?', answer:'Yes'}, {question:'What is your Sexual Orientation?(optional) --', answer:'Heterosexual'}, {question:'Are you willing to relocate', answer:'No'}]});
  assert.equal(ownAnswerFor({label:'Gender'}, own), null);
  assert.equal(ownAnswerFor({label:'What is your Sex?'}, own), null);
  assert.equal(ownAnswerFor({label:'Do you identify by your legal gender?*'}, own), 'Yes');
  assert.equal(ownAnswerFor({label:'What is your sexual orientation?'}, own), 'Heterosexual');
  assert.equal(ownAnswerFor({label:'Are you willing to relocate for this role?'}, own), 'No');
});

test('a failure on an optional question never stops the job; one on a required or unknown question does', async () => {
  const {liveFailures, blockingFailures} = await core;
  const fields = [{label:'GPA', required:false}, {label:'Gender', required:true}];
  const failed = liveFailures({failed:[], pageFailures:0}, [], [{label:'GPA', error:'No answer'}, {label:'Gender', error:'No match'}, {label:'Degree (school 1)', error:'No match'}], fields);
  assert.deepEqual(blockingFailures(failed).map(item => item.label), ['Gender']);
  // A failure that cannot be tied to a question (no required mark) still stops the job.
  assert.deepEqual(blockingFailures([{label:'Degree (school 1)', error:'No match'}]).map(item => item.label), ['Degree (school 1)']);
});

test('a choice the site would not take is settled from its real options, or left for ChatGPT', async () => {
  const {fallbackChoice, CHOICE_FAILURE} = await core;
  const pick = (label, options, answer) => fallbackChoice({label}, options, answer);
  assert.equal(pick('Gender', ['Man', 'Woman', 'I prefer not to answer'], 'Male'), 'Man');
  assert.equal(pick('Gender', ['Female', 'Male', 'Decline'], 'Male'), 'Male', 'never Female for Male');
  assert.equal(pick('Please select your race:', ['Asian (Not Hispanic or Latino)', 'I do not wish to answer'], 'Asian'), 'Asian (Not Hispanic or Latino)');
  assert.equal(pick('Please select your race:', ['Asian (Not Hispanic or Latino)', 'I do not wish to answer'], 'Two or more races'), 'I do not wish to answer');
  assert.equal(pick('How Did You Hear About Us?', ['Employee Referral', 'Indeed', 'LinkedIn', 'Other'], 'Company website'), 'LinkedIn');
  assert.equal(pick('How Did You Hear About Us?', ['Career Fair', 'Job Board', 'Other'], 'LinkedIn'), 'Job Board');
  assert.equal(pick('Time Zone', ['Pacific Time (US & Canada)', 'Pacific Time - Tijuana', 'Eastern Time (US & Canada)'], 'Pacific Time'), 'Pacific Time (US & Canada)');
  // No safe pick: ChatGPT chooses from the options instead.
  assert.equal(pick('Skill level', ['Beginner', 'Intermediate', 'Expert'], 'Advanced'), null);
  assert.equal(pick('Gender', [], 'Male'), null);
  assert.ok(CHOICE_FAILURE.test('No matching dropdown option appeared. Check this field manually.'));
  assert.ok(CHOICE_FAILURE.test('Several results could match. Choose it manually.'));
  assert.ok(!CHOICE_FAILURE.test('Field changed or requires manual input. Rescan.'));
});

test('a box the usual fill could not do is handed to ChatGPT for a plan, from a fixed set of steps only', async () => {
  const {decideNext, parseMethodPlans, planFor, METHOD_MAX_STEPS} = await core;
  assert.equal(decideNext(fill({methodDue:2})).step, 'askMethod');
  // Answers still to fill or to ask come first; the plan is only for what is left.
  assert.equal(decideNext(fill({methodDue:2, requested:1})).step, 'fillKnown');
  const reply = '```json\n{"plans":[{"id":"m1","steps":[{"do":"click","target":"#dob"},{"do":"type","target":"#dob input","text":"{{answer}}"},{"do":"press","key":"Enter"}]},'
    + '{"id":"m2","steps":[{"do":"eval","code":"document.forms[0].submit()"}]},{"id":"m3","steps":[{"do":"press","key":"F5"}]},{"id":"m9","steps":[{"do":"wait","ms":100}]}]}\n```';
  const plans = parseMethodPlans(reply, ['m1', 'm2', 'm3']);
  assert.deepEqual(Object.keys(plans), ['m1'], 'a step outside the set drops the plan; an id not asked about is ignored');
  assert.equal(planFor(plans.m1, '01/02/1990')[1].text, '01/02/1990');
  const long = {plans:[{id:'m1', steps:Array.from({length:METHOD_MAX_STEPS + 1}, () => ({do:'wait', ms:10}))}]};
  assert.deepEqual(parseMethodPlans(JSON.stringify(long), ['m1']), {});
  assert.equal(parseMethodPlans('{"plans":[{"id":"m1","steps":[{"do":"wait","ms":99999}]}]}', ['m1']).m1[0].ms, 2000);
});

test('ADP: a consent notice is accepted first, a page that stays put stops, and a standing notice is no complaint', async () => {
  const {decideNext, complaintAbout} = await import('../chrome-extension/core.mjs');
  const base = {mode:'fill', scanned:true, fieldsCount:5, corrected:true, page:1, maxPages:15, round:0, maxRounds:12};
  const consent = {kind:'policy-consent', message:'Accept it'};
  assert.equal(decideNext({...base, blocker:consent}).step, 'acceptConsent');
  assert.equal(decideNext({...base, blocker:consent, consentTries:3}).step, 'waitForYou');
  assert.equal(decideNext({...base, samePage:true, moveTries:2}).step, 'checkErrors');
  // Fixed as often as allowed and still there: it stops, rather than clicking Next again.
  assert.equal(decideNext({...base, samePage:true, moveTries:6, errorsChecked:true}).step, 'stepDidNotMove');
  const notice = 'Any subsequent use of the same mobile number or email by another user will become associated with the new user and override the first name, last name, work history, education, or skills associated with your profile.';
  assert.ok(!complaintAbout(notice, 'First Name'));
  assert.ok(complaintAbout('State / Territory is required', 'State / Territory'));
  assert.ok(complaintAbout('Please enter a valid value in Postal Code before you continue to the next step of this form.', 'Postal Code'));
  assert.ok(complaintAbout('Will you now or in the future require sponsorship?', 'Will you now or in the future require sponsorship?'));
});
