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
