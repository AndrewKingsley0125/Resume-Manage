// Workday
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'workday',
  host: /myworkdayjobs\.com$|myworkdaysite\.com$/,
  description: '[data-automation-id="jobPostingDescription"]',
  title: '[data-automation-id="jobPostingHeader"]',
  form: '[data-automation-id="applyFlowPage"]',
});
