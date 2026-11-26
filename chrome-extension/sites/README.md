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

A file may take over a whole step of the run. Each is optional, each is asked only where that
site's markup is, and the general rules run when a file does not answer.

jd(doc)                    read this site's posting itself: {title, company, description}
blocker(doc)               a screen only this site puts up: {kind, message}
field(field, el)           its last word on one question (its text, type, whether it is yours)
fill(entry, item)          put the answer in its own control; true means it is in
next(doc)                  the element this site moves on with
submit(doc)                the element it finishes with
settled(doc)               true once it has stopped redrawing

Every hook is given a toolkit as its last argument: text, ownText, visible, ariaName, comboInput,
label, cleanLabel, pause, setValue(el, value), click(el), waitFor(check). So a file can read and
fill its own site without reaching into the scanner, and a site that shares nothing with ordinary
HTML forms - questions as divs, answers as tiles, a link instead of a Next button - is taught by
one file. There is a fixture of exactly that shape in scripts/verify-question-scan.cjs.

Two more a file may add:

applyWords   wording that opens this site's application, tried before the general wording
apply(doc)   the application is somewhere else entirely: return the element to click, or
             {clicked, url} for a site whose form lives at an address of its own

And a file may put traits on the controls it describes, which travel with the question to the
filling: typedIsEnough (typed text stands on its own, so an ambiguous suggestion list is not an
error) and searchSubmit: 'enter' (its search only runs when the typed text is submitted). Any
other field a control() returns travels the same way, so a new trait needs no change here.

No site is named in the scanner's code any more. The site names that remain in its comments
describe shapes - a heading above a field, a button over a hidden select, a pair of buttons
standing in for a checkbox - and name the site that first showed the shape.

