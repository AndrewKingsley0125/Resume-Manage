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
  // Its markup, wherever it is served from: Oracle hosts the flow under employers' own domains.
  marker: '.cx-select-input, .cx-select__list, .cx-single-select-combo-box, cx-autosuggest-form-element',
  // Candidate Experience draws a dropdown as a grid of cells rather than listbox options, and
  // its menus as its own lists.
  popups: '.cx-select__list',
  optionRows: '[role="gridcell"].cx-select__list-item',
  // Two of its controls are answered as text: the grid-backed menus (typed, then the matching
  // suggestion is taken) and its auto-suggest combo boxes, which accept a typed value.
  control(el, {input, lists}) {
    const grid = el.getAttribute('aria-haspopup') === 'grid' || input?.getAttribute('aria-haspopup') === 'grid'
      || !!input?.matches('.cx-select-input') || (lists || []).some(list => list.matches('[role="grid"],.cx-select__list'));
    // Typed text stands on its own in both: the suggestion list is a help, not the answer.
    if (grid) return {kind: 'grid-text', freeText: true, answerFormat: 'text', fillMode: 'text', optionsStatus: 'not-applicable', typedIsEnough: true};
    const suggest = !!input && !input.readOnly && (input.matches('.cx-select-input--auto-suggest') || !!input.closest('.cx-single-select-combo-box,cx-autosuggest-form-element'));
    return suggest ? {kind: 'oracle-free-text', freeText: true, answerFormat: 'text', typedIsEnough: true} : null;
  },
});
