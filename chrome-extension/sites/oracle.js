// Oracle
// Oracle Recruiting Cloud (Candidate Experience): Job Info, Job Description, About Us, each a section with its own header. Its posting data holds only the description.
(globalThis.ResumeApplySites = globalThis.ResumeApplySites || []).push({
  name: 'oracle',
  host: /oraclecloud\.com$/,
  description: '.job-details__section:has(> .job-details__description-header)',
  title: '.job-details__title, h1',
  form: 'form',
  sections: true,
  notes: "Oracle Recruiting Cloud (Candidate Experience): Job Info, Job Description, About Us, each a section with its own header. Its posting data holds only the description.",
});
