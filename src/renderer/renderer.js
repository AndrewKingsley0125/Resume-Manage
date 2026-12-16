(() => {
  const grid = document.getElementById('grid');
  const emptyState = document.getElementById('empty-state');
  const newProfileBtn = document.getElementById('new-profile-btn');
  const emptyCreateBtn = document.getElementById('empty-create-btn');

  const modal = document.getElementById('modal');
  const modalTitle = document.getElementById('modal-title');
  const previewAvatar = document.getElementById('preview-avatar');
  document.getElementById('own-answer-add')?.addEventListener('click', () => {
    document.getElementById('own-answers')?.append(ownAnswerRow());
  });
  const rerollBtn = document.getElementById('reroll-color');
  const saveBtn = document.getElementById('save-profile');

  const fieldIds = {
    firstName: 'first-name',
    lastName: 'last-name',
    dob: 'dob',
    location: 'location',
    phone: 'phone',
    email: 'email',
    ssn: 'ssn',
    dl: 'dl',
    dlIssuedDate: 'dl-issued',
    dlExpireDate: 'dl-expire',
    linkedin: 'linkedin',
    github: 'github',
    website: 'website',
    portfolio: 'portfolio',
    title: 'profile-title',
    saveFolder: 'save-folder',
  };
  const boolFieldIds = {
    linkedinVisible: 'linkedin-visible',
    githubVisible: 'github-visible',
    useJsonEmployerNames: 'use-json-employer-names',
  };
  // Switches that start off; the rest (visibility) start on.
  const boolDefaults = { useJsonEmployerNames: false };
  const boolDefault = key => Object.hasOwn(boolDefaults, key) ? boolDefaults[key] : true;
  const fieldEls = Object.fromEntries(
    Object.entries(fieldIds).map(([key, id]) => [key, document.getElementById(id)])
  );
  const boolFieldEls = Object.fromEntries(
    Object.entries(boolFieldIds).map(([key, id]) => [key, document.getElementById(id)])
  );

  const confirmModal = document.getElementById('confirm');
  const confirmText = document.getElementById('confirm-text');
  const confirmDeleteBtn = document.getElementById('confirm-delete');

  const themeToggleBtn = document.getElementById('theme-toggle');

  /**
   * @typedef {Object} Profile
   * @property {string} id
   * @property {string} color
   * @property {number} createdAt
   * @property {string} firstName
   * @property {string} lastName
   * @property {string} dob
   * @property {string} location
   * @property {string} phone
   * @property {string} email
   * @property {string} ssn
   * @property {string} dl
   * @property {string} dlIssuedDate
   * @property {string} dlExpireDate
   * @property {string} linkedin
   * @property {boolean} linkedinVisible
   * @property {string} github
   * @property {boolean} githubVisible
   * @property {string} title
   * @property {string} saveFolder
   * @property {string} templateId
   * @property {'profile'|'jd-driven'|'custom'} resumePromptMode
   * @property {string} customResumePrompt
   * @property {Array<{company:string,role:string,title:string,period:string,location:string,bulletsCount:(number|null)}>} workHistory
   * @property {Array<{institution:string,degree:string,period:string}>} education
   * @property {Array<{institution:string,certification:string,date:string}>} certifications
   */
  /** @type {Profile[]} */
  let profiles = [];

  /** Editor state */
  let editor = {
    mode: 'create', // 'create' | 'edit'
    targetId: null,
    color: '#6c8cff',
  };

  /** Pending delete state */
  let pendingDeleteId = null;

  // ---------- Theme ----------

  function getCurrentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light'
      ? 'light'
      : 'dark';
  }

  function applyTheme(theme, persist) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    if (persist) {
      try {
        localStorage.setItem('theme', next);
      } catch (_) {
        /* ignore */
      }
    }
    updateThemeButton(next);
  }

  function updateThemeButton(theme) {
    if (!themeToggleBtn) return;
    const next = theme === 'light' ? 'dark' : 'light';
    themeToggleBtn.setAttribute('aria-label', `Switch to ${next} theme`);
    themeToggleBtn.title = `Switch to ${next} theme`;
  }

  function initTheme() {
    updateThemeButton(getCurrentTheme());

    if (themeToggleBtn) {
      themeToggleBtn.addEventListener('click', () => {
        applyTheme(getCurrentTheme() === 'light' ? 'dark' : 'light', true);
      });
    }

    // Follow the OS theme until the user has made an explicit choice.
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      const handler = (e) => {
        let saved = null;
        try {
          saved = localStorage.getItem('theme');
        } catch (_) {
          /* ignore */
        }
        if (saved !== 'light' && saved !== 'dark') {
          applyTheme(e.matches ? 'light' : 'dark', false);
        }
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', handler);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(handler);
      }
    }
  }

  // ---------- Utilities ----------

  function uid() {
    return (
      Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    );
  }

  /**
   * Generate a pleasant random color using HSL.
   * High saturation + medium lightness keeps white text readable.
   */
  function randomColor() {
    const hue = Math.floor(Math.random() * 360);
    const sat = 60 + Math.floor(Math.random() * 25); // 60-85%
    const light = 45 + Math.floor(Math.random() * 12); // 45-57%
    return hslToHex(hue, sat, light);
  }

  function hslToHex(h, s, l) {
    s /= 100;
    l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const color =
        l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      return Math.round(255 * color)
        .toString(16)
        .padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  }

  function initialFor(profile) {
    const source = (profile.firstName || profile.lastName || '').trim();
    if (!source) return '?';
    return source.charAt(0).toUpperCase();
  }

  function normalizeCount(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!isFinite(n) || n < 0) return null;
    return Math.floor(n);
  }

  function fullName(profile) {
    return `${profile.firstName || ''} ${profile.lastName || ''}`.trim();
  }

  function displayName(profile) {
    return fullName(profile) || 'Unnamed profile';
  }

  /**
   * Migrate any older profile shape (e.g. `{ name }`) into the new schema.
   * Always returns a fully-populated profile so the rest of the code can
   * assume every field exists.
   */
  function normalizeProfile(p) {
    if (!p || typeof p !== 'object') return null;
    let firstName = typeof p.firstName === 'string' ? p.firstName : '';
    let lastName = typeof p.lastName === 'string' ? p.lastName : '';
    if (!firstName && !lastName && typeof p.name === 'string') {
      const parts = p.name.trim().split(/\s+/);
      firstName = parts[0] || '';
      lastName = parts.slice(1).join(' ');
    }
    return {
      id: p.id || uid(),
      color: p.color || randomColor(),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      firstName,
      lastName,
      dob: p.dob || '',
      location: p.location || '',
      phone: p.phone || '',
      email: p.email || '',
      ssn: p.ssn || '',
      dl: p.dl || '',
      dlIssuedDate: p.dlIssuedDate || '',
      dlExpireDate: p.dlExpireDate || '',
      linkedin: p.linkedin || '',
      linkedinVisible:
        typeof p.linkedinVisible === 'boolean' ? p.linkedinVisible : true,
      github: p.github || '',
      githubVisible:
        typeof p.githubVisible === 'boolean' ? p.githubVisible : true,
      website: p.website || '',
      portfolio: p.portfolio || '',
      useJsonEmployerNames: p.useJsonEmployerNames === true,
      // Migrated from the older `seniorityLevel` field.
      title: p.title || p.seniorityLevel || '',
      applicationDetails: window.App.ApplicationProfile.normalize(p.applicationDetails),
      applicationMode: window.App.ProfileWorkflow.normalizeMode(p.applicationMode),
      extensionJobLinks: window.App.ProfileWorkflow.normalizeJobLinks(p.extensionJobLinks),
      // Full auto stops for you to review the resume before exporting it (off: fully automatic).
      fullAutoReviewResume: p.fullAutoReviewResume === true,
      // Auto-fill clicks the final Submit itself (off: it stops there for you to submit).
      autoSubmit: p.autoSubmit === true,
      // A job that has ended deletes its own ChatGPT conversation from your ChatGPT history
      // (off: the conversation stays there). On for a profile that has never set it.
      deleteChat: p.deleteChat !== false,
      // A job waiting for a code the site emailed reads it from the Gmail its Chrome profile is
      // signed in to (off, unless you turn it on: it reads your mailbox).
      emailCodes: p.emailCodes === true,
      // The resume file put into job sites' resume uploads (DOCX unless PDF was chosen).
      uploadFormat: p.uploadFormat === 'pdf' ? 'pdf' : 'docx',
      // LinkedIn, GitHub, website and portfolio boxes on applications: filled only where the form
      // requires them (off: filled wherever the form has them).
      linksOnlyRequired: p.linksOnlyRequired === true,
      // Questions you answered yourself, for the ones application forms ask that nothing else
      // here fills. Each is used wherever that question comes up again.
      customAnswers: (Array.isArray(p.customAnswers) ? p.customAnswers : [])
        .map((item) => ({
          question: typeof item?.question === 'string' ? item.question.slice(0, 300) : '',
          answer: typeof item?.answer === 'string' ? item.answer.slice(0, 2000) : '',
        }))
        .filter((item) => item.question.trim() && item.answer.trim())
        .slice(0, 100),
      // Automatic mode on the Auto apply board: how many applications it sends and runs at the
      // same time. 0 (the default) is off, and the board waits for you to press Send and Full auto.
      autoPilot: Math.min(10, Math.max(0, Math.trunc(Number(p.autoPilot) || 0))),
      // Automatic mode sends nothing new while this many jobs are in Waiting on You. 0 (the
      // default) is no limit.
      autoWaitLimit: Math.min(50, Math.max(0, Math.trunc(Number(p.autoWaitLimit) || 0))),
      // The job sites automatic mode applies to ("Workday", "Greenhouse", "Other", ...). Empty
      // (the default): every site.
      autoSites: Array.isArray(p.autoSites) ? [...new Set(p.autoSites.filter((s) => typeof s === 'string' && s))] : [],
      // Resume prompt source: built from the profile, or the profile's own custom prompt.
      resumePromptMode: ['custom', 'jd-driven'].includes(p.resumePromptMode) ? p.resumePromptMode : 'profile',
      customResumePrompt: typeof p.customResumePrompt === 'string' ? p.customResumePrompt : '',
      saveFolder: typeof p.saveFolder === 'string' ? p.saveFolder : '',
      // Profiles saved with a since-removed template fall back to Classic.
      templateId: typeof p.templateId === 'string' && window.App.Templates.list().some((t) => t.id === p.templateId)
        ? p.templateId : 'classic',
      // Whether the user has explicitly confirmed a resume template. When
      // false, selecting the profile routes through the template picker once;
      // afterwards it goes straight to the workspace.
      templateChosen: typeof p.templateChosen === 'boolean' ? p.templateChosen : false,
      workHistory: Array.isArray(p.workHistory)
        ? p.workHistory.map((w) => ({
            company: (w && w.company) || '',
            title: (w && w.title) || '',
            // Optional role shown in the resume prompt; older profiles fall back to their legacy title.
            role: w && typeof w.role === 'string' ? w.role : (w && w.title) || '',
            workType: (w && w.workType) || '',
            workArrangement: (w && w.workArrangement) || '',
            period: (w && w.period) || '',
            location: (w && w.location) || '',
            bulletsCount: normalizeCount(w && w.bulletsCount),
          }))
        : [],
      // The JD-driven prompt's three employment periods (period, work type, work model), kept
      // apart from workHistory so switching prompts never changes either list.
      jdWorkHistory: (Array.isArray(p.jdWorkHistory) ? p.jdWorkHistory : []).slice(0, 3).map((w) => ({
        period: (w && w.period) || '',
        workType: (w && w.workType) || '',
        workArrangement: (w && w.workArrangement) || '',
      })),
      education: Array.isArray(p.education)
        ? p.education.map((e) => ({
            institution: (e && e.institution) || '',
            degree: (e && e.degree) || '',
            period: (e && e.period) || '',
          }))
        : [],
      certifications: Array.isArray(p.certifications)
        ? p.certifications.map((c) => ({
            institution: (c && c.institution) || '',
            certification: (c && c.certification) || '',
            date: (c && c.date) || '',
          }))
        : [],
    };
  }

  // ---------- Persistence ----------

  async function loadProfiles() {
    try {
      const list = await window.api.listProfiles();
      const incoming = Array.isArray(list) ? list : [];
      profiles = incoming.map(normalizeProfile).filter(Boolean);
    } catch (err) {
      console.error(err);
      profiles = [];
    }
    migrateLegacyStyleKeys();
    render();
  }

  /**
   * One-time per-session migration: existing per-profile style was stored
   * as `style:{profileId}`. Templates are now per-(profile, template), so
   * copy any legacy entry to `style:{profileId}:classic` (the default
   * template). The legacy key is left untouched so older builds
   * still work if the data is opened in them.
   */
  function migrateLegacyStyleKeys() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const m = key.match(/^style:([^:]+)$/);
        if (!m) continue;
        const target = `style:${m[1]}:classic`;
        if (localStorage.getItem(target) != null) continue;
        const val = localStorage.getItem(key);
        if (val != null) localStorage.setItem(target, val);
      }
    } catch (_) { /* ignore */ }
  }

  // Takes in what any window saved. Profiles are updated in place, as tiles and the open
  // workspace hold on to them.
  async function syncProfiles() {
    let list;
    try { list = await window.api.listProfiles(); } catch (_) { return; }
    if (!Array.isArray(list)) return;
    const fresh = list.map(normalizeProfile).filter(Boolean);
    if (JSON.stringify(fresh) === JSON.stringify(profiles)) return;
    const held = new Map(profiles.map((p) => [p.id, p]));
    profiles = fresh.map((p) => held.has(p.id) ? Object.assign(held.get(p.id), p) : p);
    render();
    if (barProfileId && document.body.dataset.view === 'workspace') {
      const open = barProfile();
      if (open) window.App.ExtensionWorkspace.refreshSettings(open);
      else handleRoute();
    }
  }

  async function persist() {
    try {
      await window.api.saveProfiles(profiles);
    } catch (err) {
      console.error('Failed to save profiles', err);
    }
  }

  // ---------- Rendering ----------

  function render() {
    grid.innerHTML = '';

    if (profiles.length === 0) {
      emptyState.classList.remove('hidden');
      grid.classList.add('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    grid.classList.remove('hidden');

    for (const p of profiles) {
      grid.appendChild(buildTile(p));
    }
    refreshOverview();
  }
  // The summary strip and each card's numbers, read from the jobs and save folders.
  function refreshOverview() {
    if (!window.App.HomeOverview || document.body.dataset.view !== 'list') return;
    window.App.HomeOverview.refresh(profiles, { onOpen: selectProfile });
  }

  function buildTile(profile) {
    const label = displayName(profile);

    const tile = document.createElement('div');
    tile.className = 'tile group relative flex cursor-pointer flex-col gap-3.5 rounded-2xl border border-line bg-elev p-4 transition duration-[180ms] hover:-translate-y-0.5 hover:border-line-strong hover:shadow-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
    tile.tabIndex = 0;
    tile.setAttribute('role', 'button');
    tile.setAttribute('aria-label', `Open profile ${label}`);

    const actions = document.createElement('div');
    // Shown when you point at the card, on its own background over the name's end.
    actions.className = 'tile-actions absolute right-3 top-3 z-[1] flex gap-1 rounded-lg bg-elev p-0.5 opacity-0 shadow-[0_2px_8px_rgba(0,0,0,0.08)] transition-opacity group-focus-within:opacity-100 group-hover:opacity-100';

    const editBtn = document.createElement('button');
    editBtn.className = 'icon-btn h-[30px] w-[30px] bg-hover text-ink hover:bg-hover-strong hover:text-ink';
    editBtn.title = 'Edit';
    editBtn.setAttribute('aria-label', `Edit ${label}`);
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditor('edit', profile);
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'icon-btn danger h-[30px] w-[30px] bg-hover text-ink hover:border-danger-line hover:bg-danger-bg hover:text-danger-hover';
    delBtn.title = 'Delete';
    delBtn.setAttribute('aria-label', `Delete ${label}`);
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openConfirmDelete(profile);
    });

    // Its saved applications, without opening the profile.
    const processBtn = document.createElement('button');
    processBtn.className = 'icon-btn h-[30px] w-[30px] bg-hover text-ink hover:bg-hover-strong hover:text-ink';
    processBtn.title = 'Manage process';
    processBtn.setAttribute('aria-label', `Manage process for ${label}`);
    processBtn.textContent = '▤';
    processBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.App.Process) window.App.Process.open(profile);
    });

    actions.append(processBtn, editBtn, delBtn);

    const avatar = document.createElement('div');
    avatar.className = 'avatar h-12 w-12 flex-none rounded-[14px] text-[22px] tracking-[0.5px] shadow-[0_4px_12px_rgba(0,0,0,0.18)] [text-shadow:0_1px_3px_rgba(0,0,0,0.25)]';
    avatar.style.backgroundColor = profile.color;
    avatar.textContent = initialFor(profile);

    const name = document.createElement('div');
    name.className = 'tile-name max-w-full truncate text-[15px] font-semibold text-ink';
    name.textContent = label;
    name.title = label;
    // Who: the avatar, the name, and the role it applies for.
    const who = document.createElement('div');
    who.className = 'flex min-w-0 items-center gap-3';
    const names = document.createElement('div');
    names.className = 'flex min-w-0 flex-col gap-0.5';
    const role = document.createElement('div');
    role.className = 'tile-role truncate text-xs text-muted';
    role.textContent = (profile.title || '').trim() || 'No target role set';
    names.append(name, role);
    who.append(avatar, names);

    tile.append(actions, who);
    if (window.App.HomeOverview) tile.append(window.App.HomeOverview.tileBody(profile));

    tile.addEventListener('click', () => selectProfile(profile));
    tile.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectProfile(profile);
      }
    });

    return tile;
  }

  function selectProfile(profile) {
    // Skip the template picker for profiles that have already confirmed a
    // template; only first-timers go through the picker. Users can still
    // change the template later via "Change template" in the workspace.
    if (profile.applicationMode === 'extension' || profile.templateChosen) {
      window.location.hash = `#/profile/${encodeURIComponent(profile.id)}`;
    } else {
      window.location.hash = `#/profile/${encodeURIComponent(profile.id)}/template`;
    }
  }

  // ---------- Router ----------

  function setView(view, profile) {
    document.body.dataset.view = view;
    if (view === 'list') setTimeout(refreshOverview, 0);
    if (view !== 'picker') pickerFromBar = false;
    const subtitle = document.getElementById('subtitle');
    if (subtitle) {
      if (view === 'list') subtitle.textContent = 'Choose a profile to continue';
      else if (view === 'picker') subtitle.textContent = 'Choose a resume template';
      else if (view === 'discovery') subtitle.textContent = 'Find jobs for your profiles';
    }
    window.App.ExtensionWorkspace.close();
    if (window.App.Discovery) {
      if (view === 'discovery') window.App.Discovery.open();
      else window.App.Discovery.close();
    }
    if (view === 'workspace' && profile) fillWorkspaceBar(profile);
    const extensionMode = view === 'workspace' && profile && profile.applicationMode === 'extension';
    document.getElementById('manual-workspace').hidden = !!extensionMode;
    document.getElementById('extension-workspace').hidden = !extensionMode;
    if ((view !== 'workspace' || extensionMode) && window.App && window.App.Workspace) {
      window.App.Workspace.close();
    }
    if (view === 'picker' && profile) {
      renderPicker(profile);
    }
    if (view === 'workspace' && profile && window.App && window.App.Workspace) {
      if (extensionMode) {
        window.App.ExtensionWorkspace.open(profile, async links => {
          const target = profiles.find(p => p.id === profile.id);
          if (!target) throw new Error('Profile no longer exists.');
          const updated = profiles.map(p => p === target ? {...p, extensionJobLinks: links} : p);
          const ok = await window.api.saveProfiles(updated);
          if (ok === false) throw new Error('Could not save job links.');
          // Keep references held by tiles and the active workspace current.
          target.extensionJobLinks = links;
        }, () => openEditor('edit', profiles.find(p => p.id === profile.id)), async patch => {
          const target = profiles.find(p => p.id === profile.id);
          if (!target) throw new Error('Profile no longer exists.');
          const ok = await window.api.saveProfiles(profiles.map(p => p === target ? {...p, ...patch} : p));
          if (ok === false) throw new Error('Could not save the setting.');
          Object.assign(target, patch);
        });
      } else {
        window.App.Workspace.open(profile);
      }
    }
  }

  // ---------- The profile's bar (both modes) ----------
  // Who the profile is, Manual or Auto, and its template, process and settings, in one bar at
  // the top, the same in both modes.
  let barProfileId = null;
  // Set when the template picker is opened from the bar, so it returns to the profile.
  let pickerFromBar = false;
  const barProfile = () => profiles.find((p) => p.id === barProfileId) || null;
  function fillWorkspaceBar(profile) {
    barProfileId = profile.id;
    const avatar = document.getElementById('ws-avatar');
    if (avatar) {
      avatar.style.backgroundColor = profile.color || '#6c8cff';
      avatar.textContent = initialFor(profile);
    }
    const name = document.getElementById('ws-name');
    if (name) name.textContent = displayName(profile);
    const meta = document.getElementById('ws-meta');
    if (meta) meta.textContent = [profile.title, profile.location].map((v) => String(v || '').trim()).filter(Boolean).join(' · ');
    const tpl = window.App.Templates && window.App.Templates.get(profile.templateId || 'classic');
    const label = document.getElementById('ws-template-label');
    if (label) label.textContent = tpl ? tpl.name : 'Classic';
    const auto = profile.applicationMode === 'extension';
    for (const [id, on] of [['ws-mode-manual', !auto], ['ws-mode-auto', auto]]) {
      const option = document.getElementById(id);
      if (option) { option.setAttribute('aria-checked', String(on)); option.tabIndex = on ? 0 : -1; }
    }
  }
  // Manual or Auto: saved on the profile, and the screen below switches at once.
  async function switchMode(mode) {
    const target = barProfile();
    if (!target || window.App.ProfileWorkflow.normalizeMode(mode) === target.applicationMode) return;
    target.applicationMode = window.App.ProfileWorkflow.normalizeMode(mode);
    await persist();
    render();
    if (document.body.dataset.view === 'workspace') setView('workspace', target);
  }
  function bindWorkspaceBar() {
    document.querySelectorAll('.ws-mode-option').forEach((option) => {
      option.addEventListener('click', () => switchMode(option.dataset.mode));
      // Arrow keys move between the two, as in any radio group.
      option.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const other = document.querySelector(`.ws-mode-option:not([data-mode="${option.dataset.mode}"])`);
        if (other) { other.focus(); switchMode(other.dataset.mode); }
      });
    });
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('ws-template-btn', () => { const p = barProfile(); if (p) pickerFromBar = true; if (p) window.location.hash = `#/profile/${encodeURIComponent(p.id)}/template`; });
    on('ws-manage-process', () => { const p = barProfile(); if (p && window.App.Process) window.App.Process.open(p); });
    on('ws-edit-profile', () => { const p = barProfile(); if (p) openEditor('edit', p); });
    // In Auto mode the avatar opens the profile; in Manual mode the editor shows its details.
    on('ws-avatar', () => { const p = barProfile(); if (p && p.applicationMode === 'extension') openEditor('edit', p); });
  }

  function handleRoute() {
    const hash = window.location.hash || '#/';
    if (hash === '#/discovery') { setView('discovery'); return; }
    const mt = hash.match(/^#\/profile\/([^/]+)\/template$/);
    if (mt) {
      const id = decodeURIComponent(mt[1]);
      const profile = profiles.find((p) => p.id === id);
      if (!profile) { window.location.hash = '#/'; return; }
      // Both modes use the template: Auto apply exports its resumes with it too.
      setView('picker', profile);
      return;
    }
    const m = hash.match(/^#\/profile\/([^/]+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const profile = profiles.find((p) => p.id === id);
      if (!profile) { window.location.hash = '#/'; return; }
      setView('workspace', profile);
      return;
    }
    setView('list');
  }

  // ---------- Template picker ----------

  let pickerSelectedId = null;
  let pickerProfile = null;

  function renderPicker(profile) {
    pickerProfile = profile;
    pickerSelectedId = profile.templateId || 'classic';
    const grid = document.getElementById('template-grid');
    const nameEl = document.getElementById('picker-profile-name');
    if (nameEl) nameEl.textContent = displayName(profile);
    // Changing it from the profile's bar goes back there; a first choice continues on.
    const changing = pickerFromBar || profile.templateChosen === true;
    const back = document.getElementById('picker-back-btn');
    if (back) back.textContent = changing ? '← Back' : '← Profiles';
    const next = document.getElementById('picker-next');
    if (next) next.textContent = changing ? 'Use this template' : 'Next →';
    if (!grid) return;
    grid.innerHTML = '';
    const templates = (window.App && window.App.Templates && window.App.Templates.list()) || [];
    for (const tpl of templates) {
      grid.appendChild(buildTemplateTile(tpl));
    }
    updatePickerSelection();
  }

  // Picker tile styles. `template-tile` is a hook (selection toggles `selected`).
  const TEMPLATE_TILE_CLASS =
    'template-tile flex cursor-pointer flex-col items-stretch overflow-hidden rounded-panel border-2 border-line bg-elev p-0 text-left ' +
    'transition-[border-color,box-shadow,transform] duration-150 hover:border-line-strong hover:shadow-soft ' +
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ' +
    '[&.selected]:!border-accent [&.selected]:!shadow-[0_0_0_3px_var(--accent-ring)]';
  // The thumbnail markup comes from each template (src/renderer/templates/*.js) and
  // uses the marker classes tpl-thumb / tt-*; they are styled from here.
  const TEMPLATE_THUMB_CLASS =
    'pointer-events-none aspect-[8.5/11] overflow-hidden border-b border-line bg-white ' +
    '[&_.tpl-thumb]:h-full [&_.tpl-thumb]:w-full [&_.tpl-thumb]:bg-white [&_.tpl-thumb]:px-2 [&_.tpl-thumb]:py-2.5 [&_.tpl-thumb]:text-[#cbd5e1] ' +
    '[&_.tt-name]:mb-[5px] [&_.tt-name]:h-2 [&_.tt-name]:w-[55%] [&_.tt-name]:rounded-sm [&_.tt-name]:bg-[#334155] ' +
    '[&_.tt-tag]:mb-2 [&_.tt-tag]:h-[5px] [&_.tt-tag]:w-[40%] [&_.tt-tag]:rounded-sm [&_.tt-tag]:bg-[#94a3b8] ' +
    '[&_.tt-name.center]:mx-auto [&_.tt-tag.center]:mx-auto ' +
    '[&_.tt-row]:mb-2 [&_.tt-row]:flex [&_.tt-row]:gap-1 [&_.tt-row.center]:justify-center ' +
    '[&_.tt-row_span]:block [&_.tt-row_span]:h-1 [&_.tt-row_span]:w-3.5 [&_.tt-row_span]:rounded-sm [&_.tt-row_span]:bg-[#cbd5e1] ' +
    '[&_.tt-block]:mb-[5px] [&_.tt-block]:rounded-sm [&_.tt-block]:bg-[#e2e8f0] [&_.tt-block.s]:h-3.5 [&_.tt-block.m]:h-[22px]';

  function buildTemplateTile(tpl) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = TEMPLATE_TILE_CLASS;
    tile.dataset.templateId = tpl.id;
    tile.setAttribute('aria-label', `Choose template ${tpl.name}`);

    const thumbWrap = document.createElement('div');
    thumbWrap.className = TEMPLATE_THUMB_CLASS;
    if (typeof tpl.thumbnail === 'function') {
      thumbWrap.innerHTML = tpl.thumbnail();
    } else {
      thumbWrap.innerHTML = '<div class="tpl-thumb tpl-thumb-classic"></div>';
    }

    const meta = document.createElement('div');
    meta.className = 'px-3.5 py-3';
    const name = document.createElement('div');
    name.className = 'mb-1 text-sm font-bold';
    name.textContent = tpl.name || tpl.id;
    const desc = document.createElement('div');
    desc.className = 'muted small m-0 leading-[1.35]';
    desc.textContent = tpl.description || '';
    meta.append(name, desc);

    tile.append(thumbWrap, meta);
    tile.addEventListener('click', () => {
      pickerSelectedId = tpl.id;
      updatePickerSelection();
    });
    tile.addEventListener('dblclick', () => {
      pickerSelectedId = tpl.id;
      confirmPickerSelection();
    });
    return tile;
  }

  function updatePickerSelection() {
    document.querySelectorAll('.template-tile').forEach((el) => {
      el.classList.toggle('selected', el.dataset.templateId === pickerSelectedId);
    });
    const nextBtn = document.getElementById('picker-next');
    if (nextBtn) nextBtn.disabled = !pickerSelectedId;
  }

  async function confirmPickerSelection() {
    if (!pickerProfile || !pickerSelectedId) return;
    const idx = profiles.findIndex((p) => p.id === pickerProfile.id);
    if (idx >= 0) {
      const changed =
        profiles[idx].templateId !== pickerSelectedId ||
        profiles[idx].templateChosen !== true;
      profiles[idx].templateId = pickerSelectedId;
      // Mark the template as confirmed so future selections skip the picker.
      profiles[idx].templateChosen = true;
      if (changed) await persist();
    }
    window.location.hash = `#/profile/${encodeURIComponent(pickerProfile.id)}`;
  }

  // ---------- Editor (create / edit) ----------

  // ---------- Questions you answer yourself ----------
  // A question an application asked that nothing else here filled, with the answer to use
  // wherever it comes up again (chrome-extension/core.mjs decides when it comes up again).
  function ownAnswerRow(question = '', answer = '') {
    const row = document.createElement('div');
    row.className = 'own-answer flex flex-wrap items-start gap-2';
    const make = (kind, placeholder, max) => {
      const box = document.createElement('input');
      box.className = 'field-input min-w-0 flex-[2_1_200px]';
      box.type = 'text';box.maxLength = max;box.placeholder = placeholder;box.dataset.own = kind;
      box.autocomplete = 'off';
      return box;
    };
    const ask = make('question', 'Question, as the form asks it', 300);
    const said = make('answer', 'Your answer', 2000);
    ask.value = question;said.value = answer;
    const remove = document.createElement('button');
    remove.type = 'button';remove.className = 'btn btn-ghost btn-sm shrink-0';
    remove.textContent = '\u00d7';remove.title = 'Remove this question';
    remove.addEventListener('click', () => row.remove());
    row.append(ask, said, remove);
    return row;
  }
  function writeOwnAnswers(list) {
    const box = document.getElementById('own-answers');
    if (!box) return;
    const rows = (Array.isArray(list) ? list : []).filter((item) => item && (item.question || item.answer));
    box.replaceChildren(...(rows.length ? rows : [{question:'', answer:''}]).map((item) => ownAnswerRow(item.question || '', item.answer || '')));
  }
  function readOwnAnswers() {
    const box = document.getElementById('own-answers');
    if (!box) return [];
    return [...box.querySelectorAll('.own-answer')].map((row) => ({
      question: (row.querySelector('[data-own="question"]')?.value || '').trim(),
      answer: (row.querySelector('[data-own="answer"]')?.value || '').trim(),
    })).filter((item) => item.question && item.answer);
  }
  function readForm() {
    const out = {};
    for (const key of Object.keys(fieldIds)) {
      const el = fieldEls[key];
      out[key] = el ? el.value.trim() : '';
    }
    for (const key of Object.keys(boolFieldIds)) {
      const el = boolFieldEls[key];
      out[key] = el ? !!el.checked : false;
    }
    out.applicationMode = document.getElementById('profile-extension-mode').checked ? 'extension' : 'manual';
    out.resumePromptMode = selectedPromptMode();
    out.customResumePrompt = customPromptInput.value;
    out.customAnswers = readOwnAnswers();
    return out;
  }

  // Resume prompt: Standard (built around the profile's employers), JD-driven (the profile gives
  // employment periods; ChatGPT selects the employers), or the profile's own Custom prompt.
  const promptProfileRadio = document.getElementById('resume-prompt-profile');
  const promptJdRadio = document.getElementById('resume-prompt-jd-driven');
  const promptCustomRadio = document.getElementById('resume-prompt-custom');
  const customPromptField = document.getElementById('custom-resume-prompt-field');
  const customPromptInput = document.getElementById('custom-resume-prompt');
  const selectedPromptMode = () => (promptCustomRadio.checked ? 'custom' : promptJdRadio.checked ? 'jd-driven' : 'profile');
  // The JD-driven choice is shown only while it is turned on (shared/resume.js features.jdDriven).
  const jdDrivenOn = window.App.Resume.features.jdDriven;
  document.getElementById('resume-prompt-jd-driven-option').classList.toggle('hidden', !jdDrivenOn);
  document.getElementById('resume-prompt-jd-driven-help').classList.toggle('hidden', !jdDrivenOn);

  function writePromptMode(mode, text) {
    // A profile saved on the hidden JD-driven prompt shows (and saves) as Standard.
    if (mode === 'jd-driven' && !jdDrivenOn) mode = 'profile';
    promptCustomRadio.checked = mode === 'custom';
    promptJdRadio.checked = mode === 'jd-driven';
    promptProfileRadio.checked = mode !== 'custom' && mode !== 'jd-driven';
    customPromptInput.value = text || '';
    customPromptInput.style.borderColor = '';
    syncPromptMode();
  }

  function syncPromptMode() {
    customPromptField.classList.toggle('hidden', !promptCustomRadio.checked);
    applyWorkMode();
  }

  promptProfileRadio.addEventListener('change', syncPromptMode);
  promptJdRadio.addEventListener('change', syncPromptMode);
  promptCustomRadio.addEventListener('change', syncPromptMode);

  function writeForm(profile) {
    document.getElementById('profile-extension-mode').checked = profile.applicationMode === 'extension';
    document.getElementById('profile-manual-mode').checked = profile.applicationMode !== 'extension';
    writePromptMode(profile.resumePromptMode, profile.customResumePrompt);
    for (const key of Object.keys(fieldIds)) {
      const el = fieldEls[key];
      if (el) el.value = profile[key] || '';
    }
    for (const key of Object.keys(boolFieldIds)) {
      const el = boolFieldEls[key];
      // A value the profile never saved takes the switch's default.
      if (el) el.checked = typeof profile[key] === 'boolean' ? profile[key] : boolDefault(key);
    }
    writeOwnAnswers(profile.customAnswers);
  }

  function clearForm() {
    document.getElementById('profile-manual-mode').checked = true;
    document.getElementById('profile-extension-mode').checked = false;
    writePromptMode('profile', '');
    for (const key of Object.keys(fieldIds)) {
      const el = fieldEls[key];
      if (el) el.value = '';
    }
    for (const key of Object.keys(boolFieldIds)) {
      const el = boolFieldEls[key];
      // Visibility toggles default on; the work-mode toggles default off.
      if (el) {
        el.checked = boolDefault(key);
      }
    }
  }

  // ---------- Repeating list helpers (work history / edu / cert) ----------

  const workListEl = document.getElementById('work-history-list');
  const eduListEl = document.getElementById('education-list');
  const certListEl = document.getElementById('certifications-list');

  const applicationProfile = window.App.ApplicationProfile;
  const applicationInputs = { answerPrompt: document.getElementById('application-answer-prompt') };
  const applicationContainer = document.getElementById('application-details-fields');
  let applicationGroup = '';
  let applicationGrid;
  for (const [key, title, group, options] of applicationProfile.fields) {
    if (group !== applicationGroup) {
      const heading = document.createElement('h4');
      heading.className = 'my-[21px] text-base font-bold';
      heading.textContent = group;
      applicationGrid = document.createElement('div');
      applicationGrid.className = 'form-grid mb-[18px] grid grid-cols-2 gap-x-3.5 gap-y-3 max-[560px]:grid-cols-1';
      applicationContainer.append(heading, applicationGrid);
      applicationGroup = group;
    }
    const label = document.createElement('label');
    label.className = 'field block';
    const caption = document.createElement('span');
    caption.className = 'field-label mb-1.5 block';
    caption.textContent = title;
    const input = document.createElement(options ? 'select' : 'input');
    input.id = `application-${key}`;
    if (options) {
      input.className = 'select block w-full';
      for (const value of (key === 'hasCompanyConnections' ? options : ['', ...options])) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value || 'Unanswered';
        input.append(option);
      }
    } else { input.type = 'text'; input.className = 'field-input'; }
    applicationInputs[key] = input;
    label.append(caption, input);
    applicationGrid.append(label);
  }

  function populateApplicationDetails(value) {
    const details = applicationProfile.normalize(value);
    for (const [key, input] of Object.entries(applicationInputs)) input.value = details[key];
  }

  function readApplicationDetails() {
    return applicationProfile.normalize({
      ...Object.fromEntries(Object.entries(applicationInputs).map(([key, input]) => [key, input.value])),
    });
  }

  // Inputs inside a work / education / certification entry.
  const ENTRY_INPUT_CLASS = 'w-full rounded-lg border border-line bg-elev px-2.5 py-2 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-accent focus:ring-[3px] focus:ring-accent-ring';

  function makeInput(key, placeholder, value, opts) {
    const inp = document.createElement('input');
    inp.className = ENTRY_INPUT_CLASS;
    inp.type = 'text';
    inp.dataset.k = key;
    inp.placeholder = placeholder;
    inp.autocomplete = 'off';
    inp.value = value || '';
    if (opts && opts.spanFull) inp.classList.add('span-2', 'col-span-full');
    return inp;
  }

  function makeNumberInput(key, placeholder, value, opts) {
    const inp = document.createElement('input');
    inp.className = ENTRY_INPUT_CLASS;
    inp.type = 'number';
    inp.dataset.k = key;
    inp.placeholder = placeholder || '';
    inp.autocomplete = 'off';
    inp.min = '0';
    inp.step = '1';
    if (opts && typeof opts.max === 'number') inp.max = String(opts.max);
    if (value !== null && value !== undefined && value !== '') {
      inp.value = String(value);
    }
    if (opts && opts.spanFull) inp.classList.add('span-2', 'col-span-full');
    return inp;
  }

  function makeRemoveBtn(onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'remove-entry absolute right-1.5 top-1.5 inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[7px] text-base leading-none text-muted hover:bg-danger-bg hover:text-danger-hover';
    btn.title = 'Remove entry';
    btn.setAttribute('aria-label', 'Remove entry');
    btn.textContent = '×';
    btn.addEventListener('click', onClick);
    return btn;
  }

  function buildEntryRow(inputs, onRemove) {
    const row = document.createElement('div');
    row.className = 'entry-row relative rounded-[10px] border border-line bg-bg py-2.5 pl-2.5 pr-[38px]';
    const fields = document.createElement('div');
    fields.className = 'entry-fields grid grid-cols-2 gap-2';
    for (const inp of inputs) fields.append(inp);
    row.append(makeRemoveBtn(() => onRemove(row)), fields);
    return row;
  }

  // Work metadata is supplied by the profile; rendered titles come from JSON.
  function buildWorkRow(entry) {
    const fields = [
      makeInput('company', 'Company name', entry.company),
      makeInput('role', 'Role (optional, e.g. Senior Backend Engineer)', entry.role),
      makeInput('workType', 'Work type (Full-time, Contract, Part-time)', entry.workType),
      makeInput('workArrangement', 'Work arrangement (Remote, Hybrid, Onsite)', entry.workArrangement),
      makeInput('period', 'Period (e.g. 2020 – Present)', entry.period),
      makeInput('location', 'Location', entry.location),
      makeNumberInput(
        'bulletsCount',
        'Number of bullets (leave empty for all)',
        entry.bulletsCount
      ),
    ];
    return buildEntryRow(fields, (row) => row.remove());
  }

  // ---------- JD-driven employment periods ----------
  // The JD-driven prompt takes exactly three employment periods, each with only its work type and
  // work model: ChatGPT selects the employer and researches its location. They are saved apart from
  // the Standard work history (profile.jdWorkHistory), so switching prompts never hides, changes or
  // loses either list. The first time, they are filled in from the first three Standard entries.
  const JD_DRIVEN_PERIODS = 3;
  const JD_STAGES = ['most recent', 'middle', 'earliest'];
  const jdListEl = document.getElementById('jd-periods-list');
  const jdPeriod = (w) => ({
    period: String((w && w.period) || '').trim(),
    workType: String((w && w.workType) || '').trim(),
    workArrangement: String((w && w.workArrangement) || '').trim(),
  });
  function buildJdRow(entry, i) {
    const row = document.createElement('div');
    row.className = 'jd-period-row rounded-[10px] border border-line bg-bg p-2.5';
    const label = document.createElement('div');
    label.className = 'mb-2 text-xs font-semibold text-muted';
    label.textContent = `Employment period ${i + 1} · ${JD_STAGES[i]}`;
    const fields = document.createElement('div');
    fields.className = 'grid grid-cols-2 gap-2';
    fields.append(
      makeInput('period', 'Period (e.g. Aug 2022 – Oct 2026)', entry.period, { spanFull: true }),
      makeInput('workType', 'Work type (e.g. Full-time)', entry.workType),
      makeInput('workArrangement', 'Work model (e.g. Remote)', entry.workArrangement),
    );
    row.append(label, fields);
    return row;
  }
  function populateJdPeriods(saved, standard) {
    const source = Array.isArray(saved) && saved.some((w) => jdPeriod(w).period)
      ? saved
      : (standard || []).slice(0, JD_DRIVEN_PERIODS);
    jdListEl.replaceChildren(...Array.from({ length: JD_DRIVEN_PERIODS }, (_, i) => buildJdRow(jdPeriod(source[i]), i)));
  }
  function readJdPeriods() {
    return [...jdListEl.querySelectorAll('.jd-period-row')].map((row) =>
      jdPeriod(Object.fromEntries([...row.querySelectorAll('[data-k]')].map((el) => [el.dataset.k, el.value]))));
  }

  // Shows the work list of the selected prompt. The other list stays as it is, just not shown.
  function applyWorkMode() {
    if (!jdListEl) return;
    const jd = promptJdRadio.checked;
    for (const [id, hide] of [
      ['jd-periods', !jd], ['work-history-jd-note', !jd],
      ['standard-work-history', jd], ['employer-names-help', jd],
    ]) {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', hide);
    }
    const toggle = document.querySelector('.employer-names-toggle');
    if (toggle) toggle.classList.toggle('hidden', jd);
    showWorkError('');
  }
  function showWorkError(message) {
    const el = document.getElementById('work-history-error');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
  }

  function buildEduRow(entry) {
    const inputs = [
      makeInput('institution', 'Institution', entry.institution, { spanFull: true }),
      makeInput('degree', 'Degree', entry.degree),
      makeInput('period', 'Period', entry.period),
    ];
    return buildEntryRow(inputs, (row) => row.remove());
  }

  function buildCertRow(entry) {
    const inputs = [
      makeInput('certification', 'Certification', entry.certification, { spanFull: true }),
      makeInput('institution', 'Institution', entry.institution),
      makeInput('date', 'Date', entry.date),
    ];
    return buildEntryRow(inputs, (row) => row.remove());
  }

  function readEntries(listEl) {
    const out = [];
    listEl.querySelectorAll('.entry-row').forEach((row) => {
      const entry = {};
      row.querySelectorAll('[data-k]').forEach((el) => {
        const k = el.dataset.k;
        const raw = (el.value || '').trim();
        if (el.type === 'number') {
          entry[k] = raw === '' ? null : normalizeCount(raw);
        } else {
          entry[k] = raw;
        }
      });
      // Keep entries that have at least one meaningful field.
      const hasContent = Object.entries(entry).some(([, v]) => {
        if (v === null || v === undefined) return false;
        if (typeof v === 'number') return v > 0;
        return !!v;
      });
      if (hasContent) out.push(entry);
    });
    return out;
  }

  function populateWorkList(entries) {
    workListEl.innerHTML = '';
    const items = entries && entries.length ? entries : [{}];
    for (const it of items) workListEl.append(buildWorkRow(it));
  }

  function populateEduList(entries) {
    eduListEl.innerHTML = '';
    const items = entries && entries.length ? entries : [{}];
    for (const it of items) eduListEl.append(buildEduRow(it));
  }

  function populateCertList(entries) {
    certListEl.innerHTML = '';
    const items = entries && entries.length ? entries : [{}];
    for (const it of items) certListEl.append(buildCertRow(it));
  }

  function openEditor(mode, profile) {
    editor.mode = mode;
    editor.targetId = profile ? profile.id : null;
    editor.color = profile ? profile.color : randomColor();

    modalTitle.textContent = mode === 'edit' ? 'Edit profile' : 'New profile';
    if (profile) writeForm(profile);
    else clearForm();

    populateApplicationDetails(profile ? profile.applicationDetails : null);
    populateWorkList(profile ? profile.workHistory : []);
    populateJdPeriods(profile ? profile.jdWorkHistory : [], profile ? profile.workHistory : []);
    applyWorkMode();
    populateEduList(profile ? profile.education : []);
    populateCertList(profile ? profile.certifications : []);

    fieldEls.firstName.style.borderColor = '';
    updatePreview();
    showModal(modal);
    setTimeout(() => fieldEls.firstName.focus(), 0);
  }

  function updatePreview() {
    previewAvatar.style.backgroundColor = editor.color;
    const fn = fieldEls.firstName.value.trim();
    const ln = fieldEls.lastName.value.trim();
    previewAvatar.textContent = initialFor({ firstName: fn, lastName: ln });
  }

  async function saveFromEditor() {
    const data = readForm();
    data.applicationDetails = readApplicationDetails();
    // Both lists are saved whichever prompt is selected, so switching never loses either.
    data.workHistory = readEntries(workListEl);
    data.jdWorkHistory = readJdPeriods();
    data.education = readEntries(eduListEl);
    data.certifications = readEntries(certListEl);

    if (!data.firstName) {
      fieldEls.firstName.focus();
      fieldEls.firstName.style.borderColor = 'var(--danger)';
      return;
    }

    // The JD-driven prompt is built from exactly three employment periods.
    if (data.resumePromptMode === 'jd-driven' && data.jdWorkHistory.some((w) => !w.period)) {
      showWorkError(`Enter all ${JD_DRIVEN_PERIODS} employment periods for the JD-driven prompt, most recent first.`);
      const empty = [...jdListEl.querySelectorAll('[data-k="period"]')].find((input) => !input.value.trim());
      if (empty) {empty.scrollIntoView({ block: 'center', behavior: 'smooth' });empty.focus();}
      return;
    }
    showWorkError('');
    fieldEls.firstName.style.borderColor = '';

    // A custom prompt mode needs a prompt to use.
    if (data.resumePromptMode === 'custom' && !data.customResumePrompt.trim()) {
      customPromptInput.focus();
      customPromptInput.style.borderColor = 'var(--danger)';
      return;
    }
    customPromptInput.style.borderColor = '';

    if (editor.mode === 'create') {
      profiles.push({
        id: uid(),
        color: editor.color,
        createdAt: Date.now(),
        ...data,
      });
    } else if (editor.mode === 'edit' && editor.targetId) {
      const idx = profiles.findIndex((p) => p.id === editor.targetId);
      if (idx >= 0) {
        profiles[idx] = {
          ...profiles[idx],
          ...data,
          color: editor.color,
        };
      }
    }

    await persist();
    hideModal(modal);
    render();
    if (document.body.dataset.view === 'workspace') handleRoute();
  }

  // ---------- Delete confirmation ----------

  function openConfirmDelete(profile) {
    pendingDeleteId = profile.id;
    confirmText.textContent = `"${displayName(profile)}" will be permanently removed. This action cannot be undone.`;
    showModal(confirmModal);
  }

  async function performDelete() {
    if (!pendingDeleteId) return;
    const idToDelete = pendingDeleteId;
    profiles = profiles.filter((p) => p.id !== idToDelete);
    pendingDeleteId = null;
    await persist();
    try {
      await window.api.deleteResume(idToDelete);
    } catch (err) {
      console.error('Failed to delete resume file', err);
    }
    try {
      await window.api.deletePrompt(idToDelete);
    } catch (err) {
      console.error('Failed to delete prompt file', err);
    }
    try {
      await window.api.deleteJd(idToDelete);
    } catch (err) {
      console.error('Failed to delete JD file', err);
    }
    try {
      await window.api.deleteProcesses(idToDelete);
    } catch (err) {
      console.error('Failed to delete processes file', err);
    }
    hideModal(confirmModal);
    render();
  }

  // ---------- Modal helpers ----------

  function showModal(el) {
    el.classList.remove('hidden');
  }

  function hideModal(el) {
    el.classList.add('hidden');
  }

  // ---------- Event wiring ----------

  newProfileBtn.addEventListener('click', () => openEditor('create'));
  emptyCreateBtn.addEventListener('click', () => openEditor('create'));

  const discoveryBtn = document.getElementById('discovery-btn');
  if (discoveryBtn) discoveryBtn.addEventListener('click', () => { window.location.hash = '#/discovery'; });

  // Profiles for the Discovery screen. Job links are added through the same
  // in-memory list the rest of the app saves, so no later save drops them.
  window.App.Profiles = {
    list: () => profiles.slice(),
    async addJobLink(profileId, url) {
      const target = profiles.find(p => p.id === profileId);
      if (!target) throw new Error('Profile no longer exists.');
      const [link] = window.App.ProfileWorkflow.parseJobLinks(url);
      const current = target.extensionJobLinks || [];
      if (current.includes(link)) return link;
      const links = [...current, link];
      const updated = profiles.map(p => p === target ? {...p, extensionJobLinks: links} : p);
      const ok = await window.api.saveProfiles(updated);
      if (ok === false) throw new Error('Could not save the job link on this profile.');
      target.extensionJobLinks = links;
      return link;
    },
  };

  const backBtn = document.getElementById('back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      // "← Profiles" always returns to the profile list. Template changes
      // are available via "Change template" inside the workspace.
      window.location.hash = '#/';
    });
  }

  const pickerBackBtn = document.getElementById('picker-back-btn');
  if (pickerBackBtn) {
    // Opened from a profile's bar: back to that profile. Choosing a first template: to Profiles.
    pickerBackBtn.addEventListener('click', () => {
      window.location.hash = pickerProfile && (pickerFromBar || pickerProfile.templateChosen)
        ? `#/profile/${encodeURIComponent(pickerProfile.id)}`
        : '#/';
    });
  }
  bindWorkspaceBar();
  const pickerNextBtn = document.getElementById('picker-next');
  if (pickerNextBtn) {
    pickerNextBtn.addEventListener('click', confirmPickerSelection);
  }

  window.addEventListener('hashchange', handleRoute);

  rerollBtn.addEventListener('click', () => {
    editor.color = randomColor();
    updatePreview();
  });

  fieldEls.firstName.addEventListener('input', updatePreview);
  fieldEls.lastName.addEventListener('input', updatePreview);

  // Submit on Enter from any text-like field (skip date inputs, which use Enter natively).
  for (const [key, el] of Object.entries(fieldEls)) {
    if (!el) continue;
    if (key === 'dob' || key === 'dlIssuedDate' || key === 'dlExpireDate') {
      continue;
    }
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveFromEditor();
      }
    });
  }

  saveBtn.addEventListener('click', saveFromEditor);

  // Repeating-list controls

  // Save folder picker (uses native folder dialog via IPC).
  const saveFolderPickBtn = document.getElementById('save-folder-pick');
  if (saveFolderPickBtn) {
    saveFolderPickBtn.addEventListener('click', async () => {
      const current = (fieldEls.saveFolder && fieldEls.saveFolder.value) || '';
      try {
        const result = await window.api.pickFolder(current || undefined);
        if (result && !result.canceled && result.path) {
          fieldEls.saveFolder.value = result.path;
        }
      } catch (err) {
        console.error('pickFolder failed', err);
      }
    });
  }
  const saveFolderClearBtn = document.getElementById('save-folder-clear');
  if (saveFolderClearBtn) {
    saveFolderClearBtn.addEventListener('click', () => {
      if (fieldEls.saveFolder) fieldEls.saveFolder.value = '';
    });
  }

  document.getElementById('add-work').addEventListener('click', () => {
    workListEl.append(buildWorkRow({}));
    workListEl.lastElementChild?.querySelector('input')?.focus();
  });
  document.getElementById('add-education').addEventListener('click', () => {
    eduListEl.append(buildEduRow({}));
    eduListEl.lastElementChild?.querySelector('input')?.focus();
  });
  document.getElementById('add-certification').addEventListener('click', () => {
    certListEl.append(buildCertRow({}));
    certListEl.lastElementChild?.querySelector('input')?.focus();
  });

  modal.querySelectorAll('[data-close]').forEach((el) =>
    el.addEventListener('click', () => hideModal(modal))
  );
  confirmModal.querySelectorAll('[data-confirm-close]').forEach((el) =>
    el.addEventListener('click', () => {
      pendingDeleteId = null;
      hideModal(confirmModal);
    })
  );

  confirmDeleteBtn.addEventListener('click', performDelete);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!modal.classList.contains('hidden')) hideModal(modal);
      if (!confirmModal.classList.contains('hidden')) {
        pendingDeleteId = null;
        hideModal(confirmModal);
      }
    }
  });

  // ---------- Backup / Restore ----------

  const backupBtn = document.getElementById('backup-btn');
  const restoreBtn = document.getElementById('restore-btn');
  const restoreModal = document.getElementById('restore-modal');
  const restoreSummary = document.getElementById('restore-summary');
  const restoreConfirmBtn = document.getElementById('restore-confirm');

  /** Pending restore payload (set when the user picks a file). */
  let pendingRestorePayload = null;

  /**
   * Read every `style:<id>` entry from localStorage so it travels with
   * the backup. Theme preference is intentionally excluded - it's a
   * personal UI choice rather than profile data.
   */
  function gatherStylesFromLocalStorage() {
    const styles = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith('style:')) continue;
        const id = key.slice('style:'.length);
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          styles[id] = JSON.parse(raw);
        } catch (_) {
          // Keep the raw string if it's not JSON (shouldn't happen).
          styles[id] = raw;
        }
      }
    } catch (_) { /* localStorage may be unavailable */ }
    return styles;
  }

  function applyStylesToLocalStorage(styles) {
    if (!styles || typeof styles !== 'object') return 0;
    let count = 0;
    try {
      // Drop existing style:* entries first so removed profiles disappear.
      const drop = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('style:')) drop.push(key);
      }
      for (const k of drop) localStorage.removeItem(k);

      for (const [id, value] of Object.entries(styles)) {
        const safe = String(id).replace(/[^a-zA-Z0-9_:-]/g, '_');
        if (!safe) continue;
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        localStorage.setItem(`style:${safe}`, text);
        count++;
      }
    } catch (_) { /* ignore */ }
    return count;
  }

  function showBackupToast(text, opts) {
    const ws = window.App && window.App.Workspace;
    if (ws && typeof ws.showToast === 'function') {
      ws.showToast(text, opts);
    } else {
      console.log('[backup]', text);
    }
  }

  async function runBackup() {
    if (!backupBtn) return;
    const original = backupBtn.textContent;
    backupBtn.disabled = true;
    backupBtn.textContent = 'Backing up…';
    try {
      const payload = await window.api.gatherBackup();
      if (!payload || typeof payload !== 'object') {
        showBackupToast('Backup failed: empty payload from main process.', { kind: 'error' });
        return;
      }
      payload.styles = gatherStylesFromLocalStorage();

      const result = await window.api.saveBackup(payload);
      if (!result || result.canceled) return;
      if (result.error) {
        showBackupToast(`Backup failed: ${result.error}`, { kind: 'error' });
        return;
      }
      const counts =
        `${(payload.profiles || []).length} profile(s), ` +
        `${Object.keys(payload.resumes || {}).length} resume(s), ` +
        `${Object.keys(payload.prompts || {}).length} prompt(s), ` +
        `${Object.keys(payload.jds || {}).length} JD(s)`;
      showBackupToast(`Backup saved · ${counts}`, {
        actionLabel: 'Reveal',
        onAction: () => window.api.revealInFolder(result.path),
      });
    } catch (err) {
      console.error('runBackup failed:', err);
      showBackupToast(`Backup failed: ${err.message || err}`, { kind: 'error' });
    } finally {
      backupBtn.disabled = false;
      backupBtn.textContent = original;
    }
  }

  async function startRestore() {
    try {
      const result = await window.api.pickBackup();
      if (!result || result.canceled) return;
      if (result.error) {
        showBackupToast(`Restore failed: ${result.error}`, { kind: 'error' });
        return;
      }
      pendingRestorePayload = result.payload;
      const created = pendingRestorePayload.createdAt
        ? new Date(pendingRestorePayload.createdAt).toLocaleString()
        : 'unknown date';
      const counts =
        `${(pendingRestorePayload.profiles || []).length} profile(s), ` +
        `${Object.keys(pendingRestorePayload.resumes || {}).length} resume(s), ` +
        `${Object.keys(pendingRestorePayload.prompts || {}).length} prompt(s), ` +
        `${Object.keys(pendingRestorePayload.jds || {}).length} JD(s)`;
      if (restoreSummary) {
        restoreSummary.textContent =
          `Backup created ${created} · ${counts}`;
      }
      showModal(restoreModal);
    } catch (err) {
      console.error('startRestore failed:', err);
      showBackupToast(`Restore failed: ${err.message || err}`, { kind: 'error' });
    }
  }

  function closeRestoreModal() {
    pendingRestorePayload = null;
    hideModal(restoreModal);
  }

  async function confirmRestore() {
    if (!pendingRestorePayload) {
      closeRestoreModal();
      return;
    }
    const payload = pendingRestorePayload;
    pendingRestorePayload = null;
    hideModal(restoreModal);

    // Force-close the workspace so it stops referencing about-to-be-replaced
    // resume/prompt/style state. Then bounce back to the list view.
    if (window.App && window.App.Workspace) {
      try { window.App.Workspace.close(); } catch (_) { /* ignore */ }
    }
    if (window.location.hash !== '#/' && window.location.hash !== '') {
      window.location.hash = '#/';
    }

    try {
      const result = await window.api.applyBackup(payload);
      if (!result || result.error) {
        showBackupToast(
          `Restore failed: ${(result && result.error) || 'unknown error'}`,
          { kind: 'error' }
        );
        return;
      }
      const styleCount = applyStylesToLocalStorage(payload.styles || {});
      const c = result.counts || {};
      const summary =
        `Restored ${c.profiles || 0} profile(s), ` +
        `${c.resumes || 0} resume(s), ` +
        `${c.prompts || 0} prompt(s), ` +
        `${c.jds || 0} JD(s)` +
        (styleCount ? `, ${styleCount} style(s)` : '');
      await loadProfiles();
      handleRoute();
      showBackupToast(summary);
    } catch (err) {
      console.error('confirmRestore failed:', err);
      showBackupToast(`Restore failed: ${err.message || err}`, { kind: 'error' });
    }
  }

  // Issue log: saves the issue report (by site: automated, stopped and why, JD not read) and
  // the raw log beside it, for diagnosing and fixing automation problems.
  const issuesBtn = document.getElementById('issues-btn');
  const sitesModal = document.getElementById('sites-modal');
  const sitesBody = document.getElementById('sites-body');
  const sitesStatus = document.getElementById('sites-status');
  const percent = value => (value == null ? '-' : `${value}%`);
  function renderSites(rows) {
    sitesBody.textContent = '';
    if (!rows.length) {sitesBody.append(Object.assign(document.createElement('p'), {className: 'muted p-4 text-sm', textContent: 'No jobs ended in the last 30 days.'}));return;}
    const table = document.createElement('table');
    table.className = 'w-full border-collapse text-[13px]';
    const head = ['Site', 'Jobs', 'Automated', 'By you', 'Failed', 'Rate', 'This week', 'Before', 'Stops most at'];
    const thead = table.createTHead().insertRow();
    for (const name of head) {const th = document.createElement('th');th.className = 'sticky top-0 bg-elev px-2.5 py-2 text-left font-semibold text-muted';th.textContent = name;thead.append(th);}
    const tbody = table.createTBody();
    for (const row of rows) {
      const tr = tbody.insertRow();
      tr.className = 'border-t border-line';
      const trend = row.week != null && row.before != null ? (row.week > row.before ? ' ▲' : row.week < row.before ? ' ▼' : '') : '';
      const cells = [row.site, row.jobs, row.automated, row.byYou, row.failed, percent(row.rate), percent(row.week) + trend, percent(row.before), row.topReason ? `${row.topReason.name} (${row.topReason.count})` : '-'];
      cells.forEach((value, index) => {
        const td = tr.insertCell();
        td.className = 'px-2.5 py-1.5 ' + (index > 0 && index < 8 ? 'tabular-nums' : '');
        td.textContent = String(value);
        if (index === 0 && row.changed) {
          const flag = document.createElement('span');
          flag.className = 'ml-2 rounded-full bg-lz-danger-bg px-2 py-0.5 text-[11px] font-semibold text-lz-danger';
          flag.textContent = 'Site changed?';
          flag.title = `Ran on its own ${row.before}% of the time before, ${row.week}% this week. The site most likely changed: see the issue report.`;
          td.append(flag);
        }
      });
    }
    sitesBody.append(table);
  }
  async function openSites() {
    if (!sitesModal) return;
    sitesModal.classList.remove('hidden');
    sitesStatus.textContent = 'Loading…';
    try {
      const rows = await window.api.siteResults();
      renderSites(rows);
      const changed = rows.filter(row => row.changed).length;
      sitesStatus.textContent = `${rows.length} site${rows.length === 1 ? '' : 's'}${changed ? ` · ${changed} may have changed` : ''}`;
    } catch (error) {sitesStatus.textContent = `Could not load: ${error.message}`;}
  }
  if (issuesBtn) issuesBtn.addEventListener('click', openSites);
  if (sitesModal) sitesModal.querySelectorAll('[data-sites-close]').forEach(el => el.addEventListener('click', () => sitesModal.classList.add('hidden')));
  document.addEventListener('keydown', event => {if (event.key === 'Escape' && sitesModal && !sitesModal.classList.contains('hidden')) sitesModal.classList.add('hidden');});
  // Restart Chrome for jobs (see chrome-launch.js), and whether Chrome runs that way now.
  const chromeRestart = document.getElementById('chrome-restart-jobs');
  const chromeState = document.getElementById('chrome-jobs-state');
  async function showChromeState() {
    if (!chromeState || !window.api.chromeStatus) return;
    try {
      const status = await window.api.chromeStatus();
      chromeState.textContent = !status.found ? 'Chrome was not found.' : !status.running ? 'Chrome is not running.' : status.flagged ? 'Chrome runs for jobs: full speed in the background.' : 'Chrome slows unseen windows now.';
    } catch (_) { /* shown next time */ }
  }
  if (chromeRestart) {
    showChromeState();
    chromeRestart.addEventListener('click', async () => {
      chromeRestart.disabled = true;
      if (chromeState) chromeState.textContent = 'Restarting Chrome...';
      try {
        const result = await window.api.restartChromeForJobs();
        if (result && result.canceled) {await showChromeState();return;}
        if (chromeState) chromeState.textContent = result.message;
        if (result.ok) setTimeout(showChromeState, 6000);
      } catch (error) {
        if (chromeState) chromeState.textContent = `Could not restart Chrome: ${error.message}`;
      } finally {chromeRestart.disabled = false;}
    });
  }
  // Debug logging on or off, what the logs take on disk, and Clear logs.
  const debugLogging = document.getElementById('debug-logging');
  const logsSize = document.getElementById('logs-size');
  const logsClear = document.getElementById('logs-clear');
  const megabytes = bytes => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;
  function showLogUsage(used) {
    if (!used) return;
    if (debugLogging) debugLogging.checked = used.debug !== false;
    if (logsSize) logsSize.textContent = `Logs: ${megabytes(used.bytes)} (${used.snapshots} page snapshot${used.snapshots === 1 ? '' : 's'})`;
  }
  async function refreshLogUsage() {try {showLogUsage(await window.api.logUsage());} catch (_) { /* shown next time */ }}
  if (issuesBtn) issuesBtn.addEventListener('click', refreshLogUsage);
  if (debugLogging) debugLogging.addEventListener('change', async () => {
    try {
      showLogUsage(await window.api.setDebugLogging(debugLogging.checked));
      sitesStatus.textContent = debugLogging.checked ? 'Debug logging on: page snapshots and your steps after a stop are kept.' : 'Debug logging off: only why each job stopped is kept.';
    } catch (error) {sitesStatus.textContent = `Could not change debug logging: ${error.message}`;}
  });
  if (logsClear) logsClear.addEventListener('click', async () => {
    logsClear.disabled = true;
    try {
      const result = await window.api.clearLogs();
      showLogUsage(result);
      if (result && !result.canceled) sitesStatus.textContent = `Logs cleared: ${megabytes(result.freed || 0)} freed.`;
    } catch (error) {
      sitesStatus.textContent = `Clear logs failed: ${error.message}`;
    } finally {logsClear.disabled = false;}
  });
  const sitesExport = document.getElementById('sites-export');
  if (sitesExport) sitesExport.addEventListener('click', async () => {
    sitesExport.disabled = true;
    try {
      const saved = await window.api.exportIssues();
      if (saved && !saved.canceled) sitesStatus.textContent = `Issue report saved to ${saved.path}`;
    } catch (error) {
      sitesStatus.textContent = `Issue report failed: ${error.message}`;
    } finally {sitesExport.disabled = false;}
  });
  if (backupBtn) backupBtn.addEventListener('click', runBackup);
  if (restoreBtn) restoreBtn.addEventListener('click', startRestore);
  if (restoreConfirmBtn) restoreConfirmBtn.addEventListener('click', confirmRestore);
  if (restoreModal) {
    restoreModal.querySelectorAll('[data-restore-close]').forEach((el) => {
      el.addEventListener('click', closeRestoreModal);
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && restoreModal && !restoreModal.classList.contains('hidden')) {
      closeRestoreModal();
    }
  });

  initTheme();
  loadProfiles().then(() => handleRoute());
  if (window.api.onProfilesChanged) window.api.onProfilesChanged(syncProfiles);
})();
