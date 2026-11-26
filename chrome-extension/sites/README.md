One job site's rules. Every file in this folder registers itself here, and page-tools.js
picks the one whose host matches the page it is on; a site with no file of its own is read by
the general rules, which is how most company career pages work. A field left out falls back to
the general one, so a file may hold as little as a name and a host.
  name         what this site is called (its saved answers are kept under this name)
  host         the hostname pattern that chooses this file
  description  where the job description is, for reading the JD
  title        where the job title is
  form         what counts as the application form
  sections     true when the description is several blocks that must be joined
  notes        anything a reader of this file should know

marker       the markup that says "this is this site", so its rules are used wherever that
             markup is - an ATS inside an employer's own page, or in an iframe, is the same ATS
             and its questions are read the same way
board        the container a job board draws a posting in, on any employer's domain
boardExtras  the parts of that container that are not the job description
blocks       the element that holds one question (Workday's formField blocks)
titles       where such a block keeps its question text (Ashby's question titles)

Everything a file leaves out falls back to the general rules, and a site that is not on the page
contributes nothing - so the rules a page is read with are exactly what they were before these
files existed. More of the pipeline (how a control is recognised, how its choices are opened and
chosen, how a value is put in) moves here next, the same way.

A file may also answer questions about its own controls. Each is optional, each is asked only
where that site's markup is, and the first site to answer wins; with no answer the general rules
decide, exactly as before.

popups       the menu a control of this site opens
optionRows   the rows inside such a menu that are its choices
isCombobox   whether an element of this site is a dropdown the general rules would miss
lists(el,input)   choice lists this site draws elsewhere on the page
chosen(el)        what one of its controls already holds
control(el,{input,lists})  how this site draws one control: {kind, freeText, answerFormat,
             fillMode, optionsStatus, options, answered} - any field left out is worked out
             by the general rules

Each hook is given the scanner's small helpers as its last argument (text, visible, ariaName,
comboInput). How a value is actually typed, chosen and committed stays general and is chosen by
`kind`, because those mechanics are shared by every site that draws a control that way.

