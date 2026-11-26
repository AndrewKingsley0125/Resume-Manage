// iCIMS
// Its application form lives in an iframe (icims_content_iframe); every frame is scanned, so the
// form is reached without naming it here. The selectors below are the ones iCIMS has used for
// its posting pages; anything it does not match falls back to the general rules, and the rest of
// this file is for the quirks a captured form shows - it has none yet.
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'icims',
  host: /icims\.com$/,
  description: '#iCIMS_JobsTable, .iCIMS_JobsTable, .iCIMS_InfoMsg_Job, [id*="jobDescription" i]',
  title: '.iCIMS_Header, h1',
  form: '.iCIMS_ApplicationFormPage, #iCIMS_Content, form',
  notes: 'Saved answers for every iCIMS host are kept together under this name, as they are for the other ATSs.',
});
