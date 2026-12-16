/* Profile job links and live local-extension connection dashboard. */
(function () {
  const $ = id => document.getElementById(id);
  // Questions use the app's themed dialog (confirm-dialog.js), or the plain box without it.
  const ask = options => window.App && window.App.Confirm ? window.App.Confirm.ask(options)
    : Promise.resolve(typeof confirm === 'function' ? confirm([options.title, options.subject, options.message].filter(Boolean).join('\n\n')) : true);
  const workflow = window.App.ProfileWorkflow;
  let currentProfile = null;
  let saveLinks = null;
  let editProfile = null;
  let saveSetting = null;
  let initialized = false;
  let token = 0;
  let pollTimer = null;
  let liveState = null;
  // What the board last drew from (see refreshConnections), so an unchanged refresh draws nothing.
  let lastConnectionsPrint = '', lastLinksPrint = null, lastBoardAt = 0;
  let pollBusy = false;

  let lastLinked = null;
  // Two windows of the app can be open, one profile each, so both people's applications run at
  // once. Automatic mode belongs to the window that opened the profile first: the other window
  // shows the same board and every step by hand, but does not send jobs by itself, so the same
  // job is never sent twice. Asked again on every refresh, so a profile a window gives up (it
  // closed, or moved to another profile) is picked up by the one still showing it.
  let driving = true;
  async function claimProfile() {
    if (!currentProfile || !window.api || !window.api.extensionClaim) {driving = true;return;}
    try {driving = (await window.api.extensionClaim(currentProfile.id))?.driving !== false;}
    catch (_) {driving = true;}
  }
  // The job whose card was clicked last (its window was brought forward); highlighted.
  let selectedJobId = null;
  // The card whose menu is open (kept open across refreshes), and the job under review.
  let openMenuJobId = null;
  let reviewJobId = null;
  // The review's resume JSON: as ChatGPT wrote it, and as you edited it (null when unchanged).
  let reviewOriginal = '', reviewEdited = null, reviewEditing = false;
  // The job whose details panel is open (null when none).
  let detailsJobId = null;
  // The six stages of an application, and how far a job has got.
  const STAGES = ['Sent', 'Job description', 'Resume', 'Questions', 'Answers', 'Filled'];
  // Tailwind classes. Scripts toggle the is-* markers; the [&.is-*] variants style them.
  // Steps done are solid blue, the step in hand a lighter blue: progress is In Progress's colour.
  const STAGE_CLASS = 'job-stage h-1 rounded-full bg-jr-neutral-hover [&.is-done]:bg-jr-brand [&.is-current]:bg-[color-mix(in_srgb,var(--jr-brand)_45%,transparent)]';
  const HISTORY_TEXT = {attention:'text-lz-warning', error:'text-lz-danger'};
  // A card is for scanning the board: the site's icon, the role in bold, the company, one
  // status lozenge, a slim progress bar, when it last changed, and the next steps at its foot.
  // Everything else opens in the job's details panel. Raised on Atlassian's soft shadow, which
  // deepens when you point at it; an inset ring marks the selected or open card. Nothing moves,
  // grows or wraps: the title keeps a two-line box, the status row and the row of steps keep
  // their height, and that row never wraps, so a card is exactly the same size while you point
  // at it, click it, and while it works. The lane marker (job-attention, ...) is kept for
  // scripts and tests.
  const CARD_BASE = 'job-card group/card relative flex flex-col gap-3 rounded-l-none rounded-r-xl border-l-[3px] border-solid bg-jr-card p-3 pl-3.5 text-[13px] text-jr-text shadow-jr transition-[box-shadow,background-color,transform] duration-150 [&.is-clickable]:cursor-pointer [&.is-clickable:hover]:shadow-[0_6px_16px_-4px_rgba(9,30,66,0.25),0_0_1px_rgba(9,30,66,0.31)] [&.is-selected]:shadow-[inset_0_0_0_2px_var(--jr-selected-line)] [&.is-active]:bg-jr-selected [&.is-active]:shadow-[inset_0_0_0_2px_var(--jr-selected-line)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jr-selected-line';
  const CARD_CLASS = {
    attention: `${CARD_BASE} job-attention`,
    busy: `${CARD_BASE} job-busy`,
    idle: `${CARD_BASE} job-idle`,
    unsent: `${CARD_BASE} job-unsent`,
    done: `${CARD_BASE} job-done`,
  };
  // The board's columns, left to right. Each has its own GitHub Primer colour (see the --st-*
  // settings in tailwind.src.css): neutral, blue, orange, purple, green, red.
  const COLUMNS = [
    ['todo', 'To do'],
    ['progress', 'In Progress'],
    ['waiting', 'Waiting on You'],
    ['done', 'Done'],
    ['failed', 'Failed'],
  ];
  // Status lozenges, as on a Jira card: small, uppercase, bold, on a soft fill (Atlassian's
  // lozenge colours). In Progress tells working by itself from ready for your next step.
  const LOZENGE = 'job-pill inline-flex w-fit items-center rounded-[3px] px-1 text-[11px] font-bold uppercase leading-4 tracking-[0.02em]';
  const PILL = {
    todo: ['To do', `${LOZENGE} is-todo bg-lz-neutral-bg text-lz-neutral`],
    busy: ['Working', `${LOZENGE} is-busy bg-lz-info-bg text-lz-info`],
    idle: ['Ready', `${LOZENGE} is-ready bg-lz-neutral-bg text-lz-neutral`],
    attention: ['Needs you', `${LOZENGE} is-attention bg-lz-warning-bg text-lz-warning`],
    review: ['Review', `${LOZENGE} is-review bg-lz-discovery-bg text-lz-discovery`],
    done: ['Done', `${LOZENGE} is-done bg-lz-success-bg text-lz-success`],
    failed: ['Failed', `${LOZENGE} is-failed bg-lz-danger-bg text-lz-danger`],
  };
  const pill = kind => el('span', PILL[kind][1], PILL[kind][0]);

  const MENU_ITEM_BASE = 'job-menu-item block w-full cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-[13px] hover:bg-accent-ring focus-visible:bg-accent-ring focus-visible:outline-none disabled:cursor-default disabled:bg-transparent disabled:text-muted';
  const MENU_ITEM_CLASS = {normal:`${MENU_ITEM_BASE} text-ink`, danger:`${MENU_ITEM_BASE} is-danger text-danger`};
  const STAGES_DONE = {'assigned':1, 'tabs-opened':1, 'tabs-ready':1, 'jd-received':2, 'resume-exported':3, 'questions-scanned':4, 'answers-reviewed':5, 'filled':6, 'completed':6};
  // The card's progress: six slim segments and a count.
  function progressBar(job) {
    const done = isOpen(job) ? STAGES_DONE[job.status] || 0 : STAGES.length;
    const now = Math.min(done, STAGES.length - 1);
    const wrap = el('div', 'job-stages flex min-w-0 flex-1 items-center gap-2');
    const track = el('div', 'job-stage-track grid min-w-0 flex-1 grid-cols-6 gap-[3px]');track.setAttribute('role', 'img');
    STAGES.forEach((name, index) => {
      const step = el('span', `${STAGE_CLASS}${index < done ? ' is-done' : ''}${index === now && done < STAGES.length ? ' is-current' : ''}`);
      step.title = name;track.append(step);
    });
    track.setAttribute('aria-label', done >= STAGES.length ? 'All 6 stages done' : `Stage ${now + 1} of 6: ${STAGES[now]}`);
    wrap.append(track, el('span', 'job-stage-count shrink-0 text-[11px] font-medium tabular-nums text-jr-subtlest', `${done}/${STAGES.length}`));
    return wrap;
  }
  // The details panel's progress: the six stages as a list, ticked off.
  function stepList(job) {
    const done = isOpen(job) || failed(job) ? STAGES_DONE[job.status] || 0 : STAGES.length;
    const now = Math.min(done, STAGES.length - 1);
    const list = el('ol', 'job-steps m-0 flex list-none flex-col p-0');
    STAGES.forEach((name, index) => {
      const state = index < done ? 'is-done' : index === now && isOpen(job) ? 'is-current' : 'is-todo';
      const item = el('li', `job-step ${state} relative flex items-center gap-3 py-1.5 text-[13px]`);
      const mark = el('span', state === 'is-done' ? 'grid h-5 w-5 flex-none place-items-center rounded-full bg-jr-brand text-[11px] font-bold text-jr-on-brand'
        : state === 'is-current' ? 'h-5 w-5 flex-none rounded-full border-2 border-jr-brand bg-jr-selected' : 'h-5 w-5 flex-none rounded-full border-2 border-jr-border', state === 'is-done' ? '✓' : '');
      item.append(mark, el('span', state === 'is-todo' ? 'text-muted' : state === 'is-current' ? 'font-semibold text-ink' : 'text-ink', name));
      if (state === 'is-current') item.append(el('span', 'ml-auto text-[11px] font-semibold uppercase tracking-[0.04em] text-jr-brand', 'Now'));
      list.append(item);
    });
    return list;
  }
  const clock = time => new Date(time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  // What happened, newest first, as a timeline.
  function historyList(job) {
    const list = el('ol', 'job-history m-0 flex list-none flex-col p-0');
    for (const event of (job.events || []).slice().reverse()) {
      const item = el('li', `is-${event.level || 'info'} grid grid-cols-[10px_minmax(0,1fr)_auto] items-start gap-2.5 py-1.5 text-[13px]`);
      const dot = el('i', `mt-[7px] block h-2 w-2 rounded-full ${event.level === 'error' ? 'bg-lz-danger' : event.level === 'attention' ? 'bg-lz-warning' : 'bg-jr-neutral-hover'}`);
      const time = el('time', 'whitespace-nowrap pt-px text-xs tabular-nums text-muted', clock(event.at));time.dateTime = new Date(event.at).toISOString();time.title = new Date(event.at).toLocaleString();
      item.append(dot, el('span', `min-w-0 leading-snug [overflow-wrap:anywhere] ${HISTORY_TEXT[event.level] || 'text-ink'}`, event.text), time);
      list.append(item);
    }
    return list;
  }
  // Each step Full auto or Auto-fill took, newest first: what it did, why it chose that step (what
  // it saw), how long it took, and how it went. Waiting for ChatGPT or for you shows as a step too,
  // so where the time went can be read off the list.
  const seconds = ms => ms >= 10000 ? `${Math.round(ms / 1000)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
  function flowList(job) {
    const list = el('ol', 'job-steps m-0 flex list-none flex-col p-0');
    for (const step of (job.steps || []).slice(-40).reverse()) {
      const failed = !!step.error, waiting = step.step === 'wait';
      const item = el('li', 'grid grid-cols-[10px_minmax(0,1fr)_auto] items-start gap-2.5 py-1.5 text-[13px]');
      const dot = el('i', `mt-[7px] block h-2 w-2 rounded-full ${failed ? 'bg-lz-danger' : waiting ? 'bg-jr-neutral-hover' : 'bg-accent'}`);
      const body = el('span', 'min-w-0 leading-snug [overflow-wrap:anywhere]');
      const head = el('span', `font-semibold ${failed ? 'text-lz-danger' : 'text-ink'}`, waiting ? 'Waiting' : step.name || step.step);
      body.append(head);
      if (!waiting && step.ms != null) body.append(el('span', 'text-muted', ` · ${seconds(step.ms)}`));
      const said = [step.why, step.note, step.error].filter(Boolean).join(' - ');
      if (said) body.append(el('span', `block text-xs ${failed ? 'text-lz-danger' : 'text-muted'}`, said));
      const time = el('time', 'whitespace-nowrap pt-px text-xs tabular-nums text-muted', clock(step.at));time.dateTime = new Date(step.at).toISOString();time.title = new Date(step.at).toLocaleString();
      item.append(dot, body, time);
      list.append(item);
    }
    return list;
  }
  // ---------- Queue: the step runner, live ----------
  // What each linked browser's step runner is doing now (running, next, paused, waiting for a free
  // slot, resting until ChatGPT or you), and the latest steps of every job, newest first.
  const QUEUE_WAITS = {'chatgpt-resume':'ChatGPT writing the resume', 'chatgpt-answers':'ChatGPT answering questions', you:'Waiting for you', 'next look':'Between checks'};
  const ago2 = since => since ? seconds(Math.max(0, Date.now() - since)) : '';
  const clockSeconds = time => new Date(time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});
  let queueArgs = null, queueHeight = 0;
  const QUEUE_OPEN_KEY = 'queueOpen', QUEUE_LINE_MAX = 40;
  // How long a site's form is, as Site priority ranks it: [words, bar colour].
  const siteEase = rank => rank <= 20 ? ['Short form', 'bg-lz-success-solid'] : rank <= UNKNOWN_SITE_RANK ? ['Medium form', 'bg-lz-info-solid'] : ['Long form', 'bg-lz-warning-solid'];
  function renderQueue(own, jobs) {
    const box = $('extension-queue'), view = $('extension-queue-view');
    if (!box || !view) return;
    queueArgs = [own, jobs];
    if (!box.dataset.wired) {
      box.dataset.wired = '1';
      try {box.open = localStorage.getItem(QUEUE_OPEN_KEY) !== 'no';} catch (_) { /* open */ }
      box.addEventListener('toggle', () => {
        try {localStorage.setItem(QUEUE_OPEN_KEY, box.open ? 'yes' : 'no');} catch (_) { /* not kept */ }
        if (queueArgs) renderQueue(...queueArgs);
      });
      $('extension-queue-log').addEventListener('toggle', () => {if (queueArgs) renderQueue(...queueArgs);});
    }
    const plan = autoPlan(), runners = own.map(client => client.runner).filter(Boolean);
    const working = jobs.filter(job => column(job) === 'progress'), yours = jobs.filter(job => column(job) === 'waiting');
    const hadSteps = jobs.some(job => (job.steps || []).length);
    box.hidden = !plan.unsent.length && !plan.skipped && !working.length && !yours.length && !hadSteps;
    if (box.hidden) return;
    $('extension-queue-summary').textContent = `${working.length} working · ${plan.unsent.length} in line · ${yours.length} waiting for you`;
    if (box.open) {
      const fresh = queueView(plan, working, yours, runners, own);
      const print = fingerprint(fresh.outerHTML);
      // Drawn again only when something moved; the running clocks are updated in place.
      if (view.dataset.print !== print) {
        const before = new Map([...view.querySelectorAll('[data-queue-key]')].map(node => [node.dataset.queueKey, node.getBoundingClientRect()]));
        const scroll = view.querySelector('.queue-line')?.scrollLeft || 0;
        view.replaceChildren(fresh);
        view.dataset.print = print;
        const line = view.querySelector('.queue-line');if (line) line.scrollLeft = scroll;
        moveQueue(view, before);
      }
      view.querySelectorAll('[data-since]').forEach(node => {node.textContent = ago2(Number(node.dataset.since));});
      view.querySelectorAll('[data-at]').forEach(node => {const left = Number(node.dataset.at) - Date.now();node.textContent = left > 0 ? `in ${Math.ceil(left / 1000)} s` : 'now';});
      if ($('extension-queue-log').open) queueLog(jobs);
    }
    // The board below is sized to what is left of the window.
    if (box.offsetHeight !== queueHeight) {queueHeight = box.offsetHeight;fitBoard();}
  }
  // A job that moved up the line, or out of it to a place, slides there; a new one fades in.
  function moveQueue(view, before) {
    if (!before.size || calm()) return;
    view.querySelectorAll('[data-queue-key]').forEach(node => {
      const from = before.get(node.dataset.queueKey), to = node.getBoundingClientRect();
      if (!from) {node.animate?.([{opacity:0}, {opacity:1}], {duration:300});return;}
      const dx = from.left - to.left, dy = from.top - to.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) node.animate?.([{transform:`translate(${dx}px,${dy}px)`}, {transform:'none'}], {duration:MOVE_MS, easing:'ease-out'});
    });
  }
  // What a job in a place is doing, and its turn among the others: the step runner takes steps
  // first come, first served.
  function queueTurn(job, runners) {
    const inList = key => {for (const runner of runners) {const at = (runner[key] || []).findIndex(item => (item.id || item) === job.id);if (at >= 0) return [runner[key][at], at + 1];}return null;};
    let hit;
    if ((hit = inList('running'))) return {order:0, text:hit[0].name || 'Working', since:hit[0].since, live:true};
    if ((hit = inList('queued'))) return {order:100 + hit[1], text:`Next step: number ${hit[1]}`};
    if ((hit = inList('slot'))) return {order:200 + hit[1], text:`Waiting for a page slot: number ${hit[1]}`};
    if ((hit = inList('later'))) return {order:300, text:hit[0].name || 'Try again', at:hit[0].at};
    if ((hit = inList('resting'))) return {order:/^chatgpt/.test(hit[0].for) ? 400 : 500, text:QUEUE_WAITS[hit[0].for] || hit[0].for || 'Between checks'};
    return {order:600, text:headline(job)};
  }
  function queueView(plan, working, yours, runners, own) {
    const limit = autoLimit();
    const root = el('div', 'flex flex-col gap-2');
    const heading = (text, note) => {const row = el('div', 'mb-1 flex min-w-0 items-baseline gap-2');row.append(el('h4', 'm-0 whitespace-nowrap text-[11px] font-bold uppercase tracking-[0.06em] text-muted', text));if (note) row.append(el('span', 'min-w-0 truncate text-xs text-muted', note));return row;};
    const open = (node, job) => {node.type = 'button';node.title = `${jobName(job)}: show details`;node.addEventListener('click', () => openDetails(job.id));return node;};
    const top = el('div', 'grid grid-cols-[minmax(200px,300px)_auto_minmax(0,1fr)] gap-2');
    // The places being worked: one per application automatic mode runs at a time.
    const desk = el('section', 'min-w-0');
    desk.append(heading('Working now', limit ? `${plan.running.length} of ${limit} places taken` : ''));
    const places = el('div', 'flex max-h-[232px] flex-col gap-1 overflow-y-auto');
    for (const {job, turn} of working.map(job => ({job, turn:queueTurn(job, runners)})).sort((a, b) => a.turn.order - b.turn.order)) {
      const place = open(el('button', `flex min-h-[44px] w-full flex-none cursor-pointer items-center gap-2 rounded-lg border px-2 py-1 text-left ${turn.live ? 'border-accent bg-lz-info-bg' : 'border-line bg-jr-card'}`), job);
      place.dataset.queueKey = job.url;
      const identity = jobIdentity(job, job.url), words = el('span', 'min-w-0 flex-1');
      words.append(el('span', 'block truncate text-[13px] font-semibold text-ink', identity.company || identity.host), el('span', 'block truncate text-xs text-muted', turn.text));
      place.append(avatar(identity), words);
      if (turn.live) place.append(spinner('text-accent'));
      if (turn.since || turn.at) {const time = el('span', 'flex-none text-xs tabular-nums text-muted');if (turn.since) time.dataset.since = String(turn.since);else time.dataset.at = String(turn.at);place.append(time);}
      places.append(place);
    }
    for (let free = limit - plan.running.length; free > 0; free--) places.append(el('div', 'grid min-h-[44px] flex-none place-items-center rounded-lg border border-dashed border-line-strong text-xs text-muted', 'Free place'));
    if (!places.children.length) places.append(el('div', 'grid min-h-[44px] place-items-center rounded-lg border border-dashed border-line-strong text-xs text-muted', 'Nothing is running'));
    desk.append(places);
    // The line, its front next to the places.
    const line = el('section', 'min-w-0');
    const gate = !own.some(client => client.connected) ? 'Stopped: Chrome is not connected' : !limit ? 'Not moving by itself: Automatic mode is off' : !driving ? 'Run by another window of this app'
      : plan.full ? `Stopped: ${plan.waiting} jobs wait for you (the limit is ${waitLimit()})` : plan.running.length >= limit ? 'Number 1 goes in when a place is free' : 'Moving';
    line.append(heading('In line', plan.unsent.length ? `${gate} · ${sortMode() === 'site' ? 'shortest form first' : 'in the order added'}` : ''));
    const row = el('div', 'queue-line flex gap-1.5 overflow-x-auto pb-1.5');
    plan.unsent.slice(0, QUEUE_LINE_MAX).forEach((link, index) => {
      const site = siteOf(link), identity = jobIdentity(null, link), [ease, bar] = siteEase(site.rank);
      const tile = el('div', `relative flex w-[124px] flex-none flex-col gap-1 overflow-hidden rounded-lg border px-2 pb-2 pt-2.5 ${index ? 'border-line bg-jr-card' : 'border-accent bg-jr-selected'}`);
      tile.dataset.queueKey = link;tile.title = link;
      const head = el('span', 'flex items-center justify-between');
      head.append(el('span', `grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs font-bold tabular-nums ${index ? 'bg-jr-neutral text-jr-text' : 'bg-jr-brand text-jr-on-brand'}`, String(index + 1)), avatar(identity));
      tile.append(el('span', `absolute inset-x-0 top-0 h-1 ${bar}`), head,
        el('span', 'truncate text-[13px] font-semibold text-ink', identity.company || identity.host),
        el('span', 'truncate text-xs text-muted', site.name || identity.host), el('span', 'truncate text-xs text-muted', ease));
      row.append(tile);
    });
    if (plan.unsent.length > QUEUE_LINE_MAX) row.append(el('div', 'grid w-[90px] flex-none place-items-center rounded-lg border border-dashed border-line-strong text-center text-xs text-muted', `${plan.unsent.length - QUEUE_LINE_MAX} more`));
    if (!plan.unsent.length) row.append(el('div', 'grid min-h-[44px] flex-1 place-items-center rounded-lg border border-dashed border-line-strong text-xs text-muted', 'No jobs in line'));
    line.append(row);
    if (plan.skipped) line.append(el('p', 'm-0 text-xs text-muted', `${plan.skipped} more in To do not in line: their sites are not chosen in Sites.`));
    const arrow = el('span', 'self-center text-xl text-muted', '←');arrow.setAttribute('aria-hidden', 'true');
    top.append(desk, arrow, line);
    root.append(top);
    // Out of the line until you act.
    if (yours.length) {
      const aside = el('section', 'min-w-0'), chips = el('div', 'flex gap-1.5 overflow-x-auto pb-1');
      aside.append(heading('Waiting for you'));
      for (const job of yours) {
        const chip = open(el('button', 'flex max-w-[260px] flex-none cursor-pointer items-baseline gap-1.5 rounded-lg border border-lz-warning-solid bg-lz-warning-bg px-2 py-1 text-left text-xs'), job);
        const identity = jobIdentity(job, job.url);
        chip.dataset.queueKey = job.url;
        chip.append(el('span', 'flex-none font-semibold text-lz-warning', identity.company || identity.host), el('span', 'min-w-0 truncate text-ink', headline(job)));
        chips.append(chip);
      }
      aside.append(chips);root.append(aside);
    }
    return root;
  }
  // The latest steps of every job, newest first.
  function queueLog(jobs) {
    const steps = jobs.flatMap(job => (job.steps || []).slice(-15).map(step => ({...step, job}))).sort((a, b) => b.at - a.at).slice(0, 60);
    const list = el('ol', 'm-0 max-h-[260px] list-none overflow-y-auto p-0');
    for (const step of steps) {
      const failed = !!step.error, waiting = step.step === 'wait';
      const item = el('li', 'grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-b border-line py-1 text-[12px] last:border-0');
      item.append(el('time', 'whitespace-nowrap tabular-nums text-muted', clockSeconds(step.at)));
      const body = el('span', 'min-w-0 [overflow-wrap:anywhere]');
      body.append(el('span', 'font-semibold text-ink', jobName(step.job)), el('span', failed ? 'text-lz-danger' : 'text-ink', ` · ${waiting ? 'Waiting' : step.name || step.step}`));
      if (!waiting && step.ms != null) body.append(el('span', 'text-muted', ` · ${seconds(step.ms)}`));
      const said = [step.note, step.error].filter(Boolean).join(' - ') || (waiting ? step.why : '');
      if (said) body.append(el('span', `block ${failed ? 'text-lz-danger' : 'text-muted'}`, said));
      item.append(body);list.append(item);
    }
    if (!steps.length) list.append(el('li', 'text-[12px] text-muted', 'No steps yet.'));
    const area = $('extension-queue-steps'), print = fingerprint(list.outerHTML);
    if (area.dataset.print === print) return;
    const scroll = area.querySelector('ol')?.scrollTop || 0;
    area.replaceChildren(list);area.dataset.print = print;list.scrollTop = scroll;
  }
  const isOpen = job => !['completed', 'unlinked'].includes(job.status);
  const STATUS_LABELS = {'assigned':'Opening in Chrome','tabs-opened':'Tabs open','tabs-ready':'Ready','jd-received':'Job read','resume-exported':'Resume ready','questions-scanned':'Questions scanned','answers-reviewed':'Answers reviewed','filled':'Form filled','completed':'Ended','unlinked':'Unlinked'};
  const statusLabel = status => STATUS_LABELS[status] || String(status || '').replace(/-/g, ' ');
  const NEXT_STEPS = {'assigned':'Opening in Chrome','tabs-opened':'Next: Detect JD, then Send to ChatGPT','tabs-ready':'Next: Detect JD, then Send to ChatGPT','jd-received':'Next: send the resume prompt to ChatGPT','resume-exported':'Next: Auto-fill','questions-scanned':'Next: Ask ChatGPT or Auto-fill','answers-reviewed':'Next: Fill form or Auto-fill','filled':'Next: check the form and submit it yourself'};
  // What a sent job is doing now, as its Resume Apply tab reports it: [text, level].
  // Whether the browser running a job is connected right now.
  const browserOnline = job => !!(liveState && liveState.connections.some(c => c.id === job.connectionId && c.connected));
  // Steps that only bring a window to the front in Chrome: a click on a card, Show in Chrome,
  // and Show details in Chrome. They change nothing about the application, so a job waiting for
  // one of them is not working. Without this, clicking a card that needs you sent it to In
  // Progress until Chrome had brought the window forward, and then back to Waiting on You.
  const VIEWING_STEPS = ['focus', 'details'];
  // A step waiting for the browser that will actually take the application further.
  const pendingWork = job => (job.commands || []).some(command => !VIEWING_STEPS.includes(command.action) && command.action !== 'stop');
  // A job that did not go through: ended as Failed, or open with its resume step failed.
  const failed = job => job.status === 'completed' ? job.outcome === 'failed' : !!job.failure;
  function jobState(job) {
    if (job.status === 'completed' && job.outcome === 'failed') return [`Failed: ${(job.failure && job.failure.message) || 'did not go through'}`, 'done'];
    if (['completed','unlinked'].includes(job.status)) return [statusLabel(job.status), 'done'];
    if (job.failure) return [`Failed: ${job.failure.message}`, 'attention'];
    if (job.error) return [`Needs you: ${job.error}`, 'attention'];
    const progress = job.progress || {};
    // Nothing can be running while its browser is offline: don't show old progress as work.
    if (liveState && !browserOnline(job) && (progress.level === 'busy' || pendingWork(job))) return ['Paused: Chrome is offline. Open Chrome to continue.', 'attention'];
    if (progress.text) return [progress.text, progress.level || 'idle'];
    return [NEXT_STEPS[job.status] || statusLabel(job.status), 'idle'];
  }
  // What a job is doing, in a few words: its details panel's headline and its card's tooltip.
  const HEADLINES = {'chatgpt-error':"ChatGPT's reply could not be read", 'chatgpt-working':'ChatGPT is writing', 'auto-filling':'Filling the application', 'waiting-on-page':'Waiting for you on the job page', 'confirm-resume':'Resume ready for your review', 'answers-ready':'Answers ready to fill', 'full-auto':'Full auto is running', 'full-auto-blocked':'Full auto stopped', 'open-error':'The job could not be opened', 'site-access':'Needs access to the job site'};
  const STATUS_HEADLINES = {'assigned':'Opening in Chrome', 'tabs-opened':'Ready to read the job', 'tabs-ready':'Ready to read the job', 'jd-received':'Ready to write the resume', 'resume-exported':'Resume ready', 'questions-scanned':'Questions read', 'answers-reviewed':'Answers ready', 'filled':'Form filled: check it and submit it'};
  function headline(job) {
    if (!job) return 'Not sent yet';
    if (job.status === 'completed') return failed(job) ? 'Did not go through' : 'Application completed';
    if (job.status === 'unlinked') return 'Its browser was unlinked';
    if (job.failure) return 'A step failed';
    const progress = job.progress || {};
    if (liveState && !browserOnline(job) && (progress.level === 'busy' || pendingWork(job))) return 'Paused: Chrome is offline';
    if (job.error) return 'Needs you';
    return HEADLINES[progress.key] || STATUS_HEADLINES[job.status] || statusLabel(job.status);
  }
  function ago(time) {
    const minutes = Math.round((Date.now() - time) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours} h ago` : new Date(time).toLocaleDateString();
  }
  const el = (tag, className, text) => {const node = document.createElement(tag);if (className) node.className = className;if (text != null) node.textContent = text;return node;};
  // ---------- Only what changed is redrawn ----------
  // The board is built in full on every refresh (about twice a second while automatic mode
  // runs), but putting a freshly built card in place of the one on screen restarts everything
  // the browser shows for it: a card you are pointing at loses its hover for an instant, so its
  // shadow and its menu button fade back in - the card looks like it sparks on every refresh.
  // So each card, column heading and browser card is stamped with a fingerprint of exactly what
  // it draws, and a refresh swaps in only the ones whose fingerprint changed.
  function fingerprint(html) {
    let a = 5381, b = 52711;
    for (let index = 0; index < html.length; index++) {const code = html.charCodeAt(index);a = (a * 33 ^ code) >>> 0;b = (b * 131 + code) >>> 0;}
    return `${html.length.toString(36)}-${a.toString(36)}-${b.toString(36)}`;
  }
  // The drawing of one node, or of several in a row, as a short fingerprint. Where there is no
  // outerHTML to read (the stand-in DOM the tests use) nothing can be compared, so every
  // drawing counts as a new one and the old behaviour - draw it all again - is kept.
  let drawn = 0;
  function printOf(nodes) {
    const list = [].concat(nodes);
    if (!list.length || list.some(node => typeof node.outerHTML !== 'string')) return `n${++drawn}`;
    return fingerprint(list.map(node => node.outerHTML).join(''));
  }
  // Stamped before it goes on the page, so the stamp itself is never part of what it stamps.
  const stamp = node => {node.dataset.print = printOf(node);return node;};
  // A box with one child in it, drawn again only when what it says changes. The stamp is kept on
  // the box, not on the child, so a child the page replaced itself (the company you are typing
  // in) is left alone.
  function patchOne(box, node) {
    stamp(node);
    if (box.dataset.print === node.dataset.print) return false;
    box.replaceChildren(node);
    box.dataset.print = node.dataset.print;
    return true;
  }
  // Swaps only the children whose drawing changed. False when the list itself changed (a child
  // added, removed or reordered): the caller draws the whole list again.
  function patchChildren(area, fresh, keyOf) {
    const live = [...area.children];
    if (live.length !== fresh.length || live.some((node, index) => keyOf(node) !== keyOf(fresh[index]))) return false;
    live.forEach((node, index) => {if (node.dataset.print !== fresh[index].dataset.print) node.replaceWith(fresh[index]);});
    return true;
  }
  // A small turning circle for work in hand: on the button of a step the browser is running,
  // and beside the card's status while the job works on its own. It takes the colour of the
  // text around it, so it suits a blue button, a grey one and a menu item alike.
  const spinner = extra => {const ring = el('span', `job-spinner${extra ? ' ' + extra : ''}`);ring.setAttribute('aria-hidden', 'true');return ring;};
  const capital = word => word ? word.charAt(0).toUpperCase() + word.slice(1) : '';
  // The hiring company as far as the link tells it, before the job description is read:
  // greenhouse ...?for=babelstreet, jobs.lever.co/liatrio/..., jobs.ashbyhq.com/acme/..., acme.wd5.myworkdayjobs.com.
  function companyFromLink(link) {
    try {
      const url = new URL(link), host = url.hostname.replace(/^www\./, ''), first = url.pathname.split('/').filter(Boolean)[0] || '';
      if (/greenhouse\.io$/.test(host)) return url.searchParams.get('for') || (first !== 'embed' ? first : '');
      if (/(^|\.)(lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|recruitee\.com)$/.test(host)) return first;
      if (/myworkdayjobs\.com$|myworkdaysite\.com$/.test(host)) return host.split('.')[0];
      const parts = host.split('.');return parts.length > 1 ? parts[parts.length - 2] : host;
    } catch (_) {return '';}
  }
  // Title and company from the job page's own title, until the job description is read.
  function fromPageTitle(title) {
    const text = String(title || '').trim();
    let m = /^Job Application for (.+?) at (.+)$/i.exec(text);if (m) return {title:m[1], company:m[2]};
    m = /^(.+?) @ (.+)$/.exec(text);if (m) return {title:m[1], company:m[2]};
    m = /^(.+?) at (.+)$/.exec(text);if (m) return {title:m[1], company:m[2]};
    m = /^(.+?) [-|–] (.+)$/.exec(text);if (m) return {company:m[1], title:m[2]};
    return text ? {title:text} : {};
  }
  function jobIdentity(job, link) {
    const page = fromPageTitle(job && job.page && job.page.title);
    const company = (job && job.company) || page.company || capital(companyFromLink(link));
    const title = (job && job.title) || page.title || '';
    let host = '';try {host = new URL(link).hostname.replace(/^www\./, '');} catch (_) { /* keep blank */ }
    return {company, title, host, icon:job && job.page && job.page.icon || ''};
  }
  function jobName(job) {
    const {company, title, host} = jobIdentity(job, job.url);
    return [company, title].filter(Boolean).join(' - ') || host || job.url;
  }
  // The site's own icon when the browser sent it, otherwise the company's first letter.
  // The site's own icon on a small tile, or the company's first letter.
  function avatar(identity, size = 'md') {
    const big = size === 'lg';
    const box = el('span', `job-avatar grid shrink-0 place-items-center overflow-hidden rounded-lg border border-jr-border bg-jr-card font-bold text-jr-subtle ${big ? 'h-11 w-11 text-base' : 'h-8 w-8 text-[13px]'}`);
    const letter = () => {box.replaceChildren();box.textContent = (identity.company || identity.host || '?').charAt(0).toUpperCase();};
    if (/^data:image\//.test(identity.icon)) {const img = el('img', big ? 'h-6 w-6 object-contain' : 'h-[18px] w-[18px] object-contain');img.alt = '';img.src = identity.icon;img.addEventListener('error', letter);box.append(img);}
    else letter();
    return box;
  }
  // One compact line per linked browser.
  function connectionCard(client, jobs) {
    const card = el('div', client.connected ? 'extension-card is-online flex items-center gap-2.5 rounded-[10px] border border-l-[3px] border-line border-l-ready bg-bg px-2.5 py-1.5'
      : 'extension-card flex items-center gap-2.5 rounded-[10px] border border-l-[3px] border-line border-l-muted bg-bg px-2.5 py-1.5');
    const own = jobs.filter(job => job.connectionId === client.id), open = own.filter(isOpen).length;
    const seen = client.connected ? 'Active now' : client.lastSeen ? `Last seen ${ago(client.lastSeen)}` : 'Not seen since the app started';
    card.append(el('span', client.connected ? 'extension-dot h-2 w-2 flex-none rounded-full bg-ready' : 'extension-dot h-2 w-2 flex-none rounded-full bg-muted'), el('strong', 'text-sm', client.name),
      el('span', client.connected ? 'extension-badge flex-none rounded-full bg-ready-bg px-2.5 py-[3px] text-xs font-semibold text-ready' : 'extension-badge flex-none rounded-full bg-line px-2.5 py-[3px] text-xs font-semibold text-muted', client.connected ? 'Online' : 'Offline'),
      el('span', 'extension-card-meta m-0 flex-none overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-muted', `${seen} · ${open} open · ${own.length - open} ended`));
    card.title = client.pairedAt ? `Paired ${new Date(client.pairedAt).toLocaleDateString()}` : '';
    const remove = el('button', 'btn btn-ghost btn-sm', 'Unlink');remove.type = 'button';
    remove.addEventListener('click', async () => {
      if (!(await ask({title:'Unlink this browser?', subject:client.name, message:'Its open jobs stop syncing with this app. You can pair it again later with the code.', confirmLabel:'Unlink', tone:'danger'}))) return;
      try {await window.api.extensionUnlink(client.id);await refreshConnections();} catch (e) {$('extension-dispatch-status').textContent = e.message;}
    });
    card.append(remove);
    card.dataset.client = client.id;
    return stamp(card);
  }
  // Steps the app can start for a job that is open in Chrome. Its browser runs each one
  // exactly like the same button in the job's Resume Apply window, and reports back here.
  const COMMAND_LABELS = {fail:'Failed', replaceResume:'Use revised resume', open:'Reopen windows', fullAuto:'Full auto', prepare:'Detect JD & write resume', confirmResume:'Confirm resume', scan:'Scan questions', ask:'Ask ChatGPT', auto:'Auto-fill', fill:'Fill form', complete:'Complete', details:'Show details in Chrome', focus:'Show in Chrome', review:'Review resume', stop:'Stop'};
  const COMMAND_HINTS = {fail:'The application did not go through: move it to Failed and close its Chrome tabs', replaceResume:"Read the revised resume ChatGPT wrote after you asked for changes, review it, then replace the exported one", open:'Reopen or rearrange the job window, ChatGPT and its Resume Apply window', fullAuto:'Do every step by itself: read the JD, write and export the resume, then fill the application. It stops at the first step that needs you, and clicks Submit only when Auto-click Submit is on.', prepare:"Read the job description from the job page and send the resume prompt to this job's ChatGPT", confirmResume:'Export the resume ChatGPT wrote (PDF and DOCX)', scan:'Read the questions on the application page', ask:'Send the unanswered questions to ChatGPT', auto:'Fill the application page by page; it stops before Submit unless Auto-click Submit is on', fill:"Put ChatGPT's answers on this page of the form. Nothing is submitted.", complete:'You submitted the application: move it to Done and close its Chrome tabs', stop:'Stop what this job is doing now (Full auto, auto-fill, waiting for ChatGPT). Its Chrome windows stay open and every step stays available, so you can carry on by hand or start it again.'};
  // A card is narrow, and its row of steps never wraps, so each step has a short name for the
  // card. The button's tooltip still says what it does in full, and the details panel keeps
  // the long names.
  const CARD_LABELS = {fullAuto:'Full auto', prepare:'Resume', confirmResume:'Export', scan:'Scan',
    ask:'Ask GPT', auto:'Auto-fill', fill:'Fill', open:'Reopen', replaceResume:'Revised',
    details:'Details', focus:'Show'};
  const cardLabel = action => CARD_LABELS[action] || COMMAND_LABELS[action];
  // Only the steps that make sense where the job is now. Nothing while it is working by
  // itself or waiting for you on the job page.
  function availableSteps(job) {
    const key = (job.progress && job.progress.key) || '';
    if (['chatgpt-working','auto-filling','waiting-on-page','full-auto'].includes(key)) return [];
    if (key === 'confirm-resume') return ['review'];
    if (key === 'answers-ready') return ['fill','ask'];
    if (['open-error','site-access'].includes(key)) return ['open'];
    switch (job.status) {
      case 'tabs-opened': case 'tabs-ready': case 'jd-received': return ['fullAuto','prepare'];
      case 'resume-exported': return ['auto','scan'];
      case 'questions-scanned': return ['auto','ask'];
      case 'answers-reviewed': case 'filled': return ['auto'];
      default: return [];
    }
  }
  // A step's button. While the browser is running that step its own button turns a circle, so
  // which step is in hand is clear without reading the card's status: from the click until the
  // board next shows it queued, and on for as long as it stays queued.
  function commandButton(job, action, primary, label = COMMAND_LABELS[action]) {
    const queued = (job.commands || []).some(c => c.action === action);
    const button = el('button', `btn btn-sm ${primary ? 'btn-primary' : 'btn-ghost'}`);
    button.type = 'button';button.dataset.action = action;
    button.append(el('span', 'job-step-label truncate', label));
    const working = on => {
      button.classList.toggle('is-working', on);
      if (on && !button.querySelector('.job-spinner')) button.prepend(spinner());
      if (!on) button.querySelector('.job-spinner')?.remove();
    };
    if (queued) working(true);
    button.title = queued ? 'Waiting for the browser to run it' : COMMAND_HINTS[action];
    button.disabled = queued;
    button.addEventListener('click', async () => {
      button.disabled = true;working(true);
      if (!(await runCommand(job, action))) {button.disabled = queued;working(queued);}
    });
    return button;
  }
  // Beside the buttons while the job works by itself (no step of yours is open): the same
  // turning circle and what it is doing now, so a working card is never still.
  function workingChip(job) {
    const chip = el('span', 'job-working inline-flex min-w-0 shrink max-w-[210px] items-center gap-1.5 rounded-md bg-lz-info-bg px-2 py-1 text-[11px] font-semibold text-lz-info');
    chip.append(spinner(), el('span', 'min-w-0 truncate', headline(job)));
    chip.title = jobState(job)[0];
    return chip;
  }
  // Runs one step on a job, asking first where the step ends or exports something. Resolves
  // true when it was sent, false when you cancelled or it failed. Buttons and drops share it.
  // `agreed`: you already said so in another question, so it is not asked twice.
  async function runCommand(given, action, agreed = false) {
    {
      const job = latest(given);
      if (!agreed && action === 'complete' && !(await ask(job.exported && !job.failure
        ? {title:'Complete this application?', subject:jobName(job), message:'Do this after you submitted the application. It moves to Done, and its job tab, ChatGPT tab and Resume Apply window close.', confirmLabel:'Complete', tone:'success'}
        : {title:'Complete without a resume?', subject:jobName(job), message:'It has no exported resume, so it moves to Failed, not Done. Its job tab, ChatGPT tab and Resume Apply window close.', confirmLabel:'Move to Failed', tone:'danger'}))) return false;
      if (!agreed && action === 'fail' && !(await ask({title:'Move this application to Failed?', subject:jobName(job), message:'Use this when the application did not go through. Its job tab, ChatGPT tab and Resume Apply window close.', confirmLabel:'Move to Failed', tone:'danger'}))) return false;
      if (action === 'confirmResume' && !(await ask({title:'Export this resume?', subject:jobName(job), message:'Exports the resume ChatGPT wrote as PDF and DOCX. Review it first if you have not.', confirmLabel:'Export'}))) return false;
      const active = token;
      try {
        await window.api.extensionCommand({profileId:currentProfile.id,jobId:job.id,action});
        if (active === token) {$('extension-dispatch-status').textContent = `${COMMAND_LABELS[action]} sent to ${jobName(job)}.`;await refreshConnections();}
        // It is stopping already; where its card goes is asked while it does.
        if (action === 'stop') stoppedNext(job);
        return true;
      } catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;return false;}
    }
  }
  // After Stop: where the card goes. Nothing is picked for you: closing the question leaves the
  // job stopped in Needs you, its windows open.
  async function stoppedNext(given) {
    const job = latest(given), active = token, sendable = job.exported && !job.failure;
    const picked = await ask({title:'Stopped. Where should this application go?', subject:jobName(job), cancelLabel:'Leave it here', choices:[
      {id:'reset', label:'Back to To do', hint:`Starts from the first stage again: its Chrome tabs close and its progress is cleared${job.exported ? ', and its exported resume and JD folder is deleted' : ''}.`},
      {id:'fail', label:'Failed', hint:'It did not go through. Its Chrome tabs close.', tone:'danger'},
      ...(sendable ? [{id:'complete', label:'Done', hint:'You submitted it. Its Chrome tabs close.', tone:'success'}] : []),
    ]});
    // Another profile was opened meanwhile: the answer is not for what is on screen now.
    if (!picked || active !== token) return false;
    return picked === 'reset' ? startOver(job, true) : runCommand(job, picked, true);
  }
  // Start over: back to To do at stage 1, its Chrome tabs closed and its progress cleared.
  async function startOver(given, agreed = false) {
    const job = latest(given);
    const files = job.exported ? ' Its exported resume and JD folder is deleted too.' : '';
    if (!agreed && !(await ask({title:'Start this application over?', subject:jobName(job), message:`This stops it, closes its Chrome tabs, clears its progress and history, and puts it back in To do.${files}`, confirmLabel:'Start over', tone:'danger'}))) return false;
    const active = token;
    try {
      const result = await window.api.extensionReset({profileId:currentProfile.id, jobId:job.id}) || {};
      if (selectedJobId === job.id) selectedJobId = null;
      const note = result.folderError ? ` ${result.folderError}` : result.folderDeleted ? ' Its resume folder was deleted.' : '';
      if (active === token) {$('extension-dispatch-status').textContent = `${jobName(job)} is back in To do.${note}`;await refreshConnections();}
      return true;
    } catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;return false;}
  }
  function startOverItem(job, menu, toggle) {
    const item = el('button', MENU_ITEM_CLASS.normal, 'Start over');item.type = 'button';item.setAttribute('role', 'menuitem');item.dataset.action = 'reset';
    item.title = 'Stop this job, close its Chrome tabs, clear its progress, and put it back in To do';
    item.addEventListener('click', event => {
      event.stopPropagation();
      openMenuJobId = null;menu.hidden = true;toggle.setAttribute('aria-expanded', 'false');
      return startOver(job);
    });
    return item;
  }
  // The hiring company, editable when the job description does not name it (or names it
  // wrongly). The resume and its folder use it.
  function companyEditor(given, shown) {
    const job = given;
    const button = el('button', 'job-card-company block max-w-full cursor-text truncate rounded-[3px] border border-transparent bg-transparent p-0 text-left text-xs text-jr-subtle hover:border-jr-border', shown || 'Add company');
    button.type = 'button';button.dataset.action = 'company';
    button.title = job.company ? 'Change the hiring company used for the resume and its folder' : 'The job description names no company: enter it for the resume and its folder';
    if (!shown) button.classList.add('!text-attention-ink');
    button.addEventListener('click', event => {
      event.stopPropagation();
      // What the app last read, in case the company was named while this button sat here.
      const job = latest(given);
      const input = el('input', 'job-company-input w-full rounded border border-line bg-bg px-1.5 py-0.5 text-xs text-ink outline-none focus:border-accent');
      input.value = job.company || shown || '';input.placeholder = 'Hiring company';input.setAttribute('aria-label', `Hiring company for ${jobName(job)}`);
      let done = false;
      const finish = async save => {
        if (done) return;done = true;
        const value = input.value.trim();
        if (save && value && value !== job.company) {
          const active = token;
          try {await window.api.extensionSetCompany({profileId:currentProfile.id, jobId:job.id, company:value});if (active === token) {$('extension-dispatch-status').textContent = `Company set to ${value}.`;await refreshConnections();}return;}
          catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;}
        }
        input.replaceWith(button);
      };
      input.addEventListener('keydown', key => {key.stopPropagation();if (key.key === 'Enter') finish(true);if (key.key === 'Escape') finish(false);});
      input.addEventListener('click', inner => inner.stopPropagation());
      input.addEventListener('blur', () => finish(true));
      button.replaceWith(input);input.focus();input.select();
    });
    return button;
  }
  // The site wants an account and no password is saved: asked for here, on the card, once. It is
  // saved the same way as under Pair a browser (encrypted, never shown again), and every job that
  // was waiting for it carries on by itself.
  function passwordAsk(job) {
    const form = el('form', 'job-card-password flex items-center gap-1.5');
    form.title = 'This site wants an account. The password is used for every job site that asks, kept encrypted on this computer.';
    const input = el('input', 'min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-0.5 text-xs text-ink outline-none focus:border-accent');
    input.type = 'password';input.autocomplete = 'new-password';input.placeholder = 'Password for job-site accounts';
    input.setAttribute('aria-label', `Password for job-site accounts, for ${jobName(job)}`);
    const save = el('button', 'btn btn-primary btn-sm flex-none px-2 py-0.5 text-xs', 'Save');save.type = 'submit';
    form.append(input, save);
    for (const type of ['click', 'keydown', 'mousedown']) form.addEventListener(type, event => event.stopPropagation());
    form.addEventListener('submit', async event => {
      event.preventDefault();event.stopPropagation();
      if (!input.value) {input.focus();return;}
      save.disabled = true;
      const active = token;
      try {
        const result = await window.api.extensionSetSitePassword({profileId:currentProfile.id, password:input.value});
        input.value = '';
        if (active !== token) return;
        $('extension-dispatch-status').textContent = result && result.error ? result.error : 'Password saved. The jobs waiting for an account carry on now.';
        await showPasswordState();await refreshConnections();
      } catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;}
      finally {save.disabled = false;}
    });
    return form;
  }
  function jobMenu(job) {
    const wrap = el('div', 'job-menu-wrap relative flex-none');
    const toggle = el('button', 'btn btn-ghost btn-sm job-menu-button px-2.5 py-[5px] text-base leading-none tracking-[1px]', '⋯');toggle.type = 'button';
    toggle.title = 'More for this job';toggle.setAttribute('aria-label', `More for ${jobName(job)}`);toggle.setAttribute('aria-haspopup', 'menu');
    const menu = el('div', 'job-menu absolute right-0 top-[calc(100%+4px)] z-[5] [&.is-up]:bottom-[calc(100%+4px)] [&.is-up]:top-auto flex min-w-[200px] flex-col rounded-[10px] border border-line bg-elev p-1.5 shadow-soft');menu.setAttribute('role', 'menu');
    // The job's details panel in the app.
    const view = el('button', MENU_ITEM_CLASS.normal, 'View details');view.type = 'button';view.setAttribute('role', 'menuitem');view.dataset.action = 'view-details';
    view.title = 'What it is doing, its stages, history and every step, here in the app';
    view.addEventListener('click', event => {event.stopPropagation();openMenuJobId = null;menu.hidden = true;toggle.setAttribute('aria-expanded', 'false');openDetails(job.id);});
    menu.append(view);
    for (const action of ['details', 'open', ...(job.exported ? ['replaceResume'] : []), 'reset', 'complete', 'fail']) {
      if (action === 'reset') {menu.append(startOverItem(job, menu, toggle));continue;}
      const item = commandButton(job, action, false);item.className = MENU_ITEM_CLASS[['complete','fail'].includes(action) ? 'danger' : 'normal'];item.setAttribute('role', 'menuitem');
      item.addEventListener('click', () => {openMenuJobId = null;menu.hidden = true;toggle.setAttribute('aria-expanded', 'false');});
      menu.append(item);
    }
    const isOpen = openMenuJobId === job.id;
    menu.hidden = !isOpen;toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.addEventListener('click', event => {
      event.stopPropagation();
      const show = menu.hidden;
      document.querySelectorAll('#extension-job-list .job-menu').forEach(other => {other.hidden = true;});
      document.querySelectorAll('#extension-job-list .job-menu-button').forEach(other => other.setAttribute('aria-expanded', 'false'));
      menu.hidden = !show;toggle.setAttribute('aria-expanded', String(show));openMenuJobId = show ? job.id : null;
      if (show) placeMenu(menu);
      if (show) menu.querySelector('button:not(:disabled)')?.focus();
    });
    wrap.append(toggle, menu);
    return wrap;
  }
  function reviewButton(job) {
    const button = el('button', 'btn btn-sm btn-primary', COMMAND_LABELS.review);button.type = 'button';button.dataset.action = 'review';
    button.title = 'Read the resume ChatGPT wrote, then export it';
    button.addEventListener('click', () => openReview(job));
    return button;
  }
  // ---------- Review the resume ChatGPT wrote, in the app ----------
  // Text with the resume's **bold** markers shown as bold.
  function rich(text) {
    const box = document.createDocumentFragment();
    String(text || '').split(/(\*\*[^*]+\*\*)/).forEach(part => {
      if (/^\*\*[^*]+\*\*$/.test(part)) box.append(el('strong', '', part.slice(2, -2)));
      else if (part) box.append(document.createTextNode(part));
    });
    return box;
  }
  function reviewContent(resume, profile) {
    const body = document.createDocumentFragment();
    const section = (title, ...nodes) => {const box = el('section', 'review-section border-b border-line py-3.5 last:border-b-0');box.append(el('h3', 'mb-2 mt-0 text-xs font-bold uppercase tracking-[0.06em] text-muted', title), ...nodes);body.append(box);};
    const head = el('div', 'review-head mb-1 border-b border-line pb-3');
    head.append(el('p', 'review-headline m-0 text-xl font-bold', resume.title || ''), el('p', 'muted small mb-0 mt-0.5', resume.company ? `For ${resume.company}` : ''));
    body.append(head);
    if (resume.summary) {const p = el('p', 'review-summary m-0');p.append(rich(resume.summary));section('Summary', p);}
    if (resume.skills.length) {
      const list = el('dl', 'review-skills m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm');
      for (const group of resume.skills) {const [name, values] = Object.entries(group)[0];list.append(el('dt', 'font-semibold', name), el('dd', 'm-0', values.join(' · ')));}
      section('Skills', list);
    }
    const roles = window.App.Resume.experience(profile, resume);
    if (roles.length) {
      const list = el('div', 'review-roles flex flex-col gap-[18px]');
      for (const role of roles) {
        const box = el('article', 'review-role');
        const top = el('div', 'review-role-top flex flex-wrap justify-between gap-x-3 gap-y-1');
        top.append(el('strong', '', [role.title, role.company].filter(Boolean).join(' — ')), el('span', 'muted small', [role.period, role.location].filter(Boolean).join(' · ')));
        box.append(top);
        if (role.overview) {const p = el('p', 'review-overview my-1.5');p.append(rich(role.overview));box.append(p);}
        if (role.sentences.length) {const ul = el('ul', 'my-1.5 list-disc pl-5');for (const line of role.sentences) {const li = el('li', 'my-[3px]');li.append(rich(line));ul.append(li);}box.append(ul);}
        if (role.technologies.length) box.append(el('p', 'review-tech mb-0 mt-1.5 text-xs text-muted', role.technologies.join(' · ')));
        list.append(box);
      }
      section('Experience', list);
    }
    if (resume.education.length) {const ul = el('ul', 'my-0 list-disc pl-5');for (const item of resume.education) ul.append(el('li', 'my-[3px]', item.degree));section('Education', ul);}
    return body;
  }
  const prettyJson = text => {try {return JSON.stringify(JSON.parse(text), null, 2);} catch (_) {return text;}};
  const reviewText = () => reviewEdited != null ? reviewEdited : reviewOriginal;
  function openReview(given) {
    const job = latest(given);
    reviewJobId = job.id;
    reviewOriginal = prettyJson(job.pendingResume || '');reviewEdited = null;reviewEditing = false;
    $('resume-review-for').textContent = jobName(job);
    renderReview();
    $('resume-review').classList.remove('hidden');
    $('resume-review-confirm').focus();
  }
  // Shows the resume as it will be exported, or the JSON to edit: any part of it, or paste
  // a whole new one.
  function renderReview() {
    const box = $('resume-review-body');box.replaceChildren();
    const edit = $('resume-review-edit');
    if (edit) edit.textContent = reviewEditing ? 'Preview' : 'Edit JSON';
    const undo = $('resume-review-undo');
    if (undo) undo.hidden = reviewEdited == null;
    if (reviewEditing) {
      box.append(el('p', 'muted small mb-2 mt-0', 'Edit any part of the resume JSON, or replace all of it. Click Preview to check it, then Confirm & export.'));
      const area = el('textarea', 'review-json h-[calc(100%-3rem)] min-h-[300px] w-full rounded-lg border border-line bg-bg p-3 font-mono text-xs');
      area.id = 'resume-review-json';area.spellcheck = false;area.value = reviewText();
      area.addEventListener('input', () => {reviewEdited = area.value.trim() === reviewOriginal.trim() ? null : area.value;if (undo) undo.hidden = reviewEdited == null;});
      box.append(area);
      $('resume-review-confirm').disabled = false;
      return;
    }
    let resume = null;
    try {resume = window.App.Resume.parse(reviewText(), currentProfile);}
    catch (error) {
      box.append(el('p', 'json-error m-0 whitespace-pre-wrap border-t border-danger-line bg-danger-bg px-3.5 py-2.5 font-mono text-[12.5px] text-danger-hover', `This resume cannot be exported as it is: ${error.message} Click Edit JSON to fix it, or ask ChatGPT again.`));
      if (reviewText()) box.append(el('pre', 'review-raw whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 text-xs [overflow-wrap:anywhere]', reviewText()));
    }
    if (resume) box.append(reviewContent(resume, currentProfile));
    $('resume-review-confirm').disabled = !resume;
    box.scrollTop = 0;
  }
  // Closing it yourself with edits asks first; closing it for you (the job ended, another
  // profile opened) does not.
  function closeReview(options) {
    if (!(options && options.force) && reviewJobId && reviewEdited != null) {
      ask({title:'Discard your edits?', message:'Your changes to this resume JSON will be lost.', confirmLabel:'Discard', tone:'danger'}).then(ok => {if (ok) closeReview({force:true});});
      return;
    }
    reviewJobId = null;reviewEdited = null;reviewEditing = false;
    const panel = $('resume-review');if (panel && panel.classList) panel.classList.add('hidden');
  }
  // The same "Company name needed" dialog as manual mode. Resolves with the name, or null.
  function askCompany({value = '', error = ''} = {}) {
    return new Promise(resolve => {
      const modal = $('company-modal'), input = $('company-input'), confirmBtn = $('company-confirm');
      if (!modal || !input || !confirmBtn) {resolve(null);return;}
      const label = confirmBtn.textContent;
      confirmBtn.textContent = 'Export resume';
      input.value = value;input.style.borderColor = error ? 'var(--danger)' : '';
      const said = $('company-error');
      if (said) {said.textContent = error;said.hidden = !error;}
      let settled = false;
      const finish = value => {
        if (settled) return;settled = true;
        modal.classList.add('hidden');confirmBtn.textContent = label;
        if (said) {said.hidden = true;said.textContent = '';}
        confirmBtn.removeEventListener('click', onConfirm);input.removeEventListener('keydown', onKey);document.removeEventListener('keydown', onEscape, true);
        modal.querySelectorAll('[data-company-close]').forEach(node => node.removeEventListener('click', onCancel));
        resolve(value);
      };
      const onConfirm = () => {const value = input.value.trim();if (!value) {input.style.borderColor = 'var(--danger)';input.focus();return;}finish(value);};
      const onCancel = () => finish(null);
      const onKey = event => {input.style.borderColor = '';if (event.key === 'Enter') {event.preventDefault();onConfirm();}};
      // Escape closes this dialog only, not the review behind it.
      const onEscape = event => {if (event.key === 'Escape') {event.stopPropagation();onCancel();}};
      confirmBtn.addEventListener('click', onConfirm);input.addEventListener('keydown', onKey);document.addEventListener('keydown', onEscape, true);
      modal.querySelectorAll('[data-company-close]').forEach(node => node.addEventListener('click', onCancel));
      modal.classList.remove('hidden');
      setTimeout(() => input.focus(), 0);
    });
  }
  async function reviewCommand(action) {
    const job = liveState && liveState.jobs.find(item => item.id === reviewJobId);
    if (!job) {closeReview({force:true});return;}
    const active = token;
    const edited = action === 'confirmResume' && reviewEdited != null ? reviewEdited : null;
    let resume = null;
    if (action === 'confirmResume') {
      // Checked here first, so a mistake is shown while your edits are still open.
      try {resume = window.App.Resume.parse(edited != null ? edited : reviewOriginal, currentProfile);}
      catch (error) {if (edited != null) {reviewEditing = false;renderReview();$('extension-dispatch-status').textContent = `Your edited resume can't be exported: ${error.message}`;return;}}
    }
    // Neither the job nor the resume names the hiring company: ask for it, as manual mode does.
    if (resume && !String(job.company || '').trim() && !String(resume.company || '').trim()) {
      // A name the app refuses - another application already has a folder of that name - is
      // asked for again with the reason, so the resume is not left unexported over a typo.
      let asked = '', refused = '';
      for (;;) {
        const company = await askCompany({value:asked, error:refused});
        if (!company) return;
        try {await window.api.extensionSetCompany({profileId:currentProfile.id, jobId:job.id, company});job.company = company;break;}
        catch (error) {asked = company;refused = error.message;}
      }
    }
    try {
      await window.api.extensionCommand({profileId:currentProfile.id,jobId:job.id,action,...(edited != null ? {response:edited} : {})});
      if (action === 'confirmResume') reviewEdited = null;
      closeReview();
      if (active === token) {$('extension-dispatch-status').textContent = action === 'confirmResume' ? `Exporting the resume for ${jobName(job)}.` : `Showing ${jobName(job)} in Chrome.`;await refreshConnections();}
    } catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;}
  }
  // The card's left edge: a straight border in its status colour (its left corners are square,
  // so the edge runs the card's full height).
  const STRIPE = {
    todo: 'border-l-lz-neutral-solid', busy: 'border-l-lz-info-solid', idle: 'border-l-lz-info-solid',
    attention: 'border-l-lz-warning-solid', review: 'border-l-lz-discovery-solid',
    done: 'border-l-lz-success-solid', failed: 'border-l-lz-danger-solid',
  };
  // The lozenge for a job: its column's state, with Review for one waiting on your check.
  const lozengeKind = job => !job ? 'todo' : !isOpen(job) ? (failed(job) ? 'failed' : 'done') : reviewing(job) ? 'review' : lane(job);
  const lastChange = job => job && ((job.events || []).at(-1)?.at || (job.progress && job.progress.at));
  // ---------- Why it stopped, in one word ----------
  // A card that stopped carries a small badge beside its lozenge with the reason in a single
  // word, so a column of cards can be read at a glance without opening any of them. The word
  // comes from what the reason itself names - a clearance, onsite work, a CAPTCHA, a duplicate
  // folder - and falls back to the step it stopped at. The full reason stays on the badge's
  // tooltip and in the details panel.
  const STOP_WORDS = [
    [/\bclearance\b|\bpolygraph\b|\btop secret\b|\bts\s*\/\s*sci\b/i, 'Clearance'],
    [/\bhybrid\b/i, 'Hybrid'],
    [/\bon-?site\b|\bin-?office\b|\bin-?person\b|\bin the office\b/i, 'Onsite'],
    [/\brelocat/i, 'Relocation'],
    [/\bvisa\b|\bsponsorship\b|\bwork authori[sz]|\bauthori[sz]ed to work\b/i, 'Visa'],
    [/\bduplicate\b|\balready exists\b/i, 'Duplicate'],
    [/\bcaptcha\b/i, 'CAPTCHA'],
    [/\bsign in\b|\bsign-in\b|\bsigned out\b|\blog in\b|\blogin\b/i, 'Sign-in'],
    [/\bverification code\b|\bcode the job site sent\b/i, 'Code'],
    [/\bsite access\b|\bgrant .{0,20}access\b|\bneeds access\b/i, 'Access'],
    [/\bchrome is offline\b|\boffline\b/i, 'Offline'],
    [/\bstopped by you\b/i, 'Stopped'],
    [/\bhiring company\b|\bcompany name\b/i, 'Company'],
    [/\breview the resume\b|\bcorrect resume\b|\bresume ready for your review\b/i, 'Review'],
    [/\bno resume json\b|\bno answers json\b|\bcould not be read\b|\bcould not be matched\b|\bunreadable\b/i, 'Unreadable'],
    [/\bnot confirmed submitted\b|\bcould not be confirmed\b|\bsubmit\b/i, 'Submit'],
    [/\btimed out\b|\bdid not finish in time\b|\btime out\b/i, 'Timeout'],
    [/\bupload\b/i, 'Upload'],
    [/\bexport failed\b|\bsave folder\b/i, 'Export'],
    [/\bunlinked\b/i, 'Unlinked'],
    [/\bwindow\b|\bcould not be opened\b/i, 'Window'],
  ];
  const STOP_STEPS = {'confirm-resume':'Review', 'waiting-on-page':'Page', 'site-access':'Access', 'open-error':'Window',
    'chatgpt-error':'ChatGPT', 'full-auto-blocked':'Stopped', 'auto-finished':'Check'};
  // '' while the job is working or has nothing wrong: the badge belongs to a stopped card only.
  function stopWord(job) {
    if (!job) return '';
    const [said, level] = jobState(job);
    // A job whose browser was unlinked did not stop at a step of its own, but it did stop.
    if (!failed(job) && level !== 'attention' && job.status !== 'unlinked') return '';
    const reason = `${said} ${(job.failure && job.failure.message) || ''} ${job.error || ''}`;
    const named = STOP_WORDS.find(([pattern]) => pattern.test(reason));
    if (named) return named[1];
    return STOP_STEPS[(job.progress && job.progress.key) || ''] || (job.status === 'unlinked' ? 'Unlinked' : failed(job) ? 'Failed' : 'Stopped');
  }
  const STOP_BADGE = 'job-stop-reason inline-flex w-fit flex-none items-center rounded-[3px] px-1 text-[11px] font-bold uppercase leading-4 tracking-[0.02em]';
  function stopBadge(job, word) {
    const badge = el('span', `${STOP_BADGE} ${failed(job) ? 'bg-lz-danger-bg text-lz-danger' : 'bg-lz-warning-bg text-lz-warning'}`, word);
    badge.title = jobState(job)[0];
    return badge;
  }
  // Stops what the job is doing now. Shown only while something is running, so a card never
  // offers a stop for work that already ended.
  const running = job => isOpen(job) && (lane(job) === 'busy' || (job.progress && ['chatgpt-working','auto-filling','full-auto'].includes(job.progress.key)));
  // Sends a never-sent (or ended) job to Chrome.
  function sendButton(link, job) {
    const send = el('button', job ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm', job ? 'Send again' : 'Send');send.type = 'button';send.dataset.action = 'send';
    send.title = 'Open this job in Chrome with its own ChatGPT chat';
    send.addEventListener('click', async event => {
      event.stopPropagation();
      send.disabled = true;send.prepend(spinner());
      if (!(await sendJob(link))) {send.disabled = false;send.querySelector('.job-spinner')?.remove();}
    });
    return send;
  }
  // Sends a job link to the linked browser. Resolves true when sent. Buttons and drops share it.
  async function sendJob(link) {
    const active = token, profile = currentProfile;
    try {
      const connectionId = $('extension-target').value;
      if (!connectionId) throw new Error('Link a browser first: pair it with the code at the top.');
      let style = {};
      try {style = JSON.parse(localStorage.getItem(`style:${profile.id}:${profile.templateId || 'classic'}`) || '{}');} catch (_) { /* use defaults */ }
      await window.api.extensionAssign({profileId:profile.id,url:link,connectionId,style});
      if (active !== token) return true;
      $('extension-dispatch-status').textContent = `Sent ${jobName({url:link})}. Chrome opens it in its own window.`;
      await refreshConnections();
      return true;
    } catch (error) {if (active === token) $('extension-dispatch-status').textContent = error.message;return false;}
  }
  // Small Atlassian-style buttons: blue for the main step, subtle grey for the rest.
  const BUTTONS = '[&_.btn]:h-7 [&_.btn]:overflow-hidden [&_.btn]:rounded-md [&_.btn]:border-0 [&_.btn]:px-2.5 [&_.btn]:text-xs [&_.btn]:font-semibold [&_.btn-ghost]:bg-jr-neutral [&_.btn-ghost]:text-jr-subtle [&_.btn-ghost:hover]:bg-jr-neutral-hover [&_.btn-primary]:bg-jr-brand [&_.btn-primary]:text-jr-on-brand [&_.btn-primary:hover]:bg-jr-brand-hover';
  // One card per saved job. The board shows only what you need to scan it; the full story is
  // in the job's details panel, which a click on the card opens.
  // The job link a card was made from, short (no https://, www. or trailing slash) with the whole
  // address on hover. A click opens it in your default browser, never inside the app, and does
  // not open the card's details.
  function jobLinkButton(link) {
    const shown = String(link).replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
    const button = el('button', 'job-card-link block w-full min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[11px] text-jr-subtlest hover:text-accent hover:underline', shown);
    button.type = 'button';button.title = `${link}\nClick to open it in your browser.`;
    button.setAttribute('aria-label', `Open the job link ${link}`);
    button.addEventListener('pointerdown', event => event.stopPropagation());
    button.addEventListener('click', async event => {
      event.stopPropagation();
      const opened = window.api && window.api.openProcessJobLink ? await window.api.openProcessJobLink(link).catch(error => ({error:error.message})) : {error:'Opening links is not available here.'};
      if (opened && opened.error) $('extension-dispatch-status').textContent = `Could not open the link: ${opened.error}`;
    });
    return button;
  }
  function jobCard(link, job) {
    const identity = jobIdentity(job, link);
    const open = job && isOpen(job);
    const lanes = lane(job);
    const [stateText] = job ? jobState(job) : ['Not sent yet', 'idle'];
    const row = el('article', `${CARD_CLASS[lanes]} ${STRIPE[lozengeKind(job)]}`);row.dataset.url = link;
    row.dataset.stage = String(job && open ? STAGES_DONE[job.status] || 0 : 0);
    // What it is doing, in full, for scripts; people read it in the details panel.
    row.dataset.state = stateText;
    if (job) row.dataset.job = job.id;
    // Head: the site's icon, the role in bold, the company; the menu shows when you point at it
    const head = el('div', 'job-card-top flex items-start gap-2.5');
    const names = el('div', 'job-card-names flex min-w-0 flex-1 flex-col gap-0.5 pt-px');
    const title = el('strong', 'job-card-title line-clamp-2 min-h-10 text-[14px] font-semibold leading-5 text-jr-text decoration-jr-subtlest decoration-1 underline-offset-[3px] [overflow-wrap:anywhere] group-[.is-clickable:hover]/card:underline', identity.title || 'Untitled job');
    if (!identity.title) title.classList.add('!font-medium', '!text-jr-subtlest');
    const system = siteOf(link).name;
    const who = el('span', 'flex min-w-0 items-center gap-1 text-xs text-jr-subtle');
    who.append(job && job.needsCompany && window.api && window.api.extensionSetCompany
      ? companyEditor(job, identity.company)
      : el('span', 'job-card-company min-w-0 truncate', identity.company || identity.host || '—'));
    if (system) who.append(el('span', 'job-card-site shrink-0 text-jr-subtlest', `· ${system}`));
    names.append(title, who, jobLinkButton(link));
    const tools = el('div', 'job-row-tools -mr-1 -mt-0.5 flex flex-none justify-end opacity-0 transition-opacity focus-within:opacity-100 group-hover/card:opacity-100 has-[[aria-expanded=true]]:opacity-100 [&_.btn]:h-7 [&_.btn]:min-w-7 [&_.btn]:rounded-md [&_.btn]:border-0 [&_.btn]:bg-transparent [&_.btn]:px-1.5 [&_.btn]:text-jr-subtle [&_.btn:hover]:bg-jr-neutral-hover');
    if (open && window.api && window.api.extensionCommand) tools.append(jobMenu(job));
    else if (saveLinks) {
      const remove = el('button', 'btn btn-ghost btn-sm ext-link-remove text-[15px] leading-none', '×');remove.type = 'button';
      remove.title = 'Remove this link';remove.setAttribute('aria-label', `Remove ${link}`);
      remove.addEventListener('click', event => {event.stopPropagation();return keepOnly(workflow.normalizeJobLinks(currentProfile.extensionJobLinks).filter(other => other !== link), 'Link removed.');});
      tools.append(remove);
    }
    head.append(avatar(identity), names, tools);
    // Status: one lozenge, and how far it got
    const meta = el('div', 'job-card-meta flex h-5 min-w-0 items-center gap-2.5');
    meta.append(pill(lozengeKind(job)));
    const word = stopWord(job);
    if (word) meta.append(stopBadge(job, word));
    if (job && (open || !failed(job))) meta.append(progressBar(job));
    // Foot: when it last changed on the left, the next steps on the right
    const foot = el('div', 'job-card-foot flex h-8 flex-nowrap items-center justify-between gap-x-2 overflow-hidden');
    const changed = lastChange(job);
    foot.append(el('span', 'job-card-updated min-w-0 shrink truncate whitespace-nowrap text-[11px] text-jr-subtlest', changed ? ago(changed) : ''));
    const actions = el('div', `job-card-actions ml-auto flex min-w-0 max-w-full flex-nowrap justify-end gap-1.5 [&_.btn]:min-w-0 [&_.btn]:flex-none ${BUTTONS}`);
    let steps = 0;
    if (open && window.api && window.api.extensionCommand) {
      const queued = (job.commands || []).map(command => command.action);
      // Working on its own, with no step of yours left to press: the circle stands in for them.
      if (lanes === 'busy' && !availableSteps(job).some(action => !queued.includes(action))) {actions.append(workingChip(job));steps++;}
      if (running(job)) {actions.append(commandButton(job, 'stop', false, cardLabel('stop')));steps++;}
      availableSteps(job).forEach((action, index) => {actions.append(action === 'review' ? reviewButton(job) : commandButton(job, action, index === 0, cardLabel(action)));steps++;});
    } else if (window.api && window.api.extensionAssign) {actions.append(sendButton(link, job));steps++;}
    actions.addEventListener('click', event => event.stopPropagation());
    foot.append(actions);
    row.append(head, meta, ...(job && open && job.needsPassword && window.api && window.api.extensionSetSitePassword ? [passwordAsk(job)] : []), foot);
    if (!changed && !steps) foot.hidden = true;
    // Drag a card to another column (see moveRule); a plain click opens its details.
    row.addEventListener('pointerdown', event => startCardDrag(event, row, link, job));
    // The card's tooltip says what it is doing in a few words; a click opens its details.
    row.title = job ? clickHint(job) : 'Not sent yet';
    if (job) {
      row.classList.add('is-clickable');row.tabIndex = 0;
      row.setAttribute('aria-label', `${identity.title || 'Job'}${identity.company ? ' at ' + identity.company : ''}: ${headline(job)}. Open details.`);
      if (job.id === selectedJobId) markSelected(row);
      if (job.id === detailsJobId) row.classList.add('is-active');
      row.addEventListener('click', event => {if (!suppressClick && !event.target.closest('button, a, input, select, textarea, details')) activate(job);});
      row.addEventListener('keydown', event => {if ((event.key === 'Enter' || event.key === ' ') && event.target === row) {event.preventDefault();activate(job);}});
    }
    return stamp(row);
  }
  // ---------- Drag a card to another column ----------
  // A drop does what the matching button does, with the same questions first. Which moves make
  // sense, and why the others do not:
  const NAMES = Object.fromEntries(COLUMNS);
  function moveRule(from, to, link, job) {
    if (from === to) return {self:true};
    const linked = () => !!($('extension-target') && $('extension-target').value);
    if (to === 'waiting') return {reason:'Jobs move to Waiting on You by themselves, when they need you.'};
    if (from === 'todo') {
      if (to !== 'progress') return {reason:'It was never sent. Drag it to In Progress first.'};
      return linked() ? {action:'send', label:'Send to Chrome'} : {reason:'Link a browser first: pair it with the code at the top.'};
    }
    if (from === 'progress' || from === 'waiting') {
      if (to === 'done') return {action:'complete', label:'Complete'};
      if (to === 'failed') return {action:'fail', label:'Move to Failed'};
      if (to === 'todo') return {action:'reset', label:'Start over'};
      return {reason:'Do what it is waiting for (open its details); it moves on by itself.'};
    }
    // Done or Failed
    if (to === 'progress') return linked() ? {action:'send', label:'Send again'} : {reason:'Link a browser first: pair it with the code at the top.'};
    if (to === 'todo') return {reason:'An ended application stays on record. Drag it to In Progress to send it again.'};
    return {reason:'An ended application keeps its outcome.'};
  }
  async function runMove(rule, link, job) {
    if (rule.action === 'send') return sendJob(link);
    if (rule.action === 'reset') return startOver(job);
    return runCommand(job, rule.action);
  }
  let drag = null, suppressClick = false;
  const DRAG_START = 6;
  const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)', GLIDE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
  function startCardDrag(event, card, link, given) {
    if (event.button !== 0 || viewMode() !== 'board' || event.target.closest('button, a, input, select, textarea, details')) return;
    const from = card.closest('[data-column]')?.dataset.column;
    if (!from) return;
    const job = latest(given);
    drag = {card, link, job, from, startX:event.clientX, startY:event.clientY, started:false, over:null};
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragCancel);
  }
  function beginDrag() {
    const {card} = drag, rect = card.getBoundingClientRect();
    drag.rect = rect;drag.offsetX = drag.startX - rect.left;drag.offsetY = drag.startY - rect.top;
    // The card lifts: an upright copy follows the pointer, and a dashed outline keeps its place.
    const ghost = card.cloneNode(true);
    ghost.classList.add('job-drag-ghost');ghost.classList.remove('is-arrived', 'is-active', 'is-selected');
    Object.assign(ghost.style, {left:`${rect.left}px`, top:`${rect.top}px`, width:`${rect.width}px`, height:`${rect.height}px`});
    document.body.append(ghost);
    // It lifts over a short moment, then follows the pointer exactly.
    drag.dx = 0;drag.dy = 0;drag.lift = 1;
    ghost.style.transition = `transform 180ms ${GLIDE}`;
    setTimeout(() => {if (drag && drag.ghost === ghost) ghost.style.transition = 'none';}, 190);
    const hint = el('div', 'job-drag-hint');document.body.append(hint);
    drag.ghost = ghost;drag.hint = hint;
    placeGhost();
    card.classList.add('is-drag-source');
    document.body.classList.add('is-dragging-card');
    // Every column says whether this card may go there.
    document.querySelectorAll('#extension-job-list .ext-column[data-column]').forEach(column => {
      const rule = moveRule(drag.from, column.dataset.column, drag.link, drag.job);
      column.dataset.drop = rule.self ? 'self' : rule.action ? 'ok' : 'no';
    });
  }
  // Where the lifted copy is: moved with the pointer, upright, a little larger.
  function placeGhost() {
    drag.ghost.style.transform = `translate(${drag.dx}px, ${drag.dy}px) scale(${1 + 0.03 * drag.lift})`;
  }
  function columnAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    return hit && hit.closest ? hit.closest('#extension-job-list .ext-column[data-column]') : null;
  }
  function onDragMove(event) {
    if (!drag) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_START) return;
      drag.started = true;beginDrag();
    }
    event.preventDefault();
    drag.dx = event.clientX - drag.startX;drag.dy = event.clientY - drag.startY;
    placeGhost();
    const column = columnAt(event.clientX, event.clientY);
    if (column !== drag.over) {
      drag.over?.classList.remove('is-drop-hover');
      drag.over = column;column?.classList.add('is-drop-hover');
    }
    const rule = column ? moveRule(drag.from, column.dataset.column, drag.link, drag.job) : null;
    const hint = drag.hint;
    hint.textContent = !rule ? '' : rule.self ? 'Drop to keep it here' : rule.action ? `Drop to ${rule.label}` : rule.reason;
    hint.dataset.tone = !rule || rule.self ? 'quiet' : rule.action ? 'ok' : 'no';
    hint.hidden = !rule;
    Object.assign(hint.style, {left:`${event.clientX + 16}px`, top:`${event.clientY + 18}px`});
  }
  function finishDrag() {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragCancel);
    document.body.classList.remove('is-dragging-card');
    document.querySelectorAll('#extension-job-list .ext-column[data-drop]').forEach(column => {delete column.dataset.drop;column.classList.remove('is-drop-hover');});
    drag?.hint?.remove();
  }
  // Springs the copy back to where the card was, then shows the card again.
  function returnGhost(state, refused) {
    const {ghost, card} = state;
    const go = () => {
      ghost.style.transition = `transform 420ms ${SPRING}, box-shadow 420ms`;
      ghost.style.transform = 'translate(0, 0) scale(1)';
      setTimeout(() => {ghost.remove();card.classList.remove('is-drag-source');}, 430);
    };
    if (refused) {ghost.classList.add('is-refused');setTimeout(go, 300);} else go();
  }
  async function onDragEnd(event) {
    const state = drag;
    if (!state) return;
    finishDrag();
    drag = null;
    if (!state.started) return;
    // The click that ends a drag does not also open the card.
    suppressClick = true;setTimeout(() => {suppressClick = false;}, 0);
    const column = columnAt(event.clientX, event.clientY);
    const rule = column ? moveRule(state.from, column.dataset.column, state.link, state.job) : null;
    if (!rule || rule.self) {returnGhost(state, false);renderJobs(shownLinks);return;}
    if (!rule.action) {
      $('extension-dispatch-status').textContent = rule.reason;
      returnGhost(state, true);renderJobs(shownLinks);return;
    }
    // Allowed: the copy flies into its new column and fades; the card follows once it is done.
    const area = column.querySelector('.ext-column-cards') || column, box = area.getBoundingClientRect();
    const tx = box.left + 8 - state.rect.left, ty = box.top + 8 - state.rect.top;
    state.ghost.style.transition = `transform 320ms ${GLIDE}, opacity 320ms ease-out`;
    state.ghost.style.transform = `translate(${tx}px, ${ty}px) scale(0.96)`;
    state.ghost.style.opacity = '0';
    setTimeout(() => state.ghost.remove(), 330);
    const done = await runMove(rule, state.link, state.job);
    state.card.classList.remove('is-drag-source');
    // Cancelled or failed: the card wiggles where it stayed.
    if (!done) {state.card.classList.add('is-bounced');setTimeout(() => state.card.classList.remove('is-bounced'), 500);}
    renderJobs(shownLinks);
  }
  function onDragCancel() {
    const state = drag;
    finishDrag();drag = null;
    if (state && state.started) {returnGhost(state, false);renderJobs(shownLinks);}
  }
  // A click on a job: one open in Chrome comes to the front there; an ended one (no window)
  // opens its details. Details of an open job are in its menu.
  const activate = given => {const job = latest(given);return isOpen(job) && window.api && window.api.extensionCommand ? showInChrome(job) : openDetails(job.id);};
  const clickHint = job => isOpen(job) ? `${headline(job)}: click to show it in Chrome` : `${headline(job)}: click for details`;
  // The card whose job you brought to the front in Chrome.
  function markSelected(card) {
    card.classList.add('is-selected');card.setAttribute('aria-current', 'true');
    if (!card.querySelector('.job-card-selected')) card.querySelector('.job-card-names')?.append(el('span', 'job-card-selected hidden', 'In front'));
  }
  async function showInChrome(job) {
    const active = token;
    selectedJobId = job.id;
    document.querySelectorAll('#extension-job-list .is-selected[data-job]').forEach(other => {other.classList.remove('is-selected');other.removeAttribute('aria-current');other.querySelector('.job-card-selected')?.remove();});
    document.querySelectorAll(`#extension-job-list [data-job="${CSS.escape(job.id)}"]`).forEach(markSelected);
    try {await window.api.extensionCommand({profileId:currentProfile.id,jobId:job.id,action:'focus'});if (active === token) $('extension-dispatch-status').textContent = `Showing ${jobName(job)} in Chrome.`;}
    catch (error) {if (active === token && !/already waiting/.test(error.message)) $('extension-dispatch-status').textContent = error.message;}
  }
  // ---------- The job's details panel ----------
  // Slides in from the right over the board: what the job is doing (a headline, then the full
  // message), its six stages, the last step's result, its history, and every step you can take.
  // It follows the job live while open.
  function openDetails(id) {
    const panel = $('job-details');
    if (!panel) return;
    detailsJobId = id;
    document.querySelectorAll('#extension-job-list .is-active[data-job]').forEach(card => card.classList.remove('is-active'));
    document.querySelectorAll(`#extension-job-list [data-job="${CSS.escape(id)}"]`).forEach(card => card.classList.add('is-active'));
    const wasHidden = panel.classList.contains('hidden');
    renderDetails();
    panel.classList.remove('hidden');
    if (wasHidden) {$('job-details-body').scrollTop = 0;$('job-details-close')?.focus?.();}
  }
  function closeDetails() {
    const id = detailsJobId;
    detailsJobId = null;
    $('job-details')?.classList?.add('hidden');
    if (!document.querySelectorAll) return;
    document.querySelectorAll('#extension-job-list .is-active[data-job]').forEach(card => card.classList.remove('is-active'));
    if (id) document.querySelector(`#extension-job-list [data-job="${CSS.escape(id)}"]`)?.focus?.();
  }
  // ---------- What went out: a job's resume, answers and confirmation ----------
  // Read from the app when the panel opens and again when the job's record changes. The picture
  // is shown through a blob: link, so the panel's print (its HTML) stays small.
  const records = new Map(), loadingRecords = new Set();
  function recordOf(job) {
    const key = `${job.record ? job.record.at : 0}|${job.exported ? 1 : 0}`, held = records.get(job.id);
    if ((!held || held.key !== key) && !loadingRecords.has(job.id) && window.api && window.api.extensionJobRecord) {
      loadingRecords.add(job.id);
      window.api.extensionJobRecord(job.id).then(async data => {
        let picture = '';
        // Decoded here: the page's policy lets fetch() reach only the app's own files, not data: links.
        if (data && data.screenshot) {
          try {
            const [, type, base64] = /^data:([^;,]+);base64,(.*)$/s.exec(data.screenshot) || [];
            if (base64) picture = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], {type}));
          } catch (_) {picture = '';}
        }
        if (held && held.picture) URL.revokeObjectURL(held.picture);
        records.set(job.id, {key, data:{...data, screenshot:null}, picture});
      }).catch(() => records.set(job.id, {key, data:null, picture:''}))
        .finally(() => {loadingRecords.delete(job.id);if (detailsJobId === job.id) renderDetails();});
    }
    return held || null;
  }
  function openJobFile(job, which) {
    window.api.extensionOpenJobFile({jobId:job.id, which}).catch(error => {const status = $('extension-dispatch-status');if (status) status.textContent = String(error && error.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');});
  }
  function recordSection(job) {
    if (!job.exported && !job.record) return null;
    const held = recordOf(job), data = held && held.data;
    const box = el('div', 'job-record flex flex-col gap-4');
    if (!held) {box.append(el('p', 'm-0 text-[13px] text-muted', 'Loading…'));return detailsSection('Application', box);}
    // The resume that was sent with it.
    if (data && data.resume) {
      const row = el('div', 'flex flex-wrap items-center gap-1.5');
      row.append(el('span', 'mr-1 text-[13px] font-semibold text-ink', 'Resume'));
      for (const [which, label] of [['pdf', 'Open PDF'], ['docx', 'Open DOCX'], ['folder', 'Show folder']]) {
        if (!data.resume[which]) continue;
        const button = el('button', 'btn btn-ghost btn-sm', label);button.type = 'button';button.dataset.action = `open-${which}`;
        button.addEventListener('click', () => openJobFile(job, which));
        row.append(button);
      }
      box.append(row);
    }
    // The site's confirmation, as it looked.
    if (held.picture) {
      const figure = el('figure', 'm-0');
      const shot = el('img', 'block w-full cursor-zoom-in rounded-lg border border-line');
      shot.src = held.picture;shot.alt = 'The confirmation page after submitting';shot.title = 'Open the full picture';
      shot.addEventListener('click', () => openJobFile(job, 'screenshot'));
      figure.append(shot);
      if (data.screenshotAt) figure.append(el('figcaption', 'mt-1 text-xs text-muted', `Confirmation · ${ago(data.screenshotAt)}`));
      box.append(figure);
    }
    // Each page's questions and what was filled in.
    const pages = (data && data.pages) || [];
    if (pages.length) {
      const list = el('div', 'flex flex-col gap-2');
      for (const page of [...pages].sort((a, b) => a.n - b.n)) {
        const fold = el('details', 'rounded-xl border border-line bg-sunken');
        if (pages.length === 1) fold.open = true;
        const head = el('summary', 'cursor-pointer px-3 py-2 text-[13px] font-semibold text-ink', `Page ${page.n}${page.title ? ` · ${page.title}` : ''} · ${page.fields.length} answer${page.fields.length === 1 ? '' : 's'}`);
        head.title = page.url || '';
        const rows = el('dl', 'm-0 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1.5 border-t border-line px-3 py-2.5 text-[13px]');
        for (const field of page.fields) {
          rows.append(el('dt', 'm-0 text-muted [overflow-wrap:anywhere]', field.label), el('dd', 'm-0 text-ink whitespace-pre-wrap [overflow-wrap:anywhere]', field.value || '—'));
        }
        fold.append(head, rows);
        list.append(fold);
      }
      box.append(list);
    }
    if (box.childElementCount === 0) box.append(el('p', 'm-0 text-[13px] text-muted', 'Nothing was recorded for this job (it was applied to before this was kept).'));
    return detailsSection('Application', box);
  }
  function detailsSection(title, ...nodes) {
    const box = el('section', 'job-details-section mt-6 first:mt-0');
    box.append(el('h3', 'mb-2 mt-0 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted', title), ...nodes);
    return box;
  }
  function renderDetails() {
    if (!detailsJobId || !$('job-details')) return;
    const job = liveState && liveState.jobs.find(item => item.id === detailsJobId);
    if (!job) {closeDetails();return;}
    const identity = jobIdentity(job, job.url), open = isOpen(job);
    patchOne($('job-details-icon'), avatar(identity, 'lg'));
    $('job-details-title').textContent = identity.title || 'Untitled job';
    // Left alone while you are typing a company in: only a change to what it says redraws it.
    patchOne($('job-details-company'), open && window.api && window.api.extensionSetCompany ? companyEditor(job, identity.company)
      : el('span', 'job-card-company text-sm text-muted', identity.company || '—'));
    const host = $('job-details-host'), system = siteOf(job.url);
    host.textContent = [identity.host || job.url, system.name && `${system.name} · ${system.rank <= 20 ? 'one-page form' : system.rank >= 80 ? 'multi-page form' : 'form'}`].filter(Boolean).join(' · ');host.title = job.url;
    const body = $('job-details-body'), scroll = body.scrollTop;
    // Now: the lozenge, a headline, the full message, and when it changed
    const now = el('div', 'job-details-now rounded-xl border border-line bg-sunken p-4');
    const said = headline(job), [detail] = jobState(job);
    now.append(pill(lozengeKind(job)), el('p', 'job-details-headline m-0 mt-2.5 text-[15px] font-semibold leading-snug text-ink', said));
    if (detail && detail !== said) now.append(el('p', 'job-card-state m-0 mt-1.5 text-[13px] leading-relaxed text-muted [overflow-wrap:anywhere]', detail));
    const changed = lastChange(job);
    if (changed) now.append(el('p', 'm-0 mt-2.5 text-xs text-muted', `Updated ${ago(changed)}`));
    const sections = [detailsSection('Now', now)];
    // What went out with it: the resume, each page's answers, the confirmation picture.
    const record = recordSection(job);
    if (record) sections.push(record);
    // The last step you started, and how it went
    if (job.lastCommand) {
      const last = el('p', job.lastCommand.ok ? 'job-last-command m-0 text-[13px] leading-relaxed text-ink [overflow-wrap:anywhere]' : 'job-last-command is-error m-0 text-[13px] leading-relaxed text-lz-danger [overflow-wrap:anywhere]',
        `${COMMAND_LABELS[job.lastCommand.action] || job.lastCommand.action}: ${job.lastCommand.message}`);
      last.title = `Updated ${ago(job.lastCommand.at)}`;
      sections.push(detailsSection('Last step', last));
    }
    sections.push(detailsSection('Progress', stepList(job)));
    if ((job.steps || []).length) sections.push(detailsSection(`Steps · ${job.steps.length}`, flowList(job)));
    if ((job.events || []).length) sections.push(detailsSection(`History · ${job.events.length}`, historyList(job)));
    // Nothing it says has changed: the panel on screen is already right, and redrawing it would
    // only take away the hover and the place you had scrolled to.
    const bodyPrint = printOf(sections);
    if (body.dataset.print !== bodyPrint) {
      body.replaceChildren(...sections);
      body.scrollTop = scroll;
      body.dataset.print = bodyPrint;
    }
    // Every step you can take: ending it on the left, going on with it on the right
    const footer = $('job-details-actions');
    const left = el('div', `flex flex-wrap gap-1.5 ${BUTTONS}`), right = el('div', `ml-auto flex flex-wrap justify-end gap-1.5 ${BUTTONS}`);
    if (open && window.api && window.api.extensionCommand) {
      const reset = el('button', 'btn btn-ghost btn-sm', 'Start over');reset.type = 'button';reset.dataset.action = 'reset';reset.title = 'Stop this job, close its Chrome tabs, clear its progress, and put it back in To do';
      reset.addEventListener('click', () => startOver(job));
      left.append(commandButton(job, 'complete', false), commandButton(job, 'fail', false), reset);
      const show = el('button', 'btn btn-ghost btn-sm', 'Show in Chrome');show.type = 'button';show.dataset.action = 'focus';show.title = "Bring this job's window to the front in Chrome";
      show.addEventListener('click', () => showInChrome(job));
      right.append(show, ...availableSteps(job).map((action, index) => action === 'review' ? reviewButton(job) : commandButton(job, action, index === 0)));
    } else if (window.api && window.api.extensionAssign) right.append(sendButton(job.url, job));
    const footerPrint = printOf([left, right]);
    if (footer.dataset.print !== footerPrint) {footer.replaceChildren(left, right);footer.dataset.print = footerPrint;}
  }
  // ---------- Site priority ----------
  // Which application system a job link uses, and how easy its form is: one-page forms first
  // (Greenhouse, Ashby, Lever, then the other one-page systems), unknown sites in the middle,
  // multi-page forms last (Workday and ADP at the very end).
  const SITES = [
    [/(^|\.)greenhouse\.io$/, 'Greenhouse', 1], [/(^|\.)ashbyhq\.com$/, 'Ashby', 2], [/(^|\.)lever\.co$/, 'Lever', 3],
    [/(^|\.)workable\.com$/, 'Workable', 4], [/(^|\.)smartrecruiters\.com$/, 'SmartRecruiters', 5], [/(^|\.)bamboohr\.com$/, 'BambooHR', 6],
    [/(^|\.)recruitee\.com$/, 'Recruitee', 7], [/(^|\.)breezy\.hr$/, 'Breezy', 8], [/(^|\.)applytojob\.com$/, 'JazzHR', 9],
    [/(^|\.)teamtailor\.com$/, 'Teamtailor', 10], [/(^|\.)rippling\.com$/, 'Rippling', 11], [/(^|\.)jobvite\.com$/, 'Jobvite', 12],
    [/(^|\.)paylocity\.com$/, 'Paylocity', 40],
    [/(^|\.)icims\.com$/, 'iCIMS', 80], [/(^|\.)(ultipro|ukg)\.com$/, 'UKG', 82], [/(^|\.)taleo\.net$/, 'Taleo', 85],
    [/(^|\.)successfactors\.(com|eu)$|^jobs\.sap\.com$/, 'SuccessFactors', 85], [/(^|\.)oraclecloud\.com$/, 'Oracle', 88],
    [/(^|\.)dayforcehcm\.com$/, 'Dayforce', 88], [/(^|\.)adp\.com$/, 'ADP', 95], [/(^|\.)(myworkdayjobs|myworkdaysite|workday)\.com$/, 'Workday', 100],
  ];
  const UNKNOWN_SITE_RANK = 50;
  function siteOf(link) {
    let url;try {url = new URL(link);} catch (_) {return {name:'', rank:UNKNOWN_SITE_RANK};}
    const host = url.hostname.replace(/^www\./, '');
    const found = SITES.find(([pattern]) => pattern.test(host));
    if (found) return {name:found[1], rank:found[2]};
    // A company careers page with a Greenhouse form embedded in it.
    if (url.searchParams.has('gh_jid')) return {name:'Greenhouse', rank:1};
    return {name:'', rank:UNKNOWN_SITE_RANK};
  }
  // How To do orders its jobs: easiest site first (the default), or the order they were added.
  // The other columns always keep the order added.
  const SORT_KEY = 'boardSort';
  const sortMode = () => {try {return localStorage.getItem(SORT_KEY) === 'added' ? 'added' : 'site';} catch (_) {return 'site';}};
  // Where a saved job belongs.
  function lane(job) {
    if (!job) return 'unsent';
    if (!isOpen(job)) return 'done';
    if (pendingWork(job) && browserOnline(job)) return 'busy';
    const level = jobState(job)[1];
    return level === 'attention' ? 'attention' : level === 'busy' ? 'busy' : 'idle';
  }
  let shownLinks = [];
  // What a card's buttons act on: the job as the app last read it, not as it was when the card
  // was drawn. A card whose drawing has not changed is left on the board across refreshes, so
  // the job behind it may have moved on (its resume written, its company named) while the card
  // still says the same thing.
  const latest = job => (job && liveState && liveState.jobs.find(item => item.id === job.id)) || job;
  // The newest job sent for each link, looked up from an index made once per refresh rather
  // than by searching every job for every card.
  let sentIndex = null, sentIndexFor = null, sentIndexProfile = null;
  const sentJob = link => {
    if (!liveState || !currentProfile) return undefined;
    if (sentIndexFor !== liveState.jobs || sentIndexProfile !== currentProfile.id) {
      sentIndex = new Map();
      for (const job of liveState.jobs) if (job.profileId === currentProfile.id) sentIndex.set(job.url, job);
      sentIndexFor = liveState.jobs;sentIndexProfile = currentProfile.id;
    }
    return sentIndex.get(link);
  };
  // ---------- Job links: added or edited in a panel that opens on request ----------
  let editingLinks = false;
  function setLinksMode(edit) {
    editingLinks = edit;
    $('extension-links-editor').hidden = !edit;
    $('extension-links-edit').textContent = edit ? 'Close editor' : '+ Add links';
  }
  async function keepOnly(keep, done) {
    const active = token;
    try {
      await saveLinks(keep);
      if (active !== token) return;
      $('extension-job-links').value = keep.join('\n');
      renderJobs(keep);
      $('extension-links-status').textContent = done;
      if (!keep.length) setLinksMode(true);
    } catch (error) {if (active === token) $('extension-links-status').textContent = error.message || 'Could not save job links.';}
  }
  // Waiting for you to check its work: the resume ChatGPT wrote, or the filled form.
  const reviewing = job => isOpen(job) && !job.failure && (job.progress && job.progress.key === 'confirm-resume' || job.status === 'filled' && lane(job) === 'idle');
  // The board column a saved job sits in.
  function column(job) {
    if (!job) return 'todo';
    // Ended: done when it went through, failed when it did not (or its browser was unlinked).
    if (!isOpen(job)) return failed(job) || job.status === 'unlinked' ? 'failed' : 'done';
    const where = lane(job);
    return reviewing(job) || where === 'attention' ? 'waiting' : 'progress';
  }
  // ---------- Board motion ----------
  // The board is drawn afresh on every refresh. Each card's place is remembered, so a card that
  // moved glides from where it was to where it is now ("FLIP"), and a card that reached a new
  // column or a further stage glows once. Nothing moves on the first drawing or when the system
  // asks for reduced motion.
  let animateNext = false;
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function rememberPlaces(list) {
    const places = new Map();
    // A card still gliding is measured where it is going, not where it is mid-way.
    list.querySelectorAll('.job-card[data-url]').forEach(card => card.getAnimations?.().forEach(motion => motion.finish()));
    list.querySelectorAll('.job-card[data-url]').forEach(card => places.set(card.dataset.url, {rect:card.getBoundingClientRect(), column:card.closest('[data-column]')?.dataset.column, stage:Number(card.dataset.stage) || 0}));
    return places;
  }
  const MOVE_MS = 560;
  // Where it glows once - a card that reached a further stage, or arrived in a new column. The
  // marker comes off as soon as the animation has played (the card itself is left in place on
  // the refreshes that follow), so nothing glows twice.
  const GLOW_MS = 1100;
  const glow = card => {card.classList.add('is-arrived');setTimeout(() => card.classList.remove('is-arrived'), GLOW_MS);};
  // Copies flying between columns right now, cleared when the board is drawn again.
  const flying = new Set();
  const clearFlights = () => {flying.forEach(ghost => ghost.remove());flying.clear();};
  // A card is clipped by its own column, so a card that changed column cannot be seen crossing
  // the board. A copy on top of the page makes the move (as dragging one does): it lifts out of
  // the old column, arcs across and sets down where the card now is, which stays invisible until
  // then. Without this the card only blinks out of one column and into another.
  function flyCard(card, from) {
    const to = card.getBoundingClientRect();
    const dx = to.left - from.left, dy = to.top - from.top;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
    const ghost = card.cloneNode(true);
    ghost.classList.add('job-move-ghost');ghost.classList.remove('is-arrived', 'is-moved', 'is-flying', 'is-selected', 'is-active');
    ghost.querySelector('.job-moved-tag')?.remove();
    ghost.style.cssText = `position:fixed;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;margin:0`;
    document.body.append(ghost);flying.add(ghost);
    card.classList.add('is-flying');
    const lift = Math.min(28, Math.max(10, Math.abs(dx) / 12));
    const flight = ghost.animate([
      {transform:'none'},
      {transform:`translate(${dx / 2}px, ${dy / 2 - lift}px) scale(1.05)`, offset:0.55},
      {transform:`translate(${dx}px, ${dy}px) scale(1)`},
    ], {duration:MOVE_MS, easing:GLIDE});
    const land = () => {flying.delete(ghost);ghost.remove();card.classList.remove('is-flying');};
    flight.finished.then(land, land);
  }
  // Where it landed: the card keeps a ring in its new column's colour for a moment, that column
  // lights up, and a small label on the card names it ("→ Done").
  function markArrival(card, to) {
    card.closest('[data-column]')?.classList.add('is-receiving');
    const tag = el('span', 'job-moved-tag', `→ ${NAMES[to] || to}`);
    card.append(tag);
    setTimeout(() => {card.classList.add('is-moved');setTimeout(() => card.classList.remove('is-moved'), 1200);}, MOVE_MS);
    setTimeout(() => {tag.remove();card.closest('[data-column]')?.classList.remove('is-receiving');}, MOVE_MS + 1600);
  }
  // A card that landed deep in a scrolling column is scrolled into view first, so the flight
  // ends somewhere you can see.
  function reveal(card) {
    const area = card.closest('.ext-column-cards');
    if (!area || !area.getBoundingClientRect || !card.getBoundingClientRect) return;
    const box = card.getBoundingClientRect(), room = area.getBoundingClientRect();
    if (box.top < room.top + 6) area.scrollTop -= room.top + 6 - box.top;
    else if (box.bottom > room.bottom - 6) area.scrollTop += box.bottom - room.bottom + 6;
  }
  // Brings the board on screen up to date without drawing it again: the column headings and
  // cards whose fingerprint changed are swapped in where they stand, and every other card -
  // including the one under your pointer - is left exactly as it is. False when a card was
  // added, removed, reordered or moved to another column: that is drawn afresh, so the cards
  // glide to their new places and the one that arrived is shown arriving.
  function patchBoard(live, fresh) {
    const columnsOf = board => [...board.children].filter(node => node.dataset && node.dataset.column);
    const liveColumns = columnsOf(live), freshColumns = columnsOf(fresh);
    if (liveColumns.length !== freshColumns.length) return false;
    // Nothing is touched until every column is known to line up.
    const swaps = [], labels = [];
    for (let index = 0; index < liveColumns.length; index++) {
      const box = liveColumns[index], next = freshColumns[index];
      if (box.dataset.column !== next.dataset.column) return false;
      const head = box.querySelector('.ext-column-head'), freshHead = next.querySelector('.ext-column-head');
      const area = box.querySelector('.ext-column-cards'), freshArea = next.querySelector('.ext-column-cards');
      if (!head || !freshHead || !area || !freshArea) return false;
      const cards = [...area.children], freshCards = [...freshArea.children];
      const urlOf = node => (node.dataset && node.dataset.url) || '';
      if (cards.length !== freshCards.length || cards.some((card, place) => urlOf(card) !== urlOf(freshCards[place]))) return false;
      if (head.dataset.print !== freshHead.dataset.print) swaps.push([head, freshHead]);
      cards.forEach((card, place) => {
        const replacement = freshCards[place];
        if (card.dataset.print === replacement.dataset.print) return;
        // It reached a further stage without leaving its column: it still glows once, where it stands.
        if (animateNext && !calm() && (Number(replacement.dataset.stage) || 0) > (Number(card.dataset.stage) || 0)) glow(replacement);
        swaps.push([card, replacement]);
      });
      if (box.getAttribute('aria-label') !== next.getAttribute('aria-label')) labels.push([box, next.getAttribute('aria-label')]);
    }
    swaps.forEach(([old, replacement]) => old.replaceWith(replacement));
    labels.forEach(([box, label]) => box.setAttribute('aria-label', label));
    return true;
  }
  function animateBoard(list, before) {
    if (!animateNext || calm() || typeof Element === 'undefined' || !Element.prototype.animate) return;
    const cards = [...list.querySelectorAll('.job-card[data-url]')];
    const columnOf = card => card.closest('[data-column]')?.dataset.column;
    const changed = card => {const was = before.get(card.dataset.url), to = columnOf(card);return !!(was && was.column && to && was.column !== to);};
    // Every card that changed column is brought into view before anything is measured: scrolling
    // moves its neighbours too, and they should glide from where they were, not jump.
    cards.filter(changed).forEach(reveal);
    cards.forEach(card => {
      const was = before.get(card.dataset.url);
      const columnNow = columnOf(card);
      if (!was) {
        // A job just added: it fades in where it belongs.
        card.animate([{opacity:0, transform:'translateY(8px) scale(0.98)'}, {opacity:1, transform:'none'}], {duration:260, easing:GLIDE});
        return;
      }
      const moved = changed(card);
      if (moved) flyCard(card, was.rect);
      else {
        const now = card.getBoundingClientRect();
        const dx = was.rect.left - now.left, dy = was.rect.top - now.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) card.animate([{transform:`translate(${dx}px, ${dy}px)`}, {transform:'none'}], {duration:dx ? 480 : 260, easing:GLIDE});
      }
      if (moved || (Number(card.dataset.stage) || 0) > was.stage) glow(card);
      if (moved) markArrival(card, columnNow);
    });
  }
  // A card's menu opens upward when its column has no room for it below the card.
  function placeMenu(menu) {
    menu.classList.remove('is-up');
    const area = menu.closest('.ext-column-cards');
    if (!area || !menu.getBoundingClientRect) return;
    const box = menu.getBoundingClientRect(), room = area.getBoundingClientRect();
    if (box.bottom > room.bottom && box.top - room.top > box.height) menu.classList.add('is-up');
  }
  // The board fills the window's height below it (at least 60% of the window), and each column
  // scrolls its own cards. Re-measured when the window is resized.
  function fitBoard() {
    const list = $('extension-job-list');
    if (!list || !list.style || !list.getBoundingClientRect || typeof window.innerHeight !== 'number') return;
    if (!list.offsetParent) return;
    const top = list.getBoundingClientRect().top + window.scrollY;
    let height = Math.round(Math.min(window.innerHeight - 24, Math.max(window.innerHeight * 0.6, window.innerHeight - top - 24)));
    // On a narrower window the columns wrap onto two or three rows: each row keeps a usable
    // height (the page scrolls to the lower rows) rather than being squeezed into a strip.
    const board = list.querySelector('.ext-board');
    const columns = board && typeof getComputedStyle === 'function' ? getComputedStyle(board).gridTemplateColumns.split(' ').filter(Boolean).length : 6;
    const rows = Math.ceil(COLUMNS.length / Math.max(1, columns));
    if (rows > 1) height = Math.max(height, rows * Math.max(320, Math.round(window.innerHeight * 0.5)) + (rows - 1) * 12);
    list.style.setProperty('--board-h', `${Math.max(320, height)}px`);
  }
  // Each column's colour (the lozenge colours): its heading is tinted with it.
  const COLUMN_TONE = {
    todo: 'bg-lz-neutral-bg text-lz-neutral', progress: 'bg-lz-info-bg text-lz-info', waiting: 'bg-lz-warning-bg text-lz-warning',
    done: 'bg-lz-success-bg text-lz-success', failed: 'bg-lz-danger-bg text-lz-danger',
  };
  const COLUMN_DOT = {todo: 'bg-lz-neutral-solid', progress: 'bg-lz-info-solid', waiting: 'bg-lz-warning-solid', done: 'bg-lz-success-solid', failed: 'bg-lz-danger-solid'};
  // The same colour as a value, for the ring, label and glow a card arriving here is shown with.
  const COLUMN_SOLID = {todo: '--lz-neutral-solid', progress: '--lz-info-solid', waiting: '--lz-warning-solid', done: '--lz-success-solid', failed: '--lz-danger-solid'};
  // A column as on a Jira board: a flat grey well, its name in small capitals with the count
  // beside it on a band of the column's colour, and the cards stacked in it.
  function boardColumn([key, title], items) {
    // The column's whole top is its heading, in the column's colour, edge to edge.
    const box = el('section', 'ext-column flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-jr-column');box.dataset.column = key;
    box.style?.setProperty?.('--col-solid', `var(${COLUMN_SOLID[key]})`);
    box.setAttribute('aria-label', `${title}: ${items.length}`);
    const head = el('header', `ext-column-head flex min-h-[44px] min-w-0 flex-none items-center gap-2 border-b border-black/5 px-3.5 py-2.5 ${COLUMN_TONE[key]}`);
    head.append(el('span', `h-2 w-2 flex-none rounded-full ${COLUMN_DOT[key]}`),
      el('h3', 'm-0 min-w-0 truncate whitespace-nowrap text-xs font-bold uppercase tracking-[0.04em] text-current', title),
      el('span', 'ext-column-count ml-auto min-w-[22px] rounded-full bg-jr-card px-1.5 text-center text-[11px] font-bold tabular-nums text-current', String(items.length)));
    // To do's priority: easiest sites first (one-page forms such as Greenhouse, Ashby, Lever),
    // or the order added. One click switches; the choice is kept.
    if (key === 'todo') {
      const bySite = sortMode() === 'site';
      const sort = el('button', `ext-sort -my-1 -mr-1 flex flex-none cursor-pointer items-center gap-1 rounded-md border-0 px-1.5 py-1 text-[11px] font-semibold text-current hover:bg-jr-card ${bySite ? 'bg-jr-card' : 'bg-transparent'}`);
      sort.type = 'button';sort.dataset.sort = bySite ? 'site' : 'added';
      sort.append(el('span', 'text-[13px] leading-none', '⇅'), el('span', 'ext-sort-label', bySite ? 'Priority' : 'Added'));
      sort.title = bySite ? 'Sorted by site priority: one-page forms (Greenhouse, Ashby, Lever, ...) first, multi-page forms (Workday, ADP, ...) last. Click to sort by the order added.'
        : 'Sorted by the order added. Click to sort by site priority: one-page forms first.';
      sort.setAttribute('aria-pressed', String(bySite));
      sort.addEventListener('click', () => {try {localStorage.setItem(SORT_KEY, bySite ? 'added' : 'site');} catch (_) { /* not kept */ }renderJobs(shownLinks);});
      head.append(sort);
    }
    // Only the cards scroll; the column's heading stays put. A little padding keeps the cards'
    // shadows and a selected card's ring from being clipped.
    const cards = el('div', 'ext-column-cards flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2');
    if (items.length) cards.append(...items.map(([link, job]) => jobCard(link, job)));
    else cards.append(el('p', 'ext-column-empty m-0 px-2 py-4 text-center text-xs text-jr-subtlest', 'No jobs'));
    stamp(head);
    // Like Jira's "+ Create" at the foot of the first column: add job links.
    if (key === 'todo' && saveLinks) {
      const add = el('button', 'ext-column-add mx-2 mb-2 flex flex-none cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] font-medium text-jr-subtle hover:bg-jr-neutral-hover', '+ Add links');add.type = 'button';
      add.addEventListener('click', () => {setLinksMode(true);$('extension-job-links').focus?.();$('extension-links-editor').scrollIntoView?.({block:'nearest', behavior:'smooth'});});
      box.append(head, cards, add);
      return box;
    }
    box.append(head, cards);
    return box;
  }

  // ---------- Board or table ----------
  // The same jobs as cards in columns, or as one table grouped by the same states. Kept per viewer.
  const VIEW_KEY = 'boardView';
  const viewMode = () => {try {return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'board';} catch (_) {return 'board';}};
  function syncViewSwitch() {
    if (!document.querySelectorAll) return;
    document.querySelectorAll('.ext-view-option').forEach(option => option.setAttribute('aria-checked', String(option.dataset.view === viewMode())));
  }
  const TH = 'border-b border-line bg-elev px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.5px] text-muted';
  function jobRow(link, job) {
    const identity = jobIdentity(job, link), open = job && isOpen(job), lanes = lane(job);
    const row = el('tr', `job-row group/card border-b border-line transition-colors last:border-b-0 hover:bg-jr-card-hover [&.is-active]:bg-jr-selected [&.is-selected]:bg-jr-selected`);
    row.dataset.url = link;row.dataset.state = job ? jobState(job)[0] : 'Not sent yet';
    if (job) row.dataset.job = job.id;
    const cell = (className, ...nodes) => {const td = el('td', `px-3 py-2.5 align-middle ${className}`);td.append(...nodes);return td;};
    // Job: icon, role in bold, company
    const who = el('div', 'flex min-w-0 items-center gap-2.5');
    const names = el('div', 'flex min-w-0 flex-col');
    names.append(el('strong', `job-card-title truncate text-[13px] font-semibold ${identity.title ? 'text-jr-text' : 'font-medium text-jr-subtlest'}`, identity.title || 'Untitled job'),
      el('span', 'job-card-company truncate text-xs text-jr-subtle', identity.company || identity.host || '—'), jobLinkButton(link));
    who.append(avatar(identity), names);
    const first = cell(`border-l-[3px] border-solid ${STRIPE[lozengeKind(job)]} max-w-[360px]`, who);
    // Progress, site, when
    const progress = job && (open || !failed(job)) ? progressBar(job) : el('span', 'text-jr-subtlest', '—');
    const system = siteOf(link).name || identity.host || '';
    const changed = lastChange(job);
    // Steps, and the menu (or remove)
    const actions = el('div', `job-card-actions flex flex-nowrap items-center justify-end gap-1.5 ${BUTTONS}`);
    if (open && window.api && window.api.extensionCommand) {
      // The same turning circle as on a card, for a row working with no step of yours to press.
      const queued = (job.commands || []).map(command => command.action);
      if (lanes === 'busy' && !availableSteps(job).some(action => !queued.includes(action))) actions.append(workingChip(job));
      availableSteps(job).forEach((action, index) => actions.append(action === 'review' ? reviewButton(job) : commandButton(job, action, index === 0)));
    }
    else if (window.api && window.api.extensionAssign) actions.append(sendButton(link, job));
    const tools = el('div', 'job-row-tools flex flex-none [&_.btn]:h-7 [&_.btn]:min-w-7 [&_.btn]:rounded-md [&_.btn]:border-0 [&_.btn]:bg-transparent [&_.btn]:px-1.5 [&_.btn]:text-jr-subtle [&_.btn:hover]:bg-jr-neutral-hover');
    if (open && window.api && window.api.extensionCommand) tools.append(jobMenu(job));
    else if (saveLinks) {
      const remove = el('button', 'btn btn-ghost btn-sm ext-link-remove text-[15px] leading-none', '×');remove.type = 'button';
      remove.title = 'Remove this link';remove.setAttribute('aria-label', `Remove ${link}`);
      remove.addEventListener('click', event => {event.stopPropagation();return keepOnly(workflow.normalizeJobLinks(currentProfile.extensionJobLinks).filter(other => other !== link), 'Link removed.');});
      tools.append(remove);
    }
    const end = el('div', 'flex items-center justify-end gap-1');end.append(actions, tools);
    end.addEventListener('click', event => event.stopPropagation());
    row.append(first, cell('w-[120px]', pill(lozengeKind(job))), cell('w-[190px]', progress),
      cell('w-[130px] truncate text-xs text-jr-subtle', system), cell('w-[90px] whitespace-nowrap text-xs text-jr-subtlest', changed ? ago(changed) : ''), cell('w-[1%] whitespace-nowrap', end));
    if (job) {
      row.classList.add('cursor-pointer');row.tabIndex = 0;row.title = clickHint(job);
      if (job.id === selectedJobId) row.classList.add('is-selected');
      if (job.id === detailsJobId) row.classList.add('is-active');
      row.addEventListener('click', event => {if (!event.target.closest('button, a, input, select, textarea')) activate(job);});
      row.addEventListener('keydown', event => {if ((event.key === 'Enter' || event.key === ' ') && event.target === row) {event.preventDefault();activate(job);}});
    }
    return row;
  }
  function jobsTable(byColumn) {
    const wrap = el('div', 'ext-jobs-table rounded-xl border border-line bg-jr-card shadow-jr');
    const table = el('table', 'w-full border-collapse text-[13px]');
    const head = el('tr');
    for (const [name, extra] of [['Job', 'rounded-tl-xl'], ['Status', ''], ['Progress', ''], ['Site', ''], ['Updated', ''], ['', 'rounded-tr-xl']]) head.append(el('th', `${TH} ${extra}`, name));
    const thead = el('thead');thead.append(head);table.append(thead);
    // One group per state, in the board's order, under the same coloured heading.
    for (const [key, title] of COLUMNS) {
      const items = byColumn[key];
      if (!items.length) continue;
      const body = el('tbody', `ext-group`);body.dataset.column = key;
      const band = el('tr');
      const bandCell = el('td', `ext-column-head px-3 py-2 ${COLUMN_TONE[key]}`);bandCell.colSpan = 6;
      const label = el('div', 'flex items-center gap-2');
      label.append(el('span', `h-2 w-2 flex-none rounded-full ${COLUMN_DOT[key]}`), el('span', 'text-xs font-bold uppercase tracking-[0.04em]', title), el('span', 'ext-column-count min-w-[22px] rounded-full bg-jr-card px-1.5 text-center text-[11px] font-bold tabular-nums', String(items.length)));
      bandCell.append(label);band.append(bandCell);body.append(band);
      body.append(...items.map(([link, job]) => jobRow(link, job)));
      table.append(body);
    }
    wrap.append(table);
    return stamp(wrap);
  }
  function renderJobs(links) {
    shownLinks = links;
    // Not while a card is in your hand; the board catches up when you drop it.
    if (drag && drag.started) return;
    $('extension-job-count').textContent = String(links.length);
    $('extension-jobs-empty').hidden = links.length > 0;
    const list = $('extension-job-list');
    if (!links.length) {list.replaceChildren();return;}
    const byColumn = Object.fromEntries(COLUMNS.map(([key]) => [key, []]));
    for (const link of links) {const job = sentJob(link);byColumn[column(job)].push([link, job]);}
    // To do: easiest sites first, so they are sent first; the same site keeps the order added.
    if (sortMode() === 'site') byColumn.todo.sort((a, b) => siteOf(a[0]).rank - siteOf(b[0]).rank);
    // Every other column: the card pushed first sits at the top, so each column is worked
    // through in the order the jobs were sent, however their links are ordered.
    for (const [key] of COLUMNS) if (key !== 'todo') byColumn[key].sort((a, b) => ((a[1] && a[1].createdAt) || 0) - ((b[1] && b[1].createdAt) || 0));
    syncViewSwitch();
    if (viewMode() === 'table') {
      const table = jobsTable(byColumn);
      // The same table as the one on screen: a row you are pointing at is left alone.
      const liveTable = list.querySelector('.ext-jobs-table');
      if (!liveTable || liveTable.dataset.print !== table.dataset.print) list.replaceChildren(table);
      renderDetails();
      animateNext = !!liveState;
      return;
    }
    // To do keeps the order its links were added (or site priority); the rest keep the order
    // their jobs were sent, so cards never reshuffle on their own.
    // The board fits the window both ways: five columns side by side on a wide window, three
    // over two rows on a medium one, two on a small one. Its height is set by fitBoard.
    // Every column has the same, fixed width: columns never change size as jobs move.
    const board = el('div', 'ext-board grid h-[var(--board-h,640px)] auto-rows-[minmax(0,1fr)] grid-cols-5 gap-2 max-[1180px]:grid-cols-3 max-[720px]:grid-cols-2');
    board.append(...COLUMNS.map(item => boardColumn(item, byColumn[item[0]])));
    // The same cards in the same columns as the board on screen: only what changed is swapped
    // in, so pointing at a card no longer makes it spark on every refresh.
    const liveBoard = list.querySelector('.ext-board');
    if (liveBoard && patchBoard(liveBoard, board)) {
      list.querySelectorAll('.job-menu:not([hidden])').forEach(placeMenu);
      renderDetails();
      animateNext = !!liveState;
      return;
    }
    clearFlights();
    const before = rememberPlaces(list);
    // Each column's scroll position, kept across the refresh.
    const scrolled = new Map();
    list.querySelectorAll('.ext-column[data-column]').forEach(box => {const area = box.querySelector('.ext-column-cards');if (area) scrolled.set(box.dataset.column, area.scrollTop);});
    list.replaceChildren(board);
    fitBoard();
    list.querySelectorAll('.ext-column[data-column]').forEach(box => {const area = box.querySelector('.ext-column-cards');if (area && scrolled.has(box.dataset.column)) area.scrollTop = scrolled.get(box.dataset.column);});
    list.querySelectorAll('.job-menu:not([hidden])').forEach(placeMenu);
    animateBoard(list, before);
    renderDetails();
    // Until the jobs' states have loaded, every card sits in To do: only moves after that first
    // real drawing are real moves.
    animateNext = !!liveState;
  }

  // ---------- Automatic mode ----------
  // On, with a limit of N: the board works through To do by itself. It keeps at most N
  // applications in In Progress; for each it does exactly what you would do by hand - Send,
  // then Full auto - and when one leaves In Progress (it finished, it failed, or it now needs
  // you) it sends the next card. Nothing new can happen to a job: automatic mode only decides
  // when the same two buttons are pressed.
  //
  // Waiting on You frees its slot: that job is yours from then on, so the queue moves on.
  //
  // Pages are given time to load. A job whose tabs are still opening is left alone, a job is
  // only started once nothing has changed on it for a moment (AUTO_SETTLE_MS), and a Full auto
  // that stopped because a page was still loading is started again, up to AUTO_TRIES in all,
  // since that is the one blocker that passes by itself.
  const AUTO_SETTLE_MS = 4000, AUTO_TRIES = 3;
  let autoBusy = false;
  // How many times automatic mode has started Full auto on each job, so a job it cannot move is
  // handed back to you instead of being pushed for ever.
  const autoTries = new Map();
  const autoLimit = () => currentProfile ? Math.min(10, Math.max(0, Math.trunc(Number(currentProfile.autoPilot) || 0))) : 0;
  // How many jobs may sit in Waiting on You before automatic mode stops sending new ones (0: no
  // limit). Each waiting job keeps its Chrome window open, so this is what keeps their number down.
  const waitLimit = () => currentProfile ? Math.min(50, Math.max(0, Math.trunc(Number(currentProfile.autoWaitLimit) || 0))) : 0;
  let waitPaused = false;
  // The one blocker that goes away by itself: the page had not finished loading (or settling)
  // when Full auto looked at it.
  const loadingStall = job => (job.progress && job.progress.key) === 'full-auto-blocked' && /still loading|load timed out|loading/i.test((job.progress && job.progress.text) || '');
  // Nothing is working on this job, and its pages have had a moment to settle.
  function autoReady(job) {
    if (!job || !isOpen(job)) return false;
    if (pendingWork(job)) return false;
    if (job.progress && job.progress.level === 'busy') return false;
    // A step of its own is in hand, even if it reported itself idle for a moment.
    if (['full-auto','chatgpt-working','auto-filling','submit-check'].includes((job.progress && job.progress.key) || '')) return false;
    // The browser's step runner has it: running, queued, paused, or resting until ChatGPT or Submit
    // answers. Starting Full auto again would go back over what it has done.
    if (runnerHas(job)) return false;
    // Its Chrome windows are still being opened.
    if (job.status === 'assigned') return false;
    if (!browserOnline(job)) return false;
    return Date.now() - (lastChange(job) || job.createdAt || 0) >= AUTO_SETTLE_MS;
  }
  // Where every job stands for automatic mode: what it is running, and the line of jobs it sends
  // next, in order. The Queue panel draws the same line, so it cannot show another order.
  function autoPlan() {
    const running = [], stalled = [];
    let unsent = [], waiting = 0, skipped = 0;
    for (const link of workflow.normalizeJobLinks(currentProfile.extensionJobLinks)) {
      const job = sentJob(link);
      // Waiting on You counts every site: each waiting job holds a Chrome window open.
      if (job && column(job) === 'waiting') waiting++;
      // Jobs on sites not chosen in Sites are left to you, wherever they are on the board.
      if (!siteChosen(link)) {if (!job) skipped++;continue;}
      if (!job) {unsent.push(link);continue;}
      const spent = (autoTries.get(job.id) || 0) >= AUTO_TRIES;
      // A job automatic mode has given up on is yours now: it no longer holds a slot, so the
      // queue keeps moving.
      if (column(job) === 'progress' && !spent) running.push(job);
      else if (loadingStall(job) && !spent) stalled.push(job);
    }
    if (sortMode() === 'site') unsent = unsent.sort((a, b) => siteOf(a).rank - siteOf(b).rank);
    return {running, stalled, unsent, waiting, skipped, full:waitLimit() > 0 && waiting >= waitLimit()};
  }
  const runnerHas = job => !!(liveState && liveState.connections.some(client => client.id === job.connectionId && client.runner
    && ['running','queued','later','slot','resting'].some(key => (client.runner[key] || []).some(item => (item.id || item) === job.id))));
  async function driveAutomatic() {
    if (!driving) return;
    if (!autoLimit() || autoBusy || !liveState || !currentProfile || (drag && drag.started)) return;
    if (!liveState.connections.some(client => client.profileId === currentProfile.id && client.connected)) return;
    autoBusy = true;
    const active = token;
    try {
      const {running, stalled, unsent, waiting, full} = autoPlan();
      // One thing per round, so each change is seen before the next is decided.
      // 1. A job of its own that nothing is working on: carry it on with Full auto.
      for (const job of [...running, ...stalled]) {
        if (!autoReady(job)) continue;
        autoTries.set(job.id, (autoTries.get(job.id) || 0) + 1);
        const sent = await runCommand(job, 'fullAuto');
        if (active === token && !sent) $('extension-dispatch-status').textContent = `Automatic mode could not start ${jobName(job)}; it is left for you.`;
        return;
      }
      // 2. Room for another: send the next To do card, in the order To do shows them - unless
      // Waiting on You is full, then nothing new until you have dealt with some.
      if (full !== waitPaused) {
        waitPaused = full;
        if (active === token) $('extension-dispatch-status').textContent = full
          ? `Automatic mode paused: ${waiting} job${waiting === 1 ? '' : 's'} waiting on you (the limit is ${waitLimit()}). It carries on when you have dealt with some.`
          : 'Automatic mode carries on: Waiting on You has room again.';
      }
      if (full) return;
      if (running.length >= autoLimit() || !unsent.length) return;
      await sendJob(unsent[0]);
    } catch (_) { /* the next round tries again */ } finally {autoBusy = false;}
  }
  // ---------- Sites automatic mode applies to ----------
  // A profile can limit automatic mode to some job sites (by the system the link uses, as in
  // Site priority; "Other" for the rest). None chosen: every site. Jobs on the other sites stay
  // where they are for you; Send and Full auto still work on them by hand.
  const OTHER_SITE = 'Other';
  const siteKey = link => siteOf(link).name || OTHER_SITE;
  const autoSites = () => (currentProfile && Array.isArray(currentProfile.autoSites) ? currentProfile.autoSites : []);
  const siteChosen = link => !autoSites().length || autoSites().includes(siteKey(link));
  // Every site type, easiest first as in Site priority, then Other.
  const SITE_NAMES = [...new Set(SITES.slice().sort((a, b) => a[2] - b[2]).map(site => site[1])), OTHER_SITE];
  let sitesPrint = '';
  function syncSiteChoices() {
    const list = $('extension-auto-sites-list'), shown = $('extension-auto-sites-label');
    if (!list || !currentProfile) return;
    const chosen = autoSites();
    const todo = new Map();
    for (const link of workflow.normalizeJobLinks(currentProfile.extensionJobLinks)) if (!sentJob(link)) todo.set(siteKey(link), (todo.get(siteKey(link)) || 0) + 1);
    if (shown) shown.textContent = !chosen.length ? 'All' : chosen.length <= 2 ? chosen.join(', ') : `${chosen.length} sites`;
    const disabled = !saveSetting || !driving;
    // Drawn again only when something it shows changed, so a click is never lost to a redraw.
    const print = JSON.stringify([chosen, [...todo], disabled]);
    if (print === sitesPrint) return;
    sitesPrint = print;
    list.replaceChildren(...SITE_NAMES.map(name => {
      const row = document.createElement('label');
      row.className = 'm-0 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[13px] text-ink hover:bg-hover';
      const box = document.createElement('input');
      box.type = 'checkbox';box.value = name;box.checked = chosen.includes(name);box.disabled = disabled;box.className = 'accent-accent';
      const title = document.createElement('span');title.className = 'flex-1';title.textContent = name === OTHER_SITE ? 'Other sites' : name;
      const count = document.createElement('span');count.className = 'text-[12px] tabular-nums text-muted';count.textContent = todo.get(name) ? String(todo.get(name)) : '';
      row.append(box, title, count);
      return row;
    }));
  }
  async function setAutoSites(names) {
    const sites = SITE_NAMES.filter(name => names.includes(name));
    try {
      await saveSetting({autoSites:sites});
      if (currentProfile) currentProfile.autoSites = sites;
      syncSiteChoices();
      $('extension-dispatch-status').textContent = sites.length
        ? `Automatic mode applies only on ${sites.map(name => name === OTHER_SITE ? 'other sites' : name).join(', ')}. Other jobs stay in To do for you.`
        : 'Automatic mode applies on every site.';
      driveAutomatic();
    } catch (error) {sitesPrint = '';syncSiteChoices();$('extension-dispatch-status').textContent = error.message;}
  }
  // The switches automatic mode decides for you: it never stops to review a resume and it
  // submits (the app enforces both, see extension-bridge.js). Yours are kept, and come back
  // when it is turned off.
  function syncAutoControls() {
    const on = autoLimit() > 0, profile = currentProfile || {};
    const toggle = $('extension-autopilot'), count = $('extension-autopilot-count');
    if (toggle) {toggle.checked = on;toggle.disabled = !saveSetting || !driving;}
    const held = $('extension-driving-note');
    if (held) {
      held.hidden = driving;
      held.textContent = driving ? '' : 'Another window of Resume Manager is running this profile. Its steps are still yours to press here.';
    }
    if (count) {
      count.disabled = !driving;
      // Never while it is being typed in.
      if (document.activeElement !== count) {
        if (on) count.value = String(autoLimit());
        else if (!count.value) count.value = '2';
      }
      count.disabled = !on || !saveSetting;
    }
    const waitBox = $('extension-wait-limit');
    if (waitBox) {
      if (document.activeElement !== waitBox) waitBox.value = waitLimit() ? String(waitLimit()) : '';
      waitBox.disabled = !saveSetting || !driving;
    }
    const review = $('extension-review-resume');
    if (review) {review.checked = on ? false : profile.fullAutoReviewResume === true;review.disabled = on || !saveSetting;}
    const submit = $('extension-auto-submit');
    if (submit) {submit.checked = on ? true : profile.autoSubmit === true;submit.disabled = on || !saveSetting;}
    // Not one of automatic mode's: it stays yours while automatic mode is on.
    const chatDelete = $('extension-delete-chat');
    if (chatDelete) {chatDelete.checked = profile.deleteChat !== false;chatDelete.disabled = !saveSetting;}
    // Reading an emailed code is yours to allow, automatic mode included: it reads your mailbox.
    const codes = $('extension-email-codes');
    if (codes) {codes.checked = profile.emailCodes === true;codes.disabled = !saveSetting;}
    // Yours in automatic mode too: it only says which of the two exported files goes in.
    const format = $('extension-upload-format');
    if (format) {format.value = profile.uploadFormat === 'pdf' ? 'pdf' : 'docx';format.disabled = !saveSetting;}
    const links = $('extension-profile-links');
    if (links) {links.value = profile.linksOnlyRequired === true ? 'required' : 'always';links.disabled = !saveSetting;}
    syncSiteChoices();
  }
  // Whether a password is saved for this profile's job-site accounts. The password itself is
  // never read back: the screen only ever learns that one is there.
  async function showPasswordState() {
    const note = $('extension-password-state');
    if (!note || !currentProfile || !window.api || !window.api.extensionHasSitePassword) return;
    try {
      const saved = await window.api.extensionHasSitePassword(currentProfile.id);
      note.textContent = saved ? 'Saved on this computer' : 'Not saved';
      const box = $('extension-site-password');
      if (box) box.placeholder = saved ? 'Saved - type to replace' : 'Not saved';
    } catch (_) { /* leave it as it is */ }
  }
  async function setAutoPilot(count) {
    const limit = Math.min(10, Math.max(0, Math.trunc(Number(count) || 0)));
    try {
      await saveSetting({autoPilot:limit});
      if (currentProfile) currentProfile.autoPilot = limit;
      autoTries.clear();
      syncAutoControls();
      $('extension-dispatch-status').textContent = limit
        ? `Automatic mode on: up to ${limit} application${limit === 1 ? '' : 's'} at a time, sent and run for you. Resumes are not reviewed and Submit is clicked for you.`
        : 'Automatic mode off. Send and Full auto are yours again.';
      if (limit) driveAutomatic();
    } catch (error) {syncAutoControls();$('extension-dispatch-status').textContent = error.message;}
  }
  async function refreshConnections() {
    if (!currentProfile || !window.api || !window.api.extensionState || pollBusy) return;
    const active = token;
    pollBusy = true;
    try {
      // The jobs already here are named with their fingerprints; the app sends back only the
      // ones that changed (the rest come as {id, same:true} and are kept as they are).
      const kept = new Map(liveState ? liveState.jobs.map(job => [job.id, job]) : []);
      const known = {};
      for (const job of kept.values()) if (job.fp) known[job.id] = job.fp;
      const state = await window.api.extensionState(currentProfile.id, known);
      if (active !== token) return;
      let changed = !liveState || state.jobs.length !== liveState.jobs.length;
      state.jobs = state.jobs.map((job, index) => {
        if (job.same && kept.has(job.id)) {
          if (!changed && liveState.jobs[index] !== kept.get(job.id)) changed = true;
          return kept.get(job.id);
        }
        changed = true;
        return job;
      });
      // The queue each browser reports changes every second; it has its own panel (renderQueue) and
      // does not redraw the board.
      const connectionsPrint = JSON.stringify(state.connections.map(({runner, ...client}) => client));
      if (connectionsPrint !== lastConnectionsPrint) {changed = true;lastConnectionsPrint = connectionsPrint;}
      liveState = state;
      // Only this profile's browsers and jobs; other profiles' browsers are not shown here.
      const own = state.connections.filter(c => c.profileId === currentProfile.id);
      const jobs = state.jobs.filter(job => job.profileId === currentProfile.id);
      const linked = own.length, online = own.filter(c => c.connected).length;
      $('extension-connected-count').textContent = String(online);
      $('extension-connected-label').textContent = linked ? `Browsers online (${linked} linked)` : 'Browsers online';
      $('extension-open-count').textContent = String(jobs.filter(isOpen).length);
      $('extension-bridge-notice').textContent = state.error || (!state.running ? 'Local connection service is offline.'
        : !linked ? 'Local connection service running. Pair a browser with this profile\'s code to start sending its jobs.'
        : online ? 'Local connection service running. Send a saved job below; it opens in its own Chrome window.'
        : 'Local connection service running, but this profile\'s browser is offline. Open that Chrome profile with the extension enabled.');
      // The notice only shows when something is wrong with the connection.
      const notice = $('extension-bridge-notice');
      if (notice) notice.hidden = !state.error && state.running && linked > 0 && online > 0;
      $('extension-pairing-code').value = state.pairingCode;
      showPasswordState();
      const previous = $('extension-target').value;
      const options = own.map(client => {
        const option = document.createElement('option');option.value = client.id;option.textContent = `${client.name} (${client.connected ? 'online' : 'offline'})`;return option;
      });
      if (!options.length) {const option = document.createElement('option');option.value = '';option.textContent = 'Link an extension first';options.push(option);}
      $('extension-target').replaceChildren(...options);
      if (own.some(c => c.id === previous)) $('extension-target').value = previous;
      // With one linked browser, jobs simply go to it; the choice appears once there are more.
      $('extension-target-field').hidden = linked <= 1;
      const slots = own.map(client => connectionCard(client, jobs));
      // Same browsers, saying the same thing: the cards on screen are already right.
      if (!patchChildren($('extension-slots'), slots, node => node.dataset.client || '')) $('extension-slots').replaceChildren(...slots);
      $('extension-slots-empty').hidden = linked > 0;
      renderQueue(own, jobs);
      // The counts only say something once a browser is linked.
      const counts = $('extension-browser-counts');if (counts) counts.hidden = linked < 2;
      // Pairing stays open until a browser is linked, then folds away (it opens again if all are unlinked).
      if ((linked > 0) !== (lastLinked > 0) || lastLinked === null) $('extension-pairing').open = linked === 0;
      lastLinked = linked;
      // Redrawn only when a job or a browser changed, or the links did, and at least every
      // 15 seconds for the times the cards show. A board of a thousand cards is not rebuilt
      // every second for nothing.
      const links = workflow.normalizeJobLinks(currentProfile.extensionJobLinks);
      const linksPrint = links.join(' ');
      if (changed || linksPrint !== lastLinksPrint || Date.now() - lastBoardAt > 15000) {
        // A board held back by a card in your hand is not counted as drawn.
        if (!(drag && drag.started)) {lastLinksPrint = linksPrint;lastBoardAt = Date.now();}
        else lastBoardAt = 0;
        renderJobs(links);
      }
      await claimProfile();
      notifyWaiting(jobs);
      syncAutoControls();
      // Automatic mode acts on what this poll just read. Its own calls to refresh are no-ops
      // while this one is still running, so it cannot drive itself in a loop.
      await driveAutomatic();
    } catch (error) {if (active === token) $('extension-bridge-notice').textContent = error.message;}
    finally {pollBusy = false;}
  }

  // ---------- Questions for you ----------
  // Questions jobs left blank because nothing in the profile answers them, from every job (kept
  // by the app, answer-inbox.js). An answer is saved to the profile's My answers - the same list
  // the profile editor shows, where it can be changed or deleted - and Auto-fill runs again on
  // the jobs still waiting on that question.
  let inboxItems = [], inboxCountAt = 0;
  const words = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function inboxStatus(message, error = false) {
    const note = $('answer-inbox-status');
    if (note) {note.textContent = message;note.classList.toggle('text-lz-danger', error);}
  }
  function showInboxCount(count) {
    const badge = $('extension-inbox-count');
    if (!badge) return;
    badge.textContent = count > 99 ? '99+' : String(count || '');
    badge.classList.toggle('hidden', !count);
  }
  async function refreshInboxCount() {
    if (!currentProfile || !window.api || !window.api.inboxCount) return;
    try {showInboxCount(await window.api.inboxCount(currentProfile.id));} catch (_) { /* shown next time */ }
  }
  // Saves the answer into My answers: one entry per question, an older answer to it replaced.
  async function saveOwnAnswer(question, answer) {
    if (!saveSetting) throw new Error('This profile cannot be saved from here. Add the answer in the profile under My answers.');
    const list = (Array.isArray(currentProfile.customAnswers) ? currentProfile.customAnswers : []).filter(item => words(item.question) !== words(question));
    const customAnswers = [...list, {question: question.slice(0, 300), answer: answer.slice(0, 2000)}];
    await saveSetting({customAnswers});
    currentProfile.customAnswers = customAnswers;
  }
  // Auto-fill again on the jobs this question held up that are still waiting on you.
  async function fillAgain(item) {
    const waiting = (liveState ? liveState.jobs : []).filter(job => item.jobs.includes(job.id) && job.profileId === currentProfile.id && lane(job) === 'attention');
    let started = 0;
    for (const job of waiting) {
      try {await window.api.extensionCommand({profileId: currentProfile.id, jobId: job.id, action: 'auto'});started++;} catch (_) { /* that job moved on, or its browser is gone */ }
    }
    return started;
  }
  function renderInbox() {
    const body = $('answer-inbox-body');
    if (!body) return;
    const query = ($('answer-inbox-search')?.value || '').trim().toLowerCase();
    const all = !!$('answer-inbox-all')?.checked;
    const shown = inboxItems.filter(item => (all || item.status === 'open') && (!query || item.question.toLowerCase().includes(query)));
    const rows = shown.map(item => {
      const row = el('div', `flex flex-col gap-1.5 px-3 py-2.5 ${item.status === 'open' ? '' : 'opacity-70'}`);
      row.append(el('div', 'text-[13px] font-medium leading-snug text-ink [overflow-wrap:anywhere]', item.question));
      const facts = [`Asked on ${item.count} job${item.count === 1 ? '' : 's'}`, item.sites.join(', '), item.required ? 'required' : '', item.status === 'answered' ? `answered: ${item.answer}` : item.status === 'dismissed' ? 'dismissed' : ''].filter(Boolean);
      row.append(el('div', 'text-[12px] text-muted [overflow-wrap:anywhere]', facts.join(' · ')));
      if (item.reopened) row.append(el('div', 'text-[12px] text-lz-danger', 'Asked again after you answered it: the saved answer did not fit. Answer it as the site words its choices.'));
      const line = el('div', 'flex flex-wrap items-center gap-2');
      const box = el('input', 'min-w-[220px] flex-1 rounded-md border border-line bg-elev px-2 py-1 text-[13px] text-ink outline-none focus:border-accent');
      box.placeholder = item.options && item.options.length ? 'Pick a choice below, or type the answer' : 'Your answer';
      box.value = item.status === 'answered' ? item.answer || '' : '';
      box.setAttribute('aria-label', `Answer to ${item.question}`);
      const save = el('button', 'btn btn-primary btn-sm', item.status === 'answered' ? 'Save again' : 'Save');save.type = 'button';
      const other = el('button', 'btn btn-ghost btn-sm', item.status === 'open' ? 'Dismiss' : 'Back to the list');other.type = 'button';
      other.title = item.status === 'open' ? 'Not a question to answer once (it changes from job to job): leave it for each job.' : 'Show it with the questions waiting for an answer again.';
      save.addEventListener('click', async () => {
        const answer = box.value.trim();
        if (!answer) {box.focus();inboxStatus('Type or pick an answer first.', true);return;}
        save.disabled = true;
        try {
          await saveOwnAnswer(item.question, answer);
          inboxItems = (await window.api.inboxSet({profileId: currentProfile.id, key: item.key, status: 'answered', answer})).items;
          const started = await fillAgain(item);
          inboxStatus(`Saved to My answers: "${item.question.slice(0, 80)}" → ${answer}.${started ? ` Auto-fill runs again on ${started} waiting job${started === 1 ? '' : 's'}.` : ' Used on every job from now on.'}`);
          renderInbox();refreshInboxCount();
        } catch (error) {inboxStatus(cleanError(error), true);save.disabled = false;}
      });
      box.addEventListener('keydown', event => {if (event.key === 'Enter') {event.preventDefault();save.click();}});
      other.addEventListener('click', async () => {
        try {
          inboxItems = (await window.api.inboxSet({profileId: currentProfile.id, key: item.key, status: item.status === 'open' ? 'dismissed' : 'open'})).items;
          inboxStatus(item.status === 'open' ? `Dismissed: "${item.question.slice(0, 80)}".` : `Back in the list: "${item.question.slice(0, 80)}".`);
          renderInbox();refreshInboxCount();
        } catch (error) {inboxStatus(cleanError(error), true);}
      });
      line.append(box, save, other);
      row.append(line);
      if (item.options && item.options.length) {
        const chips = el('div', 'flex flex-wrap gap-1.5');
        for (const option of item.options.filter(Boolean).slice(0, 24)) {
          const chip = el('button', 'cursor-pointer rounded-full border border-line bg-bg px-2 py-0.5 text-[12px] text-ink hover:border-accent', option);
          chip.type = 'button';chip.title = 'Use this choice, as the site words it';
          chip.addEventListener('click', () => {box.value = option;box.focus();});
          chips.append(chip);
        }
        row.append(chips);
      }
      return row;
    });
    const open = inboxItems.filter(item => item.status === 'open').length;
    if (!rows.length) rows.push(el('p', 'm-0 py-8 text-center text-[13px] text-muted', query ? 'Nothing matches the search.'
      : open || all ? 'No questions here.' : 'No questions are waiting for you. A question a job leaves blank because nothing in this profile answers it shows up here.'));
    const list = el('div', 'flex flex-col divide-y divide-line rounded-lg border border-line');
    list.append(...rows);
    body.replaceChildren(list);
    showInboxCount(open);
  }
  async function openInbox() {
    if (!currentProfile || !window.api || !window.api.inboxList) return;
    $('answer-inbox').classList.remove('hidden');
    inboxStatus('');
    try {inboxItems = (await window.api.inboxList(currentProfile.id)).items || [];} catch (error) {inboxItems = [];inboxStatus(cleanError(error), true);}
    renderInbox();
    $('answer-inbox-search')?.focus();
  }
  function initInbox() {
    if (!document.querySelectorAll || !document.addEventListener) return;
    $('extension-inbox-open')?.addEventListener('click', openInbox);
    document.querySelectorAll('[data-inbox-close]').forEach(node => node.addEventListener('click', () => $('answer-inbox')?.classList.add('hidden')));
    $('answer-inbox-search')?.addEventListener('input', renderInbox);
    $('answer-inbox-all')?.addEventListener('change', renderInbox);
    document.addEventListener('keydown', event => {if (event.key === 'Escape' && !$('answer-inbox')?.classList.contains('hidden')) $('answer-inbox').classList.add('hidden');});
  }

  // ---------- Saved answers ----------
  // The answers this profile gives the questions each job site asks on every job, kept in the app
  // (extension-bridge.js siteAnswers) and used by the extension on new jobs. Shown by site; an
  // answer is changed where it stands (saved when you leave the box or press Enter), deleted with
  // its ×, or added with the form at the top.
  const SITE_LABELS = {greenhouse:'Greenhouse', lever:'Lever', workday:'Workday', ashby:'Ashby', workable:'Workable', smartrecruiters:'SmartRecruiters', icims:'iCIMS', jobvite:'Jobvite', bamboohr:'BambooHR'};
  let siteAnswerList = [];
  // An answer as text, and back in the shape it had: a list of choices is separated by ";".
  const answerText = value => Array.isArray(value) ? value.join('; ') : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value ?? '');
  const answerFrom = (textValue, before) => Array.isArray(before) ? textValue.split(/\s*;\s*/).filter(Boolean)
    : typeof before === 'boolean' ? /^(?:yes|true|checked)$/i.test(textValue.trim()) : textValue.trim();
  function siteAnswersStatus(message, error = false) {
    const note = $('site-answers-status');
    if (note) {note.textContent = message;note.classList.toggle('text-lz-danger', error);}
  }
  function renderSiteAnswers() {
    const body = $('site-answers-body');
    if (!body) return;
    const query = ($('site-answers-search')?.value || '').trim().toLowerCase();
    const sections = [];
    for (const {site, answers} of siteAnswerList) {
      const shown = answers.filter(item => !query || `${site} ${item.label} ${answerText(item.answer)}`.toLowerCase().includes(query));
      if (!shown.length) continue;
      const section = el('section', 'mb-4');
      section.append(el('h3', 'm-0 mb-1.5 text-[13px] font-semibold text-ink', `${SITE_LABELS[site] || site} · ${answers.length} answer${answers.length === 1 ? '' : 's'}`));
      const list = el('div', 'flex flex-col divide-y divide-line rounded-lg border border-line');
      for (const item of shown) {
        const row = el('div', 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_112px_auto] items-center gap-2 px-3 py-2');
        const question = el('span', 'min-w-0 text-[13px] leading-snug text-ink [overflow-wrap:anywhere]', item.label || '(no question text)');
        const box = el('input', 'min-w-0 rounded-md border border-line bg-elev px-2 py-1 text-[13px] text-ink outline-none focus:border-accent');
        box.value = answerText(item.answer);box.setAttribute('aria-label', `Answer to ${item.label}`);
        const save = async () => {
          if (box.value === answerText(item.answer)) return;
          try {
            siteAnswerList = await window.api.extensionSaveSiteAnswer({profileId:currentProfile.id, site, key:item.key, label:item.label, answer:answerFrom(box.value, item.answer)});
            siteAnswersStatus(`Saved: "${item.label}" on ${SITE_LABELS[site] || site}. Used on every new job there.`);
            renderSiteAnswers();
          } catch (error) {siteAnswersStatus(cleanError(error), true);box.value = answerText(item.answer);}
        };
        box.addEventListener('change', save);
        box.addEventListener('keydown', event => {if (event.key === 'Enter') {event.preventDefault();box.blur();} else if (event.key === 'Escape') {box.value = answerText(item.answer);box.blur();event.stopPropagation();}});
        const badge = el('span', `justify-self-start whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${item.manual ? 'bg-accent-ring text-accent' : 'bg-sunken text-muted'}`,
          item.wording ? 'Site wording' : item.manual ? 'Yours' : `Learned · ${item.jobs} job${item.jobs === 1 ? '' : 's'}`);
        badge.title = item.wording ? 'Learned from a choice you made after Auto-fill could not: the option this site uses for that answer, used the next time it is filled here.' : item.manual ? 'Added or changed by you: used on every new job on this site.' : 'Learned from forms this profile filled on this site.';
        const remove = el('button', 'btn btn-ghost btn-sm text-[15px] leading-none', '×');remove.type = 'button';
        remove.title = 'Delete this saved answer';remove.setAttribute('aria-label', `Delete the saved answer to ${item.label}`);
        remove.addEventListener('click', async () => {
          try {
            siteAnswerList = await window.api.extensionDeleteSiteAnswer({profileId:currentProfile.id, site, key:item.key});
            siteAnswersStatus(item.wording ? `Deleted: ${item.label}. It is learned again if you fix that choice again.` : `Deleted: "${item.label}". It is learned again only after the site asks it on two more jobs.`);
            renderSiteAnswers();
          } catch (error) {siteAnswersStatus(cleanError(error), true);}
        });
        row.append(question, box, badge, remove);
        list.append(row);
      }
      section.append(list);
      sections.push(section);
    }
    if (!sections.length) sections.push(el('p', 'm-0 py-8 text-center text-[13px] text-muted', siteAnswerList.length
      ? 'Nothing matches the search.'
      : 'No saved answers yet. They are learned as this profile fills forms (a question is saved once a site has asked it on two jobs), or add your own with + Add answer.'));
    body.replaceChildren(...sections);
    const sites = $('site-answers-sites');
    if (sites) sites.replaceChildren(...[...new Set([...siteAnswerList.map(item => item.site), 'greenhouse', 'lever', 'workday', 'ashby', 'workable'])].map(name => {const option = document.createElement('option');option.value = name;return option;}));
  }
  const cleanError = error => String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  async function openSiteAnswers() {
    if (!currentProfile || !window.api || !window.api.extensionSiteAnswers) return;
    $('site-answers').classList.remove('hidden');
    siteAnswersStatus('');
    try {siteAnswerList = await window.api.extensionSiteAnswers(currentProfile.id);} catch (error) {siteAnswerList = [];siteAnswersStatus(cleanError(error), true);}
    renderSiteAnswers();
    $('site-answers-search')?.focus();
  }
  function closeSiteAnswers() {
    $('site-answers')?.classList.add('hidden');
    $('site-answers-form')?.classList.add('hidden');
  }
  function initSiteAnswers() {
    if (!document.querySelectorAll || !document.addEventListener) return;
    $('extension-site-answers-open')?.addEventListener('click', openSiteAnswers);
    document.querySelectorAll('[data-site-answers-close]').forEach(node => node.addEventListener('click', closeSiteAnswers));
    $('site-answers-search')?.addEventListener('input', renderSiteAnswers);
    const form = $('site-answers-form');
    $('site-answers-add')?.addEventListener('click', () => {
      form.classList.remove('hidden');$('site-answers-form-error').textContent = '';
      ($('site-answers-site').value ? $('site-answers-question') : $('site-answers-site')).focus();
    });
    $('site-answers-cancel')?.addEventListener('click', () => {form.classList.add('hidden');form.reset();});
    form?.addEventListener('submit', async event => {
      event.preventDefault();
      const site = $('site-answers-site').value, label = $('site-answers-question').value, textValue = $('site-answers-answer').value;
      const answer = textValue.includes(';') ? textValue.split(/\s*;\s*/).filter(Boolean) : textValue.trim();
      try {
        siteAnswerList = await window.api.extensionSaveSiteAnswer({profileId:currentProfile.id, site, label, answer});
        siteAnswersStatus(`Added: "${label.trim()}" on ${site.trim()}. Used on every new job there.`);
        // The site stays filled in, so several answers for one site go in one after another.
        $('site-answers-question').value = '';$('site-answers-answer').value = '';$('site-answers-form-error').textContent = '';
        $('site-answers-question').focus();
        renderSiteAnswers();
      } catch (error) {$('site-answers-form-error').textContent = cleanError(error);}
    });
    document.addEventListener('keydown', event => {if (event.key === 'Escape' && !$('site-answers')?.classList.contains('hidden')) closeSiteAnswers();});
  }
  // ---------- Notifications ----------
  // A job that has just moved to Waiting on You gets a Windows notification, from the one window
  // running this profile. Jobs already waiting when the board opens do not; one that moves out
  // and straight back is not announced again within a minute.
  let waitingSeen = null;
  const notifiedAt = new Map();
  function notifyWaiting(jobs) {
    const waitingNow = new Set(jobs.filter(job => column(job) === 'waiting').map(job => job.id));
    if (waitingSeen && driving && window.api && window.api.notify) for (const job of jobs) {
      if (!waitingNow.has(job.id) || waitingSeen.has(job.id)) continue;
      if (Date.now() - (notifiedAt.get(job.id) || 0) < 60000) continue;
      notifiedAt.set(job.id, Date.now());
      window.api.notify({title:`Waiting on you: ${jobName(job)}`, body:jobState(job)[0], profileId:currentProfile.id, jobId:job.id}).catch(() => {});
    }
    waitingSeen = waitingNow;
  }
  // The note in the corner after an action goes away by itself.
  let noteTimer = null;
  function watchNote() {
    const note = $('extension-dispatch-status');
    if (!note || typeof MutationObserver === 'undefined') return;
    new MutationObserver(() => {
      clearTimeout(noteTimer);
      if (note.textContent) noteTimer = setTimeout(() => {note.textContent = '';}, 6000);
    }).observe(note, {childList:true, characterData:true, subtree:true});
  }
  function initialize() {
    if (initialized) return;
    initialized = true;
    if (typeof window.addEventListener === 'function') window.addEventListener('resize', () => {fitBoard();document.querySelectorAll('#extension-job-list .job-menu:not([hidden])').forEach(placeMenu);});
    // Opening or closing "Pair a browser" moves the board: fit it again.
    $('extension-pairing')?.addEventListener?.('toggle', fitBoard);
    watchNote();
    initSiteAnswers();
    initInbox();
    if (window.api && window.api.extensionState) {
      $('extension-save-password')?.addEventListener('click', async () => {
      const box = $('extension-site-password');
      if (!box || !currentProfile) return;
      try {
        const result = await window.api.extensionSetSitePassword({profileId:currentProfile.id, password:box.value});
        box.value = '';
        if (result && result.error) $('extension-dispatch-status').textContent = result.error;
        else $('extension-dispatch-status').textContent = result && result.saved
          ? 'Password saved in this computer key store. A job site that wants an account is signed in to with it.'
          : 'Password removed. Jobs now wait for you to sign in.';
        await showPasswordState();
      } catch (error) {$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-copy-code').addEventListener('click', async () => {
        try {await navigator.clipboard.writeText($('extension-pairing-code').value);$('extension-dispatch-status').textContent = 'Pairing code copied.';} catch (_) {$('extension-pairing-code').select();}
      });
      $('extension-rotate-code').addEventListener('click', async () => {try {await window.api.extensionRotateCode(currentProfile && currentProfile.id);await refreshConnections();} catch (e) {$('extension-dispatch-status').textContent = e.message;}});
    }
    // Board or table: one click switches; the choice is kept.
    if (document.querySelectorAll) document.querySelectorAll('.ext-view-option').forEach(option => option.addEventListener('click', () => {try {localStorage.setItem(VIEW_KEY, option.dataset.view);} catch (_) { /* this session only */ }animateNext = false;renderJobs(shownLinks);}));
    // The job's details panel closes from its × button, a click beside it, or Escape.
    if (document.querySelectorAll) document.querySelectorAll('[data-job-details-close]').forEach(node => node.addEventListener('click', closeDetails));
    if (document.addEventListener) document.addEventListener('keydown', event => {if (event.key === 'Escape' && detailsJobId && $('resume-review')?.classList.contains('hidden') !== false) closeDetails();});
    $('extension-autopilot')?.addEventListener('change', event => setAutoPilot(event.target.checked ? Number($('extension-autopilot-count')?.value) || 2 : 0));
    // The number is the limit itself: changing it while automatic mode is on raises or lowers
    // how many run together straight away.
    $('extension-autopilot-count')?.addEventListener('change', event => {
      const limit = Math.min(10, Math.max(1, Math.trunc(Number(event.target.value) || 0)));
      event.target.value = String(limit);
      if (autoLimit()) setAutoPilot(limit);
    });
    $('extension-wait-limit')?.addEventListener('change', async event => {
      const limit = Math.min(50, Math.max(0, Math.trunc(Number(event.target.value) || 0)));
      event.target.value = limit ? String(limit) : '';
      try {
        await saveSetting({autoWaitLimit:limit});
        if (currentProfile) currentProfile.autoWaitLimit = limit;
        waitPaused = false;
        $('extension-dispatch-status').textContent = limit
          ? `Automatic mode now stops sending new jobs while ${limit} ${limit === 1 ? 'is' : 'are'} waiting on you.`
          : 'No limit on Waiting on You: automatic mode keeps sending jobs.';
        syncAutoControls();
        driveAutomatic();
      } catch (error) {syncAutoControls();$('extension-dispatch-status').textContent = error.message;}
    });
    // Sites: a tick or untick is saved straight away; "All sites" clears the choice.
    $('extension-auto-sites-list')?.addEventListener('change', () => {
      setAutoSites([...document.querySelectorAll('#extension-auto-sites-list input:checked')].map(box => box.value));
    });
    $('extension-auto-sites-all')?.addEventListener('click', () => setAutoSites([]));
    const sitesMenu = $('extension-auto-sites');
    if (sitesMenu && document.addEventListener) {
      document.addEventListener('click', event => {if (sitesMenu.open && !sitesMenu.contains(event.target)) sitesMenu.open = false;});
      document.addEventListener('keydown', event => {if (event.key === 'Escape' && sitesMenu.open) {sitesMenu.open = false;sitesMenu.querySelector('summary')?.focus();}});
    }
    // The Options menu closes on a click outside it, or Escape.
    const options = $('extension-options');
    if (options && document.addEventListener) {
      document.addEventListener('click', event => {if (options.open && !options.contains(event.target)) options.open = false;});
      document.addEventListener('keydown', event => {if (event.key === 'Escape' && options.open) {options.open = false;options.querySelector('summary')?.focus();}});
    }
    // Clicking a "needs you" notification does what a click on its card does: the card is selected
    // (and scrolled into view) here, and the job's Chrome window comes to the front.
    if (window.api && window.api.onOpenJob) window.api.onOpenJob(message => {
      if (!message || !currentProfile || message.profileId !== currentProfile.id || !message.jobId) return;
      const job = liveState && liveState.jobs.find(item => item.id === message.jobId);
      if (!job) return;
      activate(job);
      document.querySelector(`#extension-job-list [data-job="${CSS.escape(job.id)}"]`)?.scrollIntoView({block:'nearest', behavior:'smooth'});
    });
    $('extension-review-resume').addEventListener('change', async event => {
      const on = event.target.checked;
      try {
        await saveSetting({fullAutoReviewResume:on});
        $('extension-dispatch-status').textContent = on ? 'Full auto now stops so you can review each resume, and carries on after you confirm it.' : 'Full auto now exports each resume without stopping for review.';
      } catch (error) {event.target.checked = !on;$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-auto-submit')?.addEventListener('change', async event => {
      const on = event.target.checked;
      try {
        await saveSetting({autoSubmit:on});
        $('extension-dispatch-status').textContent = on ? 'Auto-fill now clicks Submit itself once every page is filled with nothing left for you.' : 'Auto-fill now stops before Submit; you submit each application yourself.';
      } catch (error) {event.target.checked = !on;$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-email-codes')?.addEventListener('change', async event => {
      const on = event.target.checked;
      try {
        await saveSetting({emailCodes:on});
        if (currentProfile) currentProfile.emailCodes = on;
        $('extension-dispatch-status').textContent = on
          ? "A job waiting for an emailed code now reads it from the Gmail this profile's Chrome is signed in to, and types it in."
          : 'Jobs now wait for you to type an emailed code.';
      } catch (error) {event.target.checked = !on;$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-upload-format')?.addEventListener('change', async event => {
      const format = event.target.value === 'pdf' ? 'pdf' : 'docx', before = format === 'pdf' ? 'docx' : 'pdf';
      try {
        await saveSetting({uploadFormat:format});
        if (currentProfile) currentProfile.uploadFormat = format;
        $('extension-dispatch-status').textContent = `Resume uploads now use resume.${format}${format === 'pdf' ? '' : ' (the default)'}. A site that only takes the other type gets that one.`;
      } catch (error) {event.target.value = before;$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-profile-links')?.addEventListener('change', async event => {
      const only = event.target.value === 'required';
      try {
        await saveSetting({linksOnlyRequired:only});
        if (currentProfile) currentProfile.linksOnlyRequired = only;
        $('extension-dispatch-status').textContent = only
          ? 'LinkedIn, GitHub, website and portfolio boxes are now filled only where the form requires them.'
          : 'LinkedIn, GitHub, website and portfolio boxes are now filled wherever a form has them.';
      } catch (error) {event.target.value = only ? 'always' : 'required';$('extension-dispatch-status').textContent = error.message;}
    });
    $('extension-delete-chat')?.addEventListener('change', async event => {
      const on = event.target.checked;
      try {
        await saveSetting({deleteChat:on});
        if (currentProfile) currentProfile.deleteChat = on;
        $('extension-dispatch-status').textContent = on
          ? 'A job that ends now deletes its own ChatGPT conversation from your ChatGPT history.'
          : 'Jobs that end now leave their ChatGPT conversations in your ChatGPT history.';
      } catch (error) {event.target.checked = !on;$('extension-dispatch-status').textContent = error.message;}
    });
    if (document.querySelectorAll && document.addEventListener) {
    document.querySelectorAll('[data-review-close]').forEach(node => node.addEventListener('click', closeReview));
    $('resume-review-confirm').addEventListener('click', () => reviewCommand('confirmResume'));
    $('resume-review-details').addEventListener('click', () => reviewCommand('details'));
    $('resume-review-edit').addEventListener('click', () => {reviewEditing = !reviewEditing;renderReview();});
    $('resume-review-undo').addEventListener('click', () => {reviewEdited = null;renderReview();});
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!$('resume-review').classList.contains('hidden')) closeReview();
      else if (openMenuJobId) {openMenuJobId = null;document.querySelectorAll('#extension-job-list .job-menu').forEach(menu => {menu.hidden = true;});}
    });
    document.addEventListener('click', event => {
      if (!openMenuJobId || event.target.closest('.job-menu-wrap')) return;
      openMenuJobId = null;
      document.querySelectorAll('#extension-job-list .job-menu').forEach(menu => {menu.hidden = true;});
      document.querySelectorAll('#extension-job-list .job-menu-button').forEach(button => button.setAttribute('aria-expanded', 'false'));
    });
    }
    $('extension-job-links').addEventListener('input', () => {
      $('extension-links-status').textContent = 'Unsaved changes';
    });
    $('extension-links-edit').addEventListener('click', () => {
      setLinksMode(!editingLinks);$('extension-links-status').textContent = '';
      if (editingLinks && $('extension-job-links').focus) $('extension-job-links').focus();
    });
    // Filter tabs: one group at a time, or all of them.
    $('extension-links-cancel').addEventListener('click', () => {
      if (!currentProfile) return;
      const saved = workflow.normalizeJobLinks(currentProfile.extensionJobLinks);
      $('extension-job-links').value = saved.join('\n');$('extension-links-status').textContent = '';
      if (saved.length) setLinksMode(false);
    });
    $('extension-links-clear').addEventListener('click', async () => {
      if (!currentProfile || !saveLinks) return;
      const links = workflow.normalizeJobLinks(currentProfile.extensionJobLinks);
      const keep = links.filter(link => {const job = sentJob(link);return job && isOpen(job);});
      const removing = links.length - keep.length;
      if (!removing) {$('extension-links-status').textContent = keep.length ? 'Every link is a job open in Chrome; nothing to clear.' : 'There are no links to clear.';return;}
      if (!(await ask({title:`Remove ${removing} saved link${removing === 1 ? '' : 's'}?`, message:`Removes the jobs in To do, Done and Failed.${keep.length ? ` ${keep.length} job${keep.length === 1 ? '' : 's'} open in Chrome will stay.` : ''}`, confirmLabel:'Remove', tone:'danger'}))) return;
      return keepOnly(keep, `Removed ${removing} link${removing === 1 ? '' : 's'}.`);
    });
    $('extension-save-links').addEventListener('click', async () => {
      if (!currentProfile || !saveLinks) return;
      const activeToken = token;
      const button = $('extension-save-links');
      const input = $('extension-job-links');
      const draft = input.value;
      try {
        const links = workflow.parseJobLinks(draft);
        button.disabled = true;
        $('extension-links-status').textContent = 'Saving...';
        await saveLinks(links);
        if (activeToken !== token) return;
        renderJobs(links);
        if (input.value === draft) {
          input.value = links.join('\n');
          $('extension-links-status').textContent = 'Saved';
          if (links.length) setLinksMode(false);
        } else {
          $('extension-links-status').textContent = 'Unsaved changes';
        }
      } catch (error) {
        if (activeToken === token) $('extension-links-status').textContent = error.message || 'Could not save job links.';
      } finally {
        if (activeToken === token) button.disabled = false;
      }
    });
  }

  function open(profile, onSave, onEdit, onSetting) {
    initialize();
    token++;
    selectedJobId = null;openMenuJobId = null;animateNext = false;closeReview({force:true});closeDetails();
    currentProfile = profile;
    liveState = null;lastConnectionsPrint = '';lastLinksPrint = null;lastBoardAt = 0;
    saveLinks = onSave;
    editProfile = onEdit;
    saveSetting = onSetting || null;
    autoTries.clear();
    waitingSeen = null;waitPaused = false;sitesPrint = '';
    driving = true;
    claimProfile().then(syncAutoControls);
    syncAutoControls();
    $('extension-job-links').value = workflow.normalizeJobLinks(profile.extensionJobLinks).join('\n');
    $('extension-links-status').textContent = '';
    $('extension-save-links').disabled = false;
    // A table of links to read; the text box only when editing (or when there are none yet).
    setLinksMode(!workflow.normalizeJobLinks(profile.extensionJobLinks).length);
    // No placeholder slots: a card appears for each browser once it is linked.
    $('extension-connected-count').textContent = '0';
    $('extension-open-count').textContent = '0';
    $('extension-slots').replaceChildren();
    $('extension-slots-empty').hidden = false;
    lastLinked = null;
    renderJobs(workflow.normalizeJobLinks(profile.extensionJobLinks));
    showInboxCount(0);refreshInboxCount();
    if (window.api && window.api.extensionState) {
      $('extension-dispatch-status').textContent = '';
      refreshConnections();
      startPolling();
    }
  }

  // The board reads the app again on a beat of its own. While work is in hand - automatic mode
  // sending jobs, or any job running in Chrome - it reads twice as often, so a slot that frees
  // is used within about a second instead of three. An idle board keeps the slower beat.
  const POLL_BUSY_MS = 1200, POLL_IDLE_MS = 3000;
  function pollWait() {
    const jobs = (liveState && currentProfile ? liveState.jobs.filter(job => job.profileId === currentProfile.id) : []);
    const working = jobs.some(job => isOpen(job) && (lane(job) === 'busy' || pendingWork(job)));
    return working || autoLimit() && jobs.some(job => !isOpen(job)) ? POLL_BUSY_MS : POLL_IDLE_MS;
  }
  function startPolling() {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      await refreshConnections();
      if (Date.now() - inboxCountAt > 15000) {inboxCountAt = Date.now();refreshInboxCount();}
      if (pollTimer !== null) startPolling();
    }, pollWait());
  }
  function close() {
    if (currentProfile && window.api && window.api.extensionRelease) window.api.extensionRelease(currentProfile.id).catch(() => {});
    driving = true;
    closeDetails();
    if (pollTimer !== null) clearTimeout(pollTimer);pollTimer = null;
    token++;
    currentProfile = null;
    saveLinks = null;
    editProfile = null;
  }

  // The open profile was changed in another window: its settings are shown as they are now.
  function refreshSettings(profile) {
    if (currentProfile && currentProfile === profile) syncAutoControls();
  }
  window.App.ExtensionWorkspace = { open, close, refreshSettings };
})();
