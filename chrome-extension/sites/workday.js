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
  // Its menus: a searchable prompt lists its choices as multiselectlistitem rows, drawn away
  // from the box that opens them.
  optionRows: '[data-uxi-widget-type="multiselectlistitem"]',
  // A searchable prompt ("How did you hear about us?", school) is a text box whose choices
  // appear after typing and Enter; the choice stands beside it as a selected item.
  isCombobox: el => !!el && el.getAttribute('data-uxi-widget-type') === 'selectinput',
  // What it already holds: the selected items in its own field block.
  chosen(el, api) {
    const input = api.comboInput(el);
    if (!input || input.getAttribute('data-uxi-widget-type') !== 'selectinput') return null;
    const box = el.closest('[data-automation-id^="formField-"]') || el.closest('[data-automation-id="multiselectInputContainer"]')?.parentElement;
    const chosen = [...(box?.querySelectorAll('[data-automation-id="selectedItem"]') || [])].map(api.text).filter(Boolean);
    return chosen.length ? chosen : null;
  },
  // Its choice rows live elsewhere in the page, tied to the box by a prompt id.
  lists(el, input) {
    const id = input && input.getAttribute('data-uxi-widget-type') === 'selectinput' && input.getAttribute('data-uxi-multiselect-id');
    if (!id) return null;
    const rows = [...document.querySelectorAll(`[data-uxi-widget-type="multiselectlistitem"][data-uxi-multiselect-id="${CSS.escape(id)}"]`)].map(row => row.parentElement).filter(Boolean);
    return rows.length ? rows : null;
  },
  // Answered as text and searched for on the page: its choices only load from a search.
  control(el, {input}) {
    if (!input || input.getAttribute('data-uxi-widget-type') !== 'selectinput') return null;
    const box = el.closest('[data-automation-id^="formField-"]') || el.closest('[data-automation-id="multiselectInputContainer"]')?.parentElement;
    const chosen = [...(box?.querySelectorAll('[data-automation-id="selectedItem"]') || [])].some(item => (item.innerText || '').trim());
    // Its search only runs when the typed text is submitted.
    return {kind: 'workday-prompt', answerFormat: 'text', fillMode: 'search', optionsStatus: 'not-applicable', options: [], answered: chosen, searchSubmit: 'enter'};
  },
  // It asks how to start after Apply. Autofill with Resume is taken, so it reads the resume
  // this job uploads on the next step instead of starting from a blank form.
  applyWords: [/^autofill with (?:my )?resume$/i],
});
