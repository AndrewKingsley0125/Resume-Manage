(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.App = root.App || {}; root.App.Resume = api; }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const keys = ['company', 'title', 'summary', 'skills', 'experience', 'education'];
  const roleKeys = ['company', 'title', 'overview', 'sentences', 'technologies'];
  // The JD-driven prompt adds each employer's city and state as `location`.
  const optionalRoleKeys = ['location'];
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  // The JD-driven prompt is offered only on the computers listed in main/machine.js: the app's
  // main process sets jdDriven from there, and the page reads it from window.api.jdDriven. Off
  // (everywhere else, and in the web version), a profile saved on it is treated as Standard
  // (prompt, resume, profile editor), and its three employment periods stay saved, untouched.
  const features = { jdDriven: typeof window !== 'undefined' && !!window.api && window.api.jdDriven === true };
  // A profile on the JD-driven prompt gives employment periods only; ChatGPT picks the employers.
  const isJdDriven = profile => features.jdDriven && !!profile && profile.resumePromptMode === 'jd-driven';
  // The work list behind the profile's prompt. A JD-driven profile keeps its three employment
  // periods apart from the Standard work history, so switching prompts never changes either.
  const workOf = profile => (profile ? (isJdDriven(profile) ? profile.jdWorkHistory : profile.workHistory) : null) || [];
  function exact(value, expected, at, optional = []) {
    const extra = object(value) ? Object.keys(value).filter(k => !expected.includes(k)) : [];
    if (!object(value) || expected.some(k => !Object.hasOwn(value, k)) || extra.some(k => !optional.includes(k))) {
      throw new Error(`${at} must contain exactly: ${expected.join(', ')}${optional.length ? ` (and optionally ${optional.join(', ')})` : ''}`);
    }
  }
  function string(value, at) { if (typeof value !== 'string') throw new Error(`${at} must be a string`); }
  function array(value, at) { if (!Array.isArray(value)) throw new Error(`${at} must be an array`); }
  function strings(value, at) { array(value, at); value.forEach((s,i) => string(s, `${at}[${i}]`)); }
  function validate(data, profile) {
    if (object(data) && Object.hasOwn(data, 'error')) throw new Error(String(data.error));
    exact(data, keys, 'Resume');
    for (const k of ['company', 'title', 'summary']) string(data[k], k);
    array(data.skills, 'skills');
    data.skills.forEach((group,i) => {
      if (!object(group) || Object.keys(group).length !== 1 || !Object.keys(group)[0].trim()) throw new Error(`skills[${i}] must contain one category`);
      strings(Object.values(group)[0], `skills[${i}]`);
    });
    array(data.experience, 'experience');
    data.experience.forEach((role,i) => {
      exact(role, roleKeys, `experience[${i}]`, optionalRoleKeys);
      for (const k of ['company','title','overview']) string(role[k], `experience[${i}].${k}`);
      if (Object.hasOwn(role, 'location')) string(role.location, `experience[${i}].location`);
      for (const k of ['sentences','technologies']) strings(role[k], `experience[${i}].${k}`);
    });
    array(data.education, 'education');
    data.education.forEach((e,i) => { exact(e, ['degree'], `education[${i}]`); string(e.degree, `education[${i}].degree`); });
    if (profile) {
      // One role per profile employer. The JSON may word an employer's name its own way
      // ("Snowflake Inc."); that name is what the resume shows.
      const expected = workOf(profile).length;
      if (data.experience.length !== expected) throw new Error(isJdDriven(profile)
        ? `Experience must contain one entry per employment period (${expected}), not ${data.experience.length}.`
        : `Experience must contain one entry per profile employer (${expected}), not ${data.experience.length}.`);
      if (data.experience.some(role => !role.company.trim())) throw new Error('Every experience entry needs a company name.');
    }
    return data;
  }
  function parse(input, profile) {
    const source = String(input).trim();
    // The resume is a fenced JSON block; iteration scores and a research report before it are
    // ignored. Of several blocks, the first that is a resume (or an eligibility error) is used.
    const blocks = [...source.matchAll(/```json\s*\n?([\s\S]*?)\n?```/gi)].map(m => m[1]);
    if (!blocks.length) return validate(JSON.parse(source), profile);
    const resumeShaped = text => {
      try {const data = JSON.parse(text);return object(data) && (Object.hasOwn(data, 'error') || keys.every(k => Object.hasOwn(data, k)));}
      catch (_) {return false;}
    };
    return validate(JSON.parse(blocks.find(resumeShaped) || blocks[0]), profile);
  }
  function seed(profile = {}) {
    return { company: '', title: '', summary: '', skills: [],
      // A JD-driven profile's employers are ChatGPT's, not names kept from an earlier setup.
      experience: workOf(profile).map(w => ({company:isJdDriven(profile) ? '' : w.company || '',title:'',overview:'',sentences:[],technologies:[]})),
      education: (profile.education || []).map(e => ({degree:e.degree || ''})) };
  }
  // Explicit compatibility boundary for resumes saved before overview/technologies existed.
  function migrate(data, profile) {
    const base = seed(profile);
    if (!object(data) || Object.hasOwn(data, 'error')) return base;
    for (const k of ['company','title','summary']) if (typeof data[k] === 'string') base[k] = data[k];
    if (Array.isArray(data.skills)) base.skills = data.skills;
    const old = Array.isArray(data.experience) ? data.experience : [];
    const used = new Set();
    base.experience = base.experience.map((role,i) => {
      let index = old.findIndex((r,j) => !used.has(j) && r && r.company === role.company);
      if (index < 0 && !used.has(i)) index = i;
      const source = old[index] || {}; used.add(index);
      // Employer names the profile does not hold (a JD-driven profile) come from the saved JSON.
      const company = role.company || (typeof source.company === 'string' ? source.company : '');
      const location = typeof source.location === 'string' ? {location: source.location} : {};
      return {...role, company, ...location, title: typeof source.title === 'string' ? source.title : '', overview: typeof source.overview === 'string' ? source.overview : '', sentences: Array.isArray(source.sentences) ? source.sentences.filter(s => typeof s === 'string') : [], technologies: Array.isArray(source.technologies) ? source.technologies.filter(s => typeof s === 'string') : []};
    });
    return base;
  }
  const plainName = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // Pairs each profile job with its JSON role: the same name, then the same name in
  // other wording ("Snowflake" / "Snowflake Inc."), then the same position.
  function pairRoles(work, roles) {
    const used = new Set(), pairs = new Array(work.length).fill(-1);
    const tests = [
      (w, r) => r.company === w.company,
      (w, r) => !!plainName(w.company) && plainName(r.company) === plainName(w.company),
      (w, r) => {const a = plainName(w.company), b = plainName(r.company);return !!a && !!b && (` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `));},
    ];
    for (const test of tests) work.forEach((w, i) => {
      if (pairs[i] >= 0) return;
      const j = roles.findIndex((r, k) => !used.has(k) && r && typeof r.company === 'string' && test(w, r));
      if (j >= 0) {pairs[i] = j;used.add(j);}
    });
    work.forEach((w, i) => {
      if (pairs[i] >= 0) return;
      const j = i < roles.length && !used.has(i) ? i : roles.findIndex((r, k) => !used.has(k));
      if (j >= 0) {pairs[i] = j;used.add(j);}
    });
    return pairs;
  }
  function experience(profile, data) {
    const roles = Array.isArray(data.experience) ? data.experience : [];
    const work = workOf(profile);
    const pairs = pairRoles(work, roles);
    return work.map((work,i) => {
      const role = roles[pairs[i]] || {};
      const all = Array.isArray(role.sentences) ? role.sentences.filter(s => typeof s === 'string') : [];
      // A JD-driven profile has no bullet count or location of its own (its editor hides them).
      const jd = isJdDriven(profile);
      const count = !jd && typeof work.bulletsCount === 'number' && work.bulletsCount >= 0 ? work.bulletsCount : null;
      // The profile's employer name, unless the profile opts into the name written in the JSON.
      // A JD-driven profile has no employer names: ChatGPT selected them, so the JSON's are used.
      const jsonName = typeof role.company === 'string' ? role.company.trim() : '';
      const company = (profile.useJsonEmployerNames === true || isJdDriven(profile) || !work.company) && jsonName ? jsonName : work.company || '';
      // Standard: the location entered on the profile. JD-driven: the one ChatGPT researched.
      const jsonLocation = typeof role.location === 'string' ? role.location.trim() : '';
      return {company,location:jd ? jsonLocation : work.location || jsonLocation,period:work.period || '',workType:work.workType || '',workArrangement:work.workArrangement || '',title:typeof role.title === 'string' ? role.title : '',overview:typeof role.overview === 'string' ? role.overview : '',sentences:count === null ? all : all.slice(0,count),technologies:Array.isArray(role.technologies) ? role.technologies.filter(s => typeof s === 'string') : []};
    });
  }
  /**
   * Toolbar "Entry layout": each field goes on the title line or the meta line,
   * left or right aligned, or is hidden. Fields sharing a slot keep this order,
   * and work type carries the work arrangement. Shared by the templates and DOCX.
   */
  const entryFields = [
    { key: 'company', label: 'Company', default: 'titleLeft', value: r => [r.company] },
    { key: 'period', label: 'Period', default: 'metaLeft', value: r => [r.period] },
    { key: 'location', label: 'Location', default: 'metaLeft', value: r => [r.location] },
    { key: 'workType', label: 'Work type', default: 'metaLeft', value: r => [r.workType, r.workArrangement] },
  ];
  const entrySlotKey = field => `${field}Position`;
  /** Returns { titleLeft, titleRight, metaLeft, metaRight } as arrays of { key, text }. */
  function entryLayout(role, style) {
    style = style || {};
    const slots = { titleLeft: [], titleRight: [], metaLeft: [], metaRight: [], hidden: [] };
    if (role.title) slots.titleLeft.push({ key: 'title', text: role.title });
    for (const f of entryFields) {
      const chosen = style[entrySlotKey(f.key)];
      const slot = Object.hasOwn(slots, chosen) ? chosen : f.default;
      for (const text of f.value(role).filter(Boolean)) slots[slot].push({ key: f.key, text });
    }
    delete slots.hidden;
    return slots;
  }
  return { validate, parse, seed, migrate, experience, entryFields, entrySlotKey, entryLayout, isJdDriven, workOf, features };
});
