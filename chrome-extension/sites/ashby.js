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
  // Its application is a page of its own under the posting, not a button on it.
  apply(doc) {
    if (!/(^|\.)ashbyhq\.com$/.test(location.hostname)) return null;
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    return {clicked: 'Application', url: `${location.origin}/${parts.map(encodeURIComponent).join('/')}/application${location.search}`};
  },
});
