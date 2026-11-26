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
