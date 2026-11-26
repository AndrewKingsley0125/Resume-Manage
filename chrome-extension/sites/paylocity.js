// Paylocity
// Its job board draws the posting in a preview container, on Paylocity's own domain and on
// employers' pages. Only the posting side is known so far; its application form has no rules yet.
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'paylocity',
  host: /paylocity\.com$/,
  marker: '.job-preview-details, .powered-by-paylo',
  board: '.job-preview-details',
  boardExtras: '.powered-by-paylo',
});
