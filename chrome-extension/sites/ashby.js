// Ashby
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'ashby',
  host: /ashbyhq\.com$/,
  description: '[class*="jobDescription"], .ashby-job-posting-description',
  title: 'h1',
  form: '.ashby-application-form-container',
  marker: '.ashby-application-form-field-entry, .ashby-application-form-container',
  blocks: '.ashby-application-form-field-entry',
  titles: '.ashby-application-form-question-title',
});
