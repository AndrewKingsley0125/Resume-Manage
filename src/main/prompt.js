const fs = require('node:fs');
const path = require('node:path');

// The two built-in resume prompts. A profile chooses one with resumePromptMode:
//   'profile'    resume-new.md: built around the employers entered in the profile.
//   'jd-driven'  resume-jd-driven.md: the profile gives three employment periods only, and
//                ChatGPT researches and selects the employers for the target JD.
// Packaged builds carry both files beside app.asar (package.json extraResources).
const TEMPLATES = {profile: 'resume-new.md', 'jd-driven': 'resume-jd-driven.md'};
function promptPath(file) {
  const bundled = process.resourcesPath && path.join(process.resourcesPath, file);
  return bundled && fs.existsSync(bundled) ? bundled : path.join(__dirname, '../prompts', file);
}

const PLACEHOLDER = '{{CANDIDATE_PROFILE}}';
// The JD-driven prompt uses exactly three employment periods (its section 2).
const JD_DRIVEN_PERIODS = 3;

// Whether the JD-driven prompt is on (and offered) lives in shared/resume.js.
const { isJdDriven } = require('../shared/resume');

// Optional per-employer role. Profiles saved before the Role field existed may carry a legacy `title`.
function workRole(w) {
  return String((typeof w.role === 'string' ? w.role : w.title) || '').trim();
}

const fullName = profile => [profile.firstName, profile.lastName].filter(Boolean).join(' ');

function candidateProfile(profile, newline) {
  // Same layout as the prompt's original sample profile, filled from the selected profile:
  //   - Company — Role, Location, Work type, Arrangement, Period
  //   - Degree, Institution, Period
  const name = fullName(profile);
  const work = (profile.workHistory || []).map(w => {
    const details = [workRole(w), w.location, w.workType, w.workArrangement, w.period].filter(Boolean).join(', ');
    return '- ' + [w.company, details].filter(Boolean).join(' — ');
  });
  const education = (profile.education || []).map(e =>
    '- ' + [e.degree, e.institution, e.period].filter(Boolean).join(', ')
  );
  const header = [
    ...(name ? [`**Name:** ${name}`] : []),
    ...(profile.location ? [`**Location:** ${profile.location}`] : []),
  ];
  return [
    // Two trailing spaces keep Name and Location on separate lines in Markdown.
    ...(header.length ? [header.join('  ' + newline), ''] : []),
    '**Professional Experience**', ...work,
    '', '**Education**', ...education,
  ].join(newline);
}

// The JD-driven prompt's own input layout (its section 2): name and location, three employment
// periods with no employer names, and education as degree, institution and period. Each period
// carries only its employment type and work arrangement (the editor's three fields). Employer,
// role and location saved on the profile are left out: ChatGPT selects the employers and
// researches their locations (its section 7.6).
function jdDrivenProfile(profile, newline) {
  const periods = (profile.jdWorkHistory || []).slice(0, JD_DRIVEN_PERIODS);
  const stage = i => (i === 0 ? ' (most recent)' : i === periods.length - 1 && i > 0 ? ' (earliest)' : '');
  const work = periods.flatMap((w, i) => [
    `-   Employment Period ${i + 1}${stage(i)}: ${String(w.period || '').trim()}`,
    ...[['Employment type', w.workType], ['Work arrangement', w.workArrangement]]
      .filter(([, value]) => String(value || '').trim())
      .map(([label, value]) => `    -   ${label}: ${String(value).trim()}`),
  ]);
  const education = (profile.education || []).flatMap((e, i, all) => [
    ...(all.length > 1 && i > 0 ? [''] : []),
    ...[['Degree', e.degree], ['Institution', e.institution], ['Education Period', e.period]]
      .filter(([, value]) => String(value || '').trim())
      .map(([label, value]) => `-   ${label}: ${String(value).trim()}`),
  ]);
  return [
    '### Candidate Profile', '',
    `Name: ${fullName(profile)}`, '',
    `Location: ${profile.location || ''}`, '',
    '### Employment Periods', '',
    'The user provides exactly three employment periods without employer names, listed most recent first.', '',
    ...work, '',
    '### Education', '',
    ...education,
  ].join(newline);
}

function renderPrompt(template, profile, render = candidateProfile) {
  const newline = template.includes('\r\n') ? '\r\n' : '\n';
  if (!template.includes(PLACEHOLDER)) {
    throw new Error(`The resume prompt must contain a ${PLACEHOLDER} placeholder`);
  }
  return template.replace(PLACEHOLDER, () => render(profile, newline));
}

// A profile set to "Custom prompt" uses its own prompt as written; {{CANDIDATE_PROFILE}} is optional there.
function customPrompt(profile) {
  if (profile.resumePromptMode !== 'custom') return '';
  return typeof profile.customResumePrompt === 'string' ? profile.customResumePrompt.trim() : '';
}

function buildPrompt(profile) {
  const custom = customPrompt(profile);
  if (custom) {
    const newline = custom.includes('\r\n') ? '\r\n' : '\n';
    return custom.split(PLACEHOLDER).join(candidateProfile(profile, newline));
  }
  if (isJdDriven(profile)) {
    return renderPrompt(fs.readFileSync(promptPath(TEMPLATES['jd-driven']), 'utf8'), profile, jdDrivenProfile);
  }
  return renderPrompt(fs.readFileSync(promptPath(TEMPLATES.profile), 'utf8'), profile);
}

// Where a prompt asks for the job description: the standard prompt's marker, or the JD-driven
// prompt's "[PASTE THE COMPLETE JOB DESCRIPTION HERE]" (its brackets may be Markdown-escaped).
const JD_MARKER = /\\?\[PASTE THE (?:COMPLETE )?JOB DESCRIPTION HERE\\?\]/;
function insertJd(prompt, jd) {
  return JD_MARKER.test(prompt) ? prompt.replace(JD_MARKER, () => jd) : prompt + '\n\nJOB DESCRIPTION:\n' + jd;
}

module.exports = { buildPrompt, renderPrompt, jdDrivenProfile, insertJd, isJdDriven, JD_DRIVEN_PERIODS };
