// SuccessFactors
// SAP SuccessFactors career sites: the posting sits in its own container, which also appears on
// an employer's own domain, so its markup is what matches rather than the hostname alone.
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'successfactors',
  host: /successfactors\.(com|eu)$|^jobs\.sap\.com$/,
  marker: '.jobDisplay',
  board: '.jobDisplay',
  boardExtras: '#unifyJobFooter',
});
