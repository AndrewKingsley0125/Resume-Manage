const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Resume = require('../src/shared/resume');
const { buildPrompt, insertJd } = require('../src/main/prompt');

// The JD-driven prompt ships hidden (features.jdDriven is false); these tests cover it turned on.
Resume.features.jdDriven = true;

// A JD-driven profile: its three employment periods are kept apart from the four-employer
// Standard work history, which must neither reach the JD-driven prompt nor be changed by it.
const profile = {
  firstName: 'Jane', lastName: 'Smith', location: 'Austin, TX', resumePromptMode: 'jd-driven',
  workHistory: [
    {company: 'Old Employer', role: 'Old Role', period: 'Aug 2022 - Oct 2026', location: 'San Francisco, CA', workType: 'Full-Time', workArrangement: 'Remote', bulletsCount: 2},
    {company: 'Instagram', period: 'Jun 2020 - Jul 2022', location: 'Menlo Park, CA'},
    {company: 'First Data', period: 'Jan 2018 - Jun 2020'},
    {company: 'JPMorgan Chase', period: 'Jun 2016 - Jan 2018', workType: 'Full-Time', workArrangement: 'Onsite'},
  ],
  jdWorkHistory: [
    {period: 'Aug 2022 - Oct 2026', workType: 'Full-Time', workArrangement: 'Remote'},
    {period: 'Jun 2020 - Jul 2022', workType: '', workArrangement: ''},
    {period: 'Jan 2018 - Jun 2020', workType: '', workArrangement: 'Onsite'},
  ],
  education: [{degree: "Bachelor's Degree in Computer Science", institution: 'New York University', period: '2013 - 2017'}],
};
const role = (company, location) => ({company, title: 'Senior Engineer', location, overview: 'The **Team** built **Product**.', sentences: ['Built a feature.'], technologies: ['Go']});
const resume = () => ({company: '', title: 'Senior Engineer', summary: 'Summary.', skills: [{Languages: ['Go']}],
  experience: [role('Vercel', 'San Francisco, CA'), role('Stripe', 'Seattle, WA'), role('Shopify', 'Ottawa, ON')],
  education: [{degree: "Bachelor's Degree in Computer Science, New York University, 2013 - 2017"}]});

test('the JD-driven prompt is the V5.1 file with the profile in its own candidate layout', () => {
  const prompt = buildPrompt(profile);
  assert.ok(prompt.startsWith('# MASTER JD-DRIVEN COMPANY RESEARCH & RESUME GENERATION ENGINE — V5.1'));
  for (const line of [
    '## 1. CANDIDATE PROFILE (FIXED)',
    '**Name:** Jane Smith  ', '**Location:** Austin, TX  ',
    '**Employment Periods (must be preserved exactly):**',
    '- Period 1 (Most Recent): Aug 2022 - Oct 2026 | Full-Time | Remote  ',
    '- Period 2: Jun 2020 - Jul 2022  ', '- Period 3: Jan 2018 - Jun 2020 | Onsite  ',
    '**Education (must be preserved exactly):**',
    "- Bachelor's Degree in Computer Science, New York University, 2013 - 2017  ",
    '**Hard Rules:**',
    '{"error":"The position requires onsite or hybrid work without a fully remote option."}',
  ]) assert.ok(prompt.includes(line), line);
  // The prompt's own sample candidate is gone, and employer, role and location are not among a
  // JD-driven period's fields.
  for (const absent of ['{{CANDIDATE_PROFILE}}', 'Alexander Hake', 'Orlando, FL', 'Lehigh', 'Old Employer', 'Old Role', 'Instagram', 'Jun 2016', 'San Francisco']) assert.ok(!prompt.includes(absent), absent);
});

test('the rest of the JD-driven prompt is the attached file unchanged', () => {
  const template = fs.readFileSync(path.join(__dirname, '../src/prompts/resume-jd-driven.md'), 'utf8');
  const [before, after] = template.split('{{CANDIDATE_PROFILE}}');
  const prompt = buildPrompt(profile);
  assert.ok(prompt.startsWith(before) && prompt.endsWith(after));
});

test('Standard and Custom profiles keep their prompts', () => {
  const standard = buildPrompt({...profile, resumePromptMode: 'profile'});
  assert.ok(standard.includes('MASTER JD-DRIVEN RESUME GENERATION ENGINE — V3'));
  assert.ok(standard.includes('- Old Employer — Old Role, San Francisco, CA'));
  assert.equal(buildPrompt({...profile, resumePromptMode: 'custom', customResumePrompt: 'Mine'}), 'Mine');
});

test('the job description goes where either prompt asks for it', () => {
  assert.equal(insertJd('A\n\n\\[PASTE THE COMPLETE JOB DESCRIPTION HERE\\]', 'JD $& text'), 'A\n\nJD $& text');
  assert.equal(insertJd('A [PASTE THE JOB DESCRIPTION HERE] B', 'JD'), 'A JD B');
  assert.equal(insertJd('A', 'JD'), 'A\n\nJOB DESCRIPTION:\nJD');
  // V5.1 has no place marked for the JD: it follows the prompt, after the JSON template.
  assert.match(insertJd(buildPrompt(profile), 'THE JD'), /```\s+JOB DESCRIPTION:\nTHE JD$/);
});

test('a JD-driven resume takes its employers and locations from the JSON', () => {
  const data = Resume.parse('Research report...\n\n```json\n{"not":"a resume"}\n```\n\nThe selected employers...\n\n```json\n' + JSON.stringify(resume()) + '\n```', profile);
  const roles = Resume.experience(profile, data);
  assert.deepEqual(roles.map(r => r.company), ['Vercel', 'Stripe', 'Shopify']);
  // The locations are the ones ChatGPT researched; the Standard list's locations and bullet
  // counts play no part.
  assert.deepEqual(roles.map(r => r.location), ['San Francisco, CA', 'Seattle, WA', 'Ottawa, ON']);
  assert.ok(roles.every(r => r.sentences.length === 1));
  assert.deepEqual(roles.map(r => r.period), ['Aug 2022 - Oct 2026', 'Jun 2020 - Jul 2022', 'Jan 2018 - Jun 2020']);
  assert.equal(roles[2].workArrangement, 'Onsite');
  // Reloading the saved resume keeps ChatGPT's employer names and locations.
  const reloaded = Resume.migrate(data, profile);
  assert.deepEqual(reloaded.experience.map(r => [r.company, r.location]), [['Vercel', 'San Francisco, CA'], ['Stripe', 'Seattle, WA'], ['Shopify', 'Ottawa, ON']]);
  assert.doesNotThrow(() => Resume.validate(reloaded, profile));
});

test('the JSON is still checked strictly', () => {
  const extra = resume();extra.experience[0].dates = '2022';
  assert.throws(() => Resume.validate(extra, profile), /optionally location/);
  const badLocation = resume();badLocation.experience[0].location = 5;
  assert.throws(() => Resume.validate(badLocation, profile), /location must be a string/);
  const short = resume();short.experience.pop();
  assert.throws(() => Resume.validate(short, profile), /one entry per employment period \(3\)/);
  // Switched back to Standard, the profile uses its four employers again, untouched.
  const standard = {...profile, resumePromptMode: 'profile'};
  assert.equal(Resume.workOf(standard).length, 4);
  const four = {...resume(), experience: [...resume().experience, role('JPMorgan Chase', '')]};
  assert.doesNotThrow(() => Resume.validate(four, standard));
  assert.deepEqual(Resume.experience(standard, four).map(r => [r.company, r.location]),
    [['Old Employer', 'San Francisco, CA'], ['Instagram', 'Menlo Park, CA'], ['First Data', 'Ottawa, ON'], ['JPMorgan Chase', '']]);
  assert.match(buildPrompt(standard), /- JPMorgan Chase — Full-Time, Onsite, Jun 2016 - Jan 2018/);
});

test('while the JD-driven prompt is hidden, a profile saved on it builds the Standard prompt', () => {
  Resume.features.jdDriven = false;
  try {
    assert.equal(Resume.isJdDriven(profile), false);
    assert.deepEqual(Resume.workOf(profile), profile.workHistory);
    assert.doesNotMatch(buildPrompt(profile), /Employment Period 1/);
  } finally { Resume.features.jdDriven = true; }
});

test('the JD-driven prompt is allowed only on a listed computer, stored as a hash of its Machine ID', () => {
  const { machineHash, JD_DRIVEN_MACHINES } = require('../src/main/machine');
  const id = 'CFCE9450-0000-4c03-967f-51ddb9960d43';
  assert.match(machineHash(id), /^[0-9a-f]{64}$/);
  assert.equal(machineHash(id), machineHash(id.toLowerCase()));
  assert.ok(!JD_DRIVEN_MACHINES.includes(machineHash(id)));
  assert.equal(machineHash(''), '');
  assert.ok(JD_DRIVEN_MACHINES.every(h => /^[0-9a-f]{64}$/.test(h)), 'only hashes are stored, never an ID');
});
