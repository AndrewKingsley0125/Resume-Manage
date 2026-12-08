const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createIssueLog, buildReport, siteOf, categorize, fieldsIn, masker} = require('../src/main/issue-log');

test('a job page is named by its application system, or by its host', () => {
  assert.equal(siteOf('https://taxwell.wd1.myworkdayjobs.com/taxwell/job/x').ats, 'Workday');
  assert.equal(siteOf('https://careers-githubinc.icims.com/jobs/5478/login?eem=secret').ats, 'iCIMS');
  assert.equal(siteOf('https://careers-githubinc.icims.com/jobs/5478/login?eem=secret').path, '/jobs/5478/login');
  assert.deepEqual([siteOf('https://www1.jobdiva.com/portal/x').ats, siteOf('https://www1.jobdiva.com/portal/x').key], ['Other', 'www1.jobdiva.com']);
});

test('each stop is put in the kind of problem it describes', () => {
  assert.equal(categorize('No job description was found on the page.'), 'jd-not-read');
  assert.equal(categorize('Clicked Next, but the form did not move on. Check the errors it shows. Needs attention: Degree (school 1) (No matching dropdown option appeared.)'), 'step-did-not-move');
  assert.equal(categorize('Needs attention: Year (Site reformatted or rejected the value. Check manually.).'), 'field-fill');
  assert.equal(categorize('A folder named "Revvity" already exists in this save folder.'), 'duplicate-company');
  assert.equal(categorize('No resume for this job: The position requires onsite or hybrid work without a fully remote option.'), 'eligibility');
  assert.equal(categorize('review the resume ChatGPT wrote'), 'resume-review');
  assert.equal(categorize('This site wants an account: enter the password for job-site accounts'), 'sign-in');
  assert.equal(categorize('Marked failed: Marked failed'), 'marked-failed');
});

test('the fields a stop names are read with their own errors', () => {
  const fields = fieldsIn('Clicked Next, but the form did not move on. Check the errors it shows. Needs attention: Degree (school 1) (No matching dropdown option appeared. Check this field manually.); How Did You Hear About Us? (Several results could match. Choose it manually.). No answer available: Phone Extension; Overall Result (GPA).');
  assert.deepEqual(fields, [
    {label:'Degree (school 1)', error:'No matching dropdown option appeared. Check this field manually.'},
    {label:'How Did You Hear About Us?', error:'Several results could match. Choose it manually.'},
    {label:'Phone Extension', error:'No answer available'},
    {label:'Overall Result (GPA)', error:'No answer available'},
  ]);
});

test('contact facts, passwords and sign-in tokens never reach the log', () => {
  const mask = masker(['Love@0125', '1450 Ocean Ave']);
  const out = mask('Signed in as derek@example.com with Love@0125 at 1450 Ocean Ave, call (415) 555-0123, https://x.icims.com/jobs/1/candidate?code=abc, years 2016 - 2020');
  assert.doesNotMatch(out, /derek@|Love@0125|Ocean Ave|555-0123|code=abc/);
  assert.match(out, /https:\/\/x\.icims\.com\/jobs\/1\/candidate/);
  assert.match(out, /2016 - 2020/);
});

test('records are written one per line and read back; secret keys are dropped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issues-'));
  const log = createIssueLog({dir, now:() => Date.parse('2026-12-06T10:00:00Z'), appVersion:'9.9.9'});
  log.record({jobId:'j1', company:'Taxwell', url:'https://taxwell.wd1.myworkdayjobs.com/a?token=1', text:'Needs attention: Degree (school 1) (No matching dropdown option appeared.)', level:'attention',
    detail:{password:'x', page:{errors:['Required']}}});
  const [line] = log.read();
  assert.equal(line.site.ats, 'Workday');
  assert.equal(line.category, 'field-fill');
  assert.equal(line.versions.app, '9.9.9');
  assert.deepEqual(line.fields, [{label:'Degree (school 1)', error:'No matching dropdown option appeared.'}]);
  assert.equal(line.detail.password, undefined);
  assert.ok(fs.existsSync(path.join(dir, 'issues-2026-12-06.jsonl')));
});

test('the report says per site what ran automatically, what stopped and why', () => {
  const jobs = [
    {id:'a', url:'https://acme.wd1.myworkdayjobs.com/x', company:'Acme', status:'completed', outcome:'submitted', createdAt:1, events:[
      {at:2, text:'Job description read: Engineer', level:'info'},
      {at:3, text:'Needs you: Clicked Next, but the form did not move on. Check the errors it shows. Needs attention: Degree (school 1) (No matching dropdown option appeared. Check this field manually.).', level:'attention'},
      {at:4, text:'You started: Show in Chrome', level:'info'},
      {at:5, text:'Submitted: the site confirmed it', level:'info'}]},
    {id:'b', url:'https://boards.greenhouse.io/x', company:'Beta', status:'completed', outcome:'submitted', createdAt:1, events:[
      {at:2, text:'Job description read: Engineer', level:'info'},
      {at:3, text:'Form filled and "Submit" clicked. Confirming the submission.', level:'info'}]},
    {id:'c', url:'https://www1.jobdiva.com/portal/x', company:'', title:'Dev', status:'completed', outcome:'failed', createdAt:1, events:[
      {at:2, text:'fullAuto: Full auto stopped at Resume: No job description was found on the page. Finish this step yourself.', level:'attention'}]},
  ];
  const report = buildReport({jobs, appVersion:'1.0.0', generatedAt:Date.parse('2026-12-06T10:00:00Z')});
  assert.match(report, /\| Workday \| 1 \| 0 \| 1 \| 0 \| 0 \| 0 \| Next clicked, form did not move on \(1\)/);
  assert.match(report, /\| Greenhouse \| 1 \| 1 \| 0 \|/);
  assert.match(report, /## Job descriptions that could not be read[\s\S]*www1\.jobdiva\.com/);
  assert.match(report, /\| Degree \| No matching dropdown option appeared\. Check this field manually\. \| 1 \| Workday \|/);
});

test('a page snapshot is saved as its own HTML file, masked, and linked from the record', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issues-'));
  const log = createIssueLog({dir, now:() => Date.parse('2026-12-06T10:11:12Z')});
  const line = log.record({jobId:'abcdef123456', company:'Taxwell', url:'https://taxwell.wd1.myworkdayjobs.com/a', text:'Degree: no option', kind:'field',
    fields:[{label:'Degree', localId:'f1'}],
    snapshot:{url:'https://taxwell.wd1.myworkdayjobs.com/a', title:'Apply', fields:{f1:'<div data-automation-id="formField-degree"><button>Select One</button></div>'}, lists:['<ul role="listbox"><li>B.S.</li></ul>'], page:'<form><p>Signed in as derek@example.com, 1450 Ocean Ave</p></form>', version:78}},
    {secrets:['1450 Ocean Ave']});
  assert.match(line.snapshot, /^snapshots\/2026-12-06\/101112-abcdef12-\w+\.html$/);
  const html = fs.readFileSync(path.join(dir, line.snapshot), 'utf8');
  assert.match(html, /<h2>Field 1: Degree<\/h2>\n<div data-automation-id="formField-degree">/);
  assert.match(html, /<h2>Open list 1<\/h2>\n<ul role="listbox"><li>B\.S\.<\/li><\/ul>/);
  assert.doesNotMatch(html, /derek@example\.com|Ocean Ave/);
  assert.equal(log.read()[0].snapshot, line.snapshot);
});

test('site results: how often each site runs on its own, and a site that stopped doing so is flagged', () => {
  const {siteStats} = require('../src/main/issue-log');
  const now = Date.parse('2026-12-08T12:00:00Z'), day = 86400000;
  const auto = {text:'Form filled and "Submit" clicked. Confirming the submission.', level:'info'};
  const stop = {text:'Needs you: Needs attention: Degree (school 1) (No matching dropdown option appeared.).', level:'attention'};
  const job = (url, ago, outcome, events) => ({url, createdAt:now - ago * day, completedAt:now - ago * day, status:'completed', outcome, events});
  const jobs = [
    // Workday: ran on its own before, not this week.
    job('https://a.wd1.myworkdayjobs.com/x', 20, 'submitted', [auto]),
    job('https://a.wd1.myworkdayjobs.com/x', 15, 'submitted', [auto]),
    job('https://a.wd1.myworkdayjobs.com/x', 12, 'submitted', [auto]),
    job('https://a.wd1.myworkdayjobs.com/x', 2, 'submitted', [stop]),
    job('https://a.wd1.myworkdayjobs.com/x', 1, 'submitted', [stop]),
    // Greenhouse: steady, one marked failed by you (not counted against it).
    job('https://boards.greenhouse.io/x', 3, 'submitted', [auto]),
    job('https://boards.greenhouse.io/x', 2, 'failed', [{text:'Marked failed: Marked failed', level:'error'}]),
    // Too old to count.
    job('https://boards.greenhouse.io/x', 40, 'submitted', [auto]),
  ];
  const [workday, greenhouse] = siteStats(jobs, {now});
  assert.equal(workday.site, 'Workday');
  assert.equal(workday.changed, true);
  assert.deepEqual([workday.jobs, workday.automated, workday.byYou, workday.rate, workday.before, workday.week], [5, 3, 2, 60, 100, 0]);
  assert.equal(workday.topReason.name, 'Fields not filled');
  assert.equal(greenhouse.site, 'Greenhouse');
  assert.deepEqual([greenhouse.jobs, greenhouse.automated, greenhouse.failed, greenhouse.rate, greenhouse.changed], [2, 1, 1, 100, false]);
  assert.equal(greenhouse.topReason, null);
});
