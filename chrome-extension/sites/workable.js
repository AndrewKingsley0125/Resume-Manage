// Workable
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'workable',
  host: /workable\.com$/,
  description: '[data-ui="job-description"], [data-ui="job-requirements"], [data-ui="job-benefits"]',
  title: 'h1',
  form: 'form[data-ui="application-form"]',
  sections: true,
});
