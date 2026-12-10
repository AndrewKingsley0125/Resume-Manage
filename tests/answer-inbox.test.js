const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createAnswerInbox} = require('../src/main/answer-inbox');

const field = (label, answer = null, extra = {}) => ({label, type: 'radio', required: true, options: ['Yes', 'No'], answer, error: 'No answer available', ...extra});

test('Questions for you keeps only questions that got no answer, once per question', () => {
  let now = 1e12;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-')), 'answer-inbox.json');
  const inbox = createAnswerInbox({file, now: () => now});
  inbox.note('p', {id: 'j1', company: 'Sony'}, [
    field('Are you a resident of Massachusetts? *'),
    field('Country', 'United States'),                 // answered, the site would not take it: not here
    field('Resume', null, {type: 'file'}),
    field('Digit 1 of 6'), field('Enter Captcha'),
    field('Phone', null, {error: 'The page changed'}),  // cut short by the page, not a question for you
  ], {host: 'sony.wd1.myworkdayjobs.com'});
  inbox.note('p', {id: 'j2', company: 'Acme'}, [field('Are you a resident of Massachusetts?')], {host: 'acme.wd5.myworkdayjobs.com'});
  let list = inbox.list('p');
  assert.equal(list.length, 1);
  assert.equal(list[0].question, 'Are you a resident of Massachusetts?');
  assert.equal(list[0].count, 2);
  assert.deepEqual(list[0].options, ['Yes', 'No']);
  assert.equal(inbox.openCount('p'), 1);
  inbox.answered('p', list[0].key, 'No');
  assert.equal(inbox.openCount('p'), 0);
  // Asked again by a later job after it was answered: the answer did not fit, so it is back.
  now += 120000;
  inbox.note('p', {id: 'j3'}, [field('Are you a resident of Massachusetts?')]);
  list = inbox.list('p');
  assert.equal(list[0].status, 'open');
  assert.equal(list[0].reopened, true);
  inbox.dismiss('p', list[0].key);
  assert.equal(inbox.openCount('p'), 0);
  inbox.flush();
  // Kept across restarts.
  assert.equal(createAnswerInbox({file}).list('p')[0].status, 'dismissed');
});
