// Workday
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'workday',
  host: /myworkdayjobs\.com$|myworkdaysite\.com$/,
  description: '[data-automation-id="jobPostingDescription"]',
  title: '[data-automation-id="jobPostingHeader"]',
  form: '[data-automation-id="applyFlowPage"]',
  // Its markup, wherever it is served from: an employer's own domain or an iframe.
  marker: '[data-automation-id^="formField-"], [data-uxi-widget-type]',
  // One question per formField block.
  blocks: '[data-automation-id^="formField-"]',
});
