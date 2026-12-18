(() => {
  const version = 138;
  // A copy left in this page by the extension before it reloaded can no longer reach it, so it is
  // replaced, as an older version is.
  const alive=()=>{try {return !!chrome.runtime?.id;} catch (_) {return false;}};
  if (globalThis.ResumeApplyPage && globalThis.ResumeApplyPage.version===version && globalThis.ResumeApplyPage.alive?.()) return;
  // Controls you changed yourself on this page (real clicks and keys; the extension's own
  // fills are not counted). Kept across newer copies of these tools.
  const touched=globalThis.ResumeApplyTouched ||= new WeakSet();
  if(!globalThis.ResumeApplyTouchListening) {
    globalThis.ResumeApplyTouchListening=true;
    for(const name of ['input','change'])document.addEventListener(name,event=>{if(event.isTrusted && event.target instanceof Element)touched.add(event.target);},true);
  }
  // The control still shows what the page started with and you have not changed it: a
  // site default, such as a dropdown that opens on a real option, is not an answer.
  function preset(el,members,type) {
    members=members || [];
    if(touched.has(el) || members.some(member=>touched.has(member)))return false;
    if(type==='select' || type==='multiselect') {
      if(el.tagName!=='SELECT' || !el.selectedOptions.length)return false;
      const chosen=[...el.selectedOptions],defaults=[...el.options].filter(option=>option.defaultSelected);
      // With no option marked as the default, the browser shows the first one.
      return defaults.length?chosen.length===defaults.length && chosen.every(option=>option.defaultSelected):chosen.length===1 && el.selectedIndex===0;
    }
    if(type==='radio' || type==='checkbox') {
      if(!members.length || !members.every(member=>member.matches('input')))return false;
      return members.some(member=>member.checked) && members.every(member=>member.checked===member.defaultChecked);
    }
    return false;
  }
  const text = el => (el ? el.innerText || el.textContent || '' : '').replace(/\s+/g, ' ').trim();
  // A key pressed on a control as a person would: keydown and keyup, with keypress for Enter.
  const KEY_CODES = {Enter:13, Escape:27, ArrowUp:38, ArrowDown:40};
  const pressKey = (el, key, {press = false} = {}) => {
    const code = KEY_CODES[key], init = code ? {key, code:key, keyCode:code, which:code} : {key};
    for (const type of press ? ['keydown', 'keypress', 'keyup'] : ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, {...init, bubbles:true, cancelable:true, composed:true}));
  };
  // A list's first row that only says to choose ("Please select", "--None--"), though it has a
  // value of its own (Taleo): no answer, and none to offer.
  const placeholderOption = option => option.index === 0 && /^(?:[-\u2013\s]*(?:please )?(?:select|choose)(?: (?:one|an? (?:option|answer)|from (?:the )?list))?[-\u2013.\u2026\s]*|[-\u2013]+[-\u2013\s]*(?:none[-\u2013\s]*)?)$/i.test(text(option));
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const query = selectors => selectors.map(s => document.querySelector(s)).find(Boolean);
  const sites = [
    [/greenhouse\.io$/, 'greenhouse', '.job__description', '.job__title h1', '#application-form'],
    [/ashbyhq\.com$/, 'ashby', '[class*="jobDescription"], .ashby-job-posting-description', 'h1', '.ashby-application-form-container'],
    // Lever: the description, each list (What you'll do, Requirements) and the closing text
    // are separate sections.
    [/lever\.co$/, 'lever', '.content-wrapper .section-wrapper .section, .posting-page [data-qa="job-description"], .posting-page [data-qa="closing-description"]', '.posting-headline h2', '#application-form', true],
    [/myworkdayjobs\.com$|myworkdaysite\.com$/, 'workday', '[data-automation-id="jobPostingDescription"]', '[data-automation-id="jobPostingHeader"]', '[data-automation-id="applyFlowPage"]'],
    [/workable\.com$/, 'workable', '[data-ui="job-description"], [data-ui="job-requirements"], [data-ui="job-benefits"]', 'h1', 'form[data-ui="application-form"]', true],
    // SmartRecruiters draws its application as its own one-page form ("oneclick"); its posting
    // text is read from its API instead of the page (core.mjs), so only the form matters here.
    [/smartrecruiters\.com$/, 'smartrecruiters', '[class*="jobDescription" i], [class*="job-description" i], article, main', 'h1', 'form'],
    [/bamboohr\.com$/, 'bamboohr', '.BambooRichText, .job-description', 'h1', '#job-application-form'],
    [/rippling\.com$/, 'rippling', '[class*="job-description"], [class*="jobDescription"]', 'h1', 'form'],
    [/recruiterflow\.com$/, 'recruiterflow', '.job-description', 'h1', '.basic-info-inputs-container, .additional-info-inputs-container'],
    [/dover\.com$/, 'dover', '[class*="description" i]', 'h1', 'form'],
    [/gem\.com$/, 'gem', '[class*="description" i]', 'h1', 'form'],
    [/comeet\.(com|co)$/, 'comeet', '.position-description, .job-description', 'h1', 'form'],
    // HiBob: Summary, Responsibilities, Qualifications and Benefits, each its own section.
    [/hibob\.com$/, 'hibob', '[data-testid$="-overview-section"]', 'b-display-2[role="heading"], [role="heading"][aria-level="3"]', 'form', true],
    // Oracle Recruiting Cloud (Candidate Experience): Job Info, Job Description, About Us, each a
    // section with its own header. Its posting data holds only the description.
    [/oraclecloud\.com$/, 'oracle', '.job-details__section:has(> .job-details__description-header)', '.job-details__title, h1', 'form', true],
    [/deel\.com$/, 'deel', '[class*="richTextDisplay"]', 'h1', 'form'],
    // ADP's career sites (myjobs.adp.com): Job Description and its other sections, each a
    // cx-job-details-section; the page has no article or main to fall back on.
    // JobDiva's candidate portal (www1.jobdiva.com/portal): the description follows its "Job
    // Description" title; the page has no article or main.
    [/(?:^|\.)jobdiva\.com$/, 'jobdiva', '.row:has(.jd-desc-title) .notranslate, .jd-desc-title ~ .notranslate', '.jd-job-title', 'form, .modal-content', true],
    // Cornerstone (*.csod.com): the posting in an HTML viewer, with no article, main or name of its own.
    [/(?:^|\.)csod\.com$/, 'cornerstone', '.p-view-jobdetailsad .p-htmlviewer', 'h1[data-tag="ReqTitle"]', 'form', true],
    // ADP Workforce Now (workforcenow.adp.com): the posting in .job-description-data (its parent
    // .job-description-content also holds the Share menu and an accommodation notice), its title
    // an h2.job-description-title (an h1 there is a heading inside the description).
    [/(?:^|\.)adp\.com$/, 'adp', 'cx-job-details-section .section-content, #cx-job-details-page .section-content, .job-description-data', '.job-description-title, .title-content .text-4xl, .title-content .font-bold, h1', 'form', true],
  ];
  const adapter = sites.find(([pattern]) => pattern.test(location.hostname)) || [null, 'generic', 'article, main', 'h1', 'form'];
  // The user's own last click or key press. Everything the extension does is
  // synthetic (isTrusted false), so this separates the user's Submit from a
  // submit triggered by a dropdown the extension is operating.
  if(!globalThis.ResumeApplyUserInput) {
    const input=globalThis.ResumeApplyUserInput={at:0,target:null,key:''};
    for(const type of ['pointerdown','mousedown','click','keydown'])document.addEventListener(type,event=>{
      if(!event.isTrusted)return;
      Object.assign(input,{at:Date.now(),target:event.target,key:type==='keydown'?event.key:''});
    },true);
  }
  function userSubmit(event) {
    const {at,target,key}=globalThis.ResumeApplyUserInput || {};
    if(!target || Date.now()-at>1500)return false;
    const submitter=event.submitter;
    if(submitter && (submitter===target || submitter.contains(target)))return true;
    // Enter in a field of this form (implicit submission), or Space/Enter on its button.
    return ['Enter',' '].includes(key) && !!event.target?.contains?.(target);
  }
  // Postings often escape their HTML once more (&lt;p&gt;): parsed once, that is HTML again,
  // so it is parsed until no tags are left.
  const htmlTag=/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i;
  function htmlText(html) {
    let value = String(html);
    for (let pass = 0; pass < 4; pass++) {
      const doc = new DOMParser().parseFromString(value, 'text/html');
      doc.querySelectorAll('script,style,iframe').forEach(el => el.remove());
      doc.querySelectorAll('p,div,br,li,h1,h2,h3,h4,tr,ul,ol').forEach(el => el.append(doc.createTextNode('\n')));
      value = doc.body.textContent;
      if (!htmlTag.test(value)) break;
    }
    return value.replace(/[ \t ]+\n/g, '\n').replace(/\n[ \t ]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // Job board containers: iCIMS (.iCIMS_JobContainer), SAP SuccessFactors career sites (.jobDisplay)
  // and Paylocity (.job-preview-details).
  // They also hold Apply and Share buttons, FAQ links, footers and inline styles: those are left out.
  const BOARD_EXTRAS = '.iCIMS_JobOptions, .iCIMS_JobOptionsMobile, .iCIMS_Action_Button, .iCIMS_BroadcastJob, .iCIMS_Faq_Link, .iCIMS_PageFooter, .iCIMS_Navigation, .iCIMS_ErrorMsg, .iCIMS_Message, .iCIMS_Logo, .iCIMS_NoDisplay, .applylink, .btn-social-apply, .social-icons, #unifyJobFooter, .mobile-apply-btn, .preview-bottom-apply-btn, .apply-link-marker, .powered-by-paylo, [class*="aria-"][class*="-hidden"], script, style, button';
  function boardText(container) {
    const copy = container.cloneNode(true);
    copy.querySelectorAll(BOARD_EXTRAS).forEach(el => el.remove());
    return htmlText(copy.innerHTML);
  }
  // ---------- The job description on the page ----------
  // Text as the page shows it, one block per line, leaving out the application form's
  // controls, buttons and hidden parts (a collapsed "Show more" is opened first).
  const SKIP_TEXT='script,style,noscript,template,svg,button,select,textarea,input,option,[role="button"],[role="combobox"],[role="listbox"],[role="option"],[role="radiogroup"],[role="checkbox"],[aria-hidden="true"]';
  const BLOCK_TAG=/^(?:P|DIV|SECTION|ARTICLE|LI|UL|OL|H[1-6]|TR|TABLE|DD|DT|DL|BLOCKQUOTE|PRE|HEADER|FOOTER|BR|HR|FIGURE)$/;
  const FIELD_SELECTOR='input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="search"]):not([type="image"]):not([type="reset"]),select,textarea,[role="combobox"]';
  const fieldCount=root=>[...root.querySelectorAll(FIELD_SELECTOR)].filter(el=>el.type==='file' || el.type==='checkbox' || el.type==='radio' || visible(el)).length;
  function readable(root) {
    const out=[];
    const walk=node=>{
      if(node.nodeType===Node.TEXT_NODE){out.push(node.nodeValue);return;}
      if(node.nodeType!==Node.ELEMENT_NODE)return;
      if(node!==root) {
        if(node.matches(SKIP_TEXT))return;
        // A form inside the posting (the application below it) is not part of the JD.
        if(node.matches('form,fieldset') && fieldCount(node)>=2)return;
        const style=getComputedStyle(node);
        if(style.display==='none' || style.visibility==='hidden')return;
      }
      const block=BLOCK_TAG.test(node.tagName);
      if(block)out.push('\n');
      if(node.tagName==='LI')out.push('- ');
      for(const child of node.childNodes)walk(child);
      if(block)out.push('\n');
    };
    walk(root);
    return out.join('').replace(/[ \t\f\v ]+/g,' ').replace(/ *\n */g,'\n').replace(/^- *$/gm,'').replace(/\n{3,}/g,'\n\n').trim();
  }
  // "Show more" / "Read more" in or right after the posting opens the rest of it. Only a
  // button that expands text: never a link away, a submit button, or one inside a form.
  async function expandDescription(roots) {
    const name=el=>(text(el) || el.getAttribute('aria-label') || '').replace(/\s+/g,' ').trim();
    const more=/^(?:\+ ?)?(?:show|read|see|view|expand)(?: the)? (?:more|full|all|entire)(?: (?:job )?(?:details|description|info(?:rmation)?|text))?(?: ?[+…▼⌄›>]| ?\.{3})?$|^(?:more|expand|show full description)$/i;
    let clicked=0;
    const done=new Set();
    for(const root of roots.filter(Boolean)) {
      const scope=root.parentElement || root;
      for(const el of scope.querySelectorAll('button,[role="button"],a,summary,span[tabindex],div[tabindex]')) {
        if(clicked>=4)break;
        if(done.has(el) || !visible(el) || !more.test(name(el)) || el.getAttribute('aria-expanded')==='true' || el.closest('form') || el.matches('button[type="submit"]'))continue;
        if(el.matches('a[href]') && !/^(?:#|javascript:)/i.test(el.getAttribute('href') || ''))continue;
        done.add(el);
        try {el.click();clicked++;} catch (_) { /* leave it closed */ }
      }
      for(const details of root.querySelectorAll('details:not([open])'))details.open=true;
    }
    if(clicked)await new Promise(resolve=>setTimeout(resolve,500));
  }
  // Links on an application form that lead back to its posting.
  function postingLinks() {
    const name=el=>(text(el) || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g,' ').trim();
    const wanted=/^(?:(?:view|see|read|show|open)(?: the)?(?: full)? (?:job|position|role|posting|job posting)(?: description| details| posting)?|(?:back|return) to (?:the )?(?:job|position|role|posting|job posting|job description|job details)|job (?:description|details|posting)|(?:view|see) (?:the )?(?:full )?description)$/i;
    const here=location.href.split('#')[0];
    const links=[...document.querySelectorAll('a[href]')].filter(a=>visible(a) && wanted.test(name(a))).map(a=>a.href);
    const canonical=document.querySelector('link[rel="canonical"]')?.href || document.querySelector('meta[property="og:url"]')?.content || '';
    if(canonical)links.push(canonical);
    return [...new Set(links.filter(link=>/^https?:/i.test(link) && link.split('#')[0]!==here))].slice(0,4);
  }
  // A phone box holding only the country code the site put there ("+1", ADP's Mobile Number) is
  // still empty; a box that asks for the code itself is not.
  function dialCodeOnly(el,field) {
    if(!(el.type==='tel' || /phone|mobile|cell/i.test(field.label || '')) || /code/i.test(field.label || ''))return false;
    return /^\+\s?\d{1,4}$/.test(String(fieldText(el) || '').trim());
  }
  // A bot check standing in front of the site (Cloudflare: "Performing security verification",
  // "Just a moment...", "Verify you are human"): nothing of the posting or the form is there yet.
  const BOT_CHECK=/performing security verification|checking (?:if the site connection is secure|your browser)|verify(?:ing)? (?:that )?you are (?:a )?(?:human|not a (?:bot|robot))|just a moment\.\.\.|attention required!? ?\| ?cloudflare|enable javascript and cookies to continue|security service to protect against malicious bots/i;
  const botCheck=()=>{const said=String(document.body?.innerText || '');return said.length<2500 && BOT_CHECK.test(`${document.title} ${said}`);};
  // The site's server failing to answer (CloudFront "504 Gateway Timeout ... The request could not
  // be satisfied", 502 Bad Gateway, 503 Service Unavailable): a short page with that and nothing else.
  // Boxes a person types or chooses in: not hidden fields and not buttons drawn as inputs.
  const TYPED_INPUT='input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"])';
  const SERVER_DOWN=/\b(?:50[0234]|429)\b[^\n]{0,40}\b(?:gateway time-?out|bad gateway|service (?:temporarily )?unavailable|internal server error|too many requests)\b|the request could not be satisfied|\b(?:gateway time-?out|bad gateway|service (?:temporarily )?unavailable)\b/i;
  const serverDown=()=>{const said=String(document.body?.innerText || '');if(said.length>2500)return '';const found=(document.title+'\n'+said).match(SERVER_DOWN);return found?(said.match(/\b(?:50[0234]|429)\b[^\n]{0,40}/) || [found[0]])[0].trim().slice(0,60):'';};
  async function job() {
    const down=serverDown();
    if(down)return {title:'',company:'',description:'',source:adapter[1],found:'server-down',serverDown:down,url:location.href,fields:0,postingLinks:[]};
    if(botCheck())return {title:'',company:'',description:'',source:adapter[1],found:'bot-check',botCheck:true,url:location.href,fields:0,postingLinks:[]};
    const walk = value => {
      if (!value || typeof value !== 'object') return null;
      if ([].concat(value['@type'] || []).includes('JobPosting')) return value;
      for (const item of (Array.isArray(value) ? value : [].concat(value['@graph'] || []))) {const found = walk(item);if (found) return found;}
      return null;
    };
    let posting;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {posting = walk(JSON.parse(script.textContent));} catch (_) {continue;}
      if (posting && posting.description) break;
    }
    // Job boards whose posting sits in a container of their own, on any employer's domain.
    const board = () => [...document.querySelectorAll('.iCIMS_JobContainer, .iCIMS_InfoMsg_Job, .jobDisplay, .job-preview-details')].filter(visible).sort((a,b) => text(b).length - text(a).length)[0];
    const siteMatches = () => adapter[1] === 'generic' ? [] : [...document.querySelectorAll(adapter[2])].filter(visible);
    await expandDescription([board(), ...siteMatches(), ...document.querySelectorAll('[class*="description" i], [id*="description" i]')].slice(0,6));
    const boardDescription = board();
    // Every section the site splits the posting into, a section nested in another once.
    const all = siteMatches();
    const sections = adapter[5] ? all.filter(el => !all.some(other => other !== el && other.contains(el))) : all.slice(0,1);
    const fromSite = boardDescription ? boardText(boardDescription) : sections.map(readable).filter(Boolean).join('\n\n');
    const fromPosting = posting ? htmlText(posting.description || '') : '';
    // A guess from the page: the longest description-like block. Blocks holding the
    // application form are read without it.
    const candidates = [...document.querySelectorAll('[class*="description" i], [id*="description" i], [class*="job-details" i], [class*="posting" i], article, main, [role="main"]')]
      .filter(el => visible(el) && !el.matches('input,textarea,select,meta,label,script,style')).map(readable).filter(Boolean).sort((a,b) => b.length - a.length);
    // The site's container and its posting data each can hold only part of the JD (a
    // container showing one section, posting data without the requirements): the fuller wins.
    let description = '', found = 'page';
    if (fromSite && fromSite.length >= fromPosting.length * 0.9) {description = fromSite;found = 'site';}
    else if (fromPosting) {description = fromPosting;found = 'posting';}
    else {
      description = candidates[0] || '';
      // A short block named "description" can be one small part of the posting (block.xyz: only
      // its pay box is named so). The first box around it that holds a whole posting is read
      // instead, short of one that takes in the site's menus, footer or the application form.
      if (description && description.length < 1500) {
        const part = [...document.querySelectorAll('[class*="description" i], [id*="description" i], [class*="job-details" i], [class*="posting" i], article, main, [role="main"]')].find(el => visible(el) && readable(el) === description);
        for (let box = part?.parentElement; box && box !== document.body; box = box.parentElement) {
          if (box.querySelector('nav,footer,[role="navigation"],[role="contentinfo"]') || box.querySelectorAll('input:not([type="hidden"]),textarea,select').length > 2) break;
          const whole = readable(box);
          if (whole.length >= 1500 && whole.length >= description.length * 2) {description = whole;break;}
        }
      }
    }
    // Tags shown as text on the page itself (a site that escaped its own HTML).
    if (htmlTag.test(description)) description = htmlText(description);
    const company = posting && posting.hiringOrganization && posting.hiringOrganization.name || (/ at (.+)$/.exec(document.title) || [])[1] || '';
    // Form fields on the page and links back to the posting: the background uses them to
    // tell an application form from a posting and to find the posting.
    // A posting's reference number drawn inside its title (JobDiva: "Data Engineer #26-08585") is not part of it.
    // A Greenhouse job shown on the company's own site (?gh_jid=...): its board is named by the
    // script or frame that shows it, and the full posting is in Greenhouse's public API.
    const greenhouseJob = (() => {
      let id = '';try {id = new URL(location.href).searchParams.get('gh_jid') || '';} catch (_) {return null;}
      if (!/^\d+$/.test(id)) return null;
      for (const el of document.querySelectorAll('script[src*="greenhouse.io/embed"],iframe[src*="greenhouse.io/embed"]')) {
        try {const name = new URL(el.src).searchParams.get('for');if (/^[\w-]+$/.test(name || '')) return {board:name, id};} catch (_) { /* not a link */ }
      }
      return null;
    })();
    return {greenhouseJob, title:posting && posting.title || (adapter[1]==='adp'?adapter[3].split(',').map(sel=>text(document.querySelector(sel.trim()))).find(Boolean) || '':text(document.querySelector(adapter[3]))).replace(/\s*#\s*[\w-]*\d[\w-]*$/, '') || document.title, company, description:description.slice(0,200000), source:adapter[1], found, url:location.href, fields:fieldCount(document), postingLinks:postingLinks()};
  }
  // Text fields nobody can see or reach are bot traps, even when they have a
  // layout box. Choice and file inputs are often visually hidden on purpose.
  function trapField(el) {
    if(!el.matches('input,textarea') || ['radio','checkbox','file'].includes(el.type))return false;
    if(/honey.?pot|beecatcher/i.test(`${el.name} ${el.id} ${el.getAttribute('data-automation-id') || ''}`) || el.closest('[aria-hidden="true"]') && el.tabIndex<0)return true;
    if(/robots only|leave (?:this|it) (?:field )?(?:blank|empty)/i.test(label(el)))return true;
    const box=el.getBoundingClientRect();
    if(box.right+scrollX<=0 || box.bottom+scrollY<=0)return true;
    for(let node=el.parentElement,depth=0;node && depth<6 && node!==document.body;node=node.parentElement,depth++) {
      const area=node.getBoundingClientRect();
      if((area.width<=1 || area.height<=1) && getComputedStyle(node).overflow!=='visible')return true;
    }
    return false;
  }
  // Choices and text boxes drawn without native inputs (a div with role="checkbox", a
  // contenteditable box) are questions too.
  const ariaChoices='[role="checkbox"],[role="radio"],[role="switch"]';
  const editableSelector='[contenteditable]:not([contenteditable="false"])';
  const scanSelector=`input,textarea,select,[role="combobox"],[role="radiogroup"],${ariaChoices},${editableSelector}`;
  const questionControls=`input:not([type="hidden"]),select,textarea,[role="combobox"],[role="radiogroup"],${ariaChoices},${editableSelector}`;
  const editableBox=el=>!!el && !el.matches('input,textarea,select') && el.isContentEditable;
  const fieldText=el=>editableBox(el)?text(el):el.value;
  // An id is looked up where the control lives: inside a web component's shadow root, its ids
  // are its own.
  const byId = (el, id) => {const home = el.getRootNode?.();return (home && home !== document && home.getElementById?.(id)) || document.getElementById(id);};
  // A choice's words: its own, or the ones it draws inside its shadow root (ADP's
  // <sdf-radio-button> shows "Yes" there and holds no text itself).
  const choiceName = el => text(el) || ariaName(el) || text(el.shadowRoot?.querySelector('[part~="label"],label,.label-container')) || el.getAttribute('label') || '';
  const ariaName = el => (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id => text(byId(el, id))).filter(Boolean).join(' ') || el.getAttribute('aria-label') || '';
  // A trailing * is the only sign of a required question on many forms.
  let labelStarred=false;
  // "(required)" written after the question (Paylocity) says the same.
  const cleanLabel = value => {labelStarred=/(?:[*]|\(\s*required\s*\))\s*$/i.test(value);return value.replace(/(?:\s*(?:[*]|\(\s*required\s*\)))+\s*$/i, '').slice(0,1000);};
  // A control nested in its <label> must not contribute its option text to the question.
  function ownText(node) {
    // Nor must what a drawn dropdown shows as chosen ("State WA"): the question would read
    // differently after every choice.
    const nested='select,textarea,[role="listbox"],.pcty-input-select-full-container';
    if(!node.querySelector(nested))return text(node);
    const copy=node.cloneNode(true);copy.querySelectorAll(nested).forEach(child=>child.remove());
    return text(copy);
  }
  // Nearest text before a control, for questions with no programmatic label.
  // Stops at another control (a previous question) or a page/section heading.
  function precedingText(el) {
    for(let node=el,depth=0;node && depth<4 && !node.matches('form,body');node=node.parentElement,depth++) {
      let nearest=true;
      for(let prev=node.previousSibling;prev;prev=prev.previousSibling) {
        if(prev.nodeType===3){const value=prev.textContent.replace(/\s+/g,' ').trim();if(value)return value;continue;}
        if(prev.nodeType!==1 || prev.matches('script,style,template,button,'+popupSelector) || !visible(prev))continue;
        // A small heading right above the field is its question (Breezy); a section title is not.
        if(nearest && prev.matches('h3,h4,h5,h6') && !prev.querySelector(questionControls)){const value=text(prev);if(value)return value.length<=500?value:'';}
        nearest=false;
        if(prev.matches('h1,h2,h3,'+questionControls) || prev.querySelector(questionControls))return '';
        const value=text(prev);
        if(value)return value.length<=500?value:'';
      }
    }
    return '';
  }
  // The text above a file box, past its own "Choose File / No file selected" widget.
  const fileWidgetText=/^(?:choose|select|browse|upload|attach|drop|drag)\b.*|^no file(?:s)? (?:selected|chosen)$/i;
  function fileQuestion(el) {
    for(let node=el,depth=0;node && depth<4 && !node.matches('form,body');node=node.parentElement,depth++) {
      for(let prev=node.previousElementSibling;prev;prev=prev.previousElementSibling) {
        if(!visible(prev) || prev.matches('script,style,template'))continue;
        if(prev.querySelector('input:not([type="hidden"]),select,textarea'))return '';
        const value=text(prev);
        if(!value || fileWidgetText.test(value) || prev.querySelector('button') && /choose file|no file/i.test(value))continue;
        return value.length<=200?value:'';
      }
    }
    return '';
  }
  function label(el) {
    if (onTaleo() && el.name === 'indivWithDisability') {labelStarred=!!el.required;return 'Voluntary Self-Identification of Disability';}
    // Taleo names its signature boxes for its own script only.
    if (onTaleo() && /^candESignature(?:Date)?$/i.test(el.name || '')) {labelStarred=!!el.required;return /date$/i.test(el.name) ? 'Candidate eSignature Date' : 'Candidate eSignature';}
    const block = el.closest('[data-automation-id^="formField-"], .ashby-application-form-field-entry, .application-question, .form-group, fieldset, [role="group"], [role="radiogroup"]');
    const blockLabel = block && text(block.querySelector('legend, .ashby-application-form-question-title, .application-label, .question-title, label'));
    const labelled = [...(el.labels || [])].map(ownText).join(' ');
    // A block holding other questions too (Pinpoint's "1. Personal Details" fieldset, Recruitee's
    // "My information") is a section: its legend is the section's title, not this question.
    const crowded = !!block && block.matches('fieldset,[role="group"]') && [...block.querySelectorAll(questionControls)].some(other => other !== el && !el.contains(other) && !other.contains(el) && !['radio','checkbox','hidden'].includes(other.type) && visible(other) && !(el.name && other.name === el.name) && !(other.matches('input') && validationOnly(other)));
    // A dropdown button's own name repeats its current choice (Workday: "Country United States
    // of America Required"), so the question is its <label>: the same text before and after a choice.
    const shadow = el.matches('button[aria-haspopup],[role="button"][aria-haspopup]') && shadowSelectOf(el);
    const menu = el.matches('button[aria-haspopup],[role="button"][aria-haspopup]') && (labelled || shadow && [...(shadow.labels || [])].map(ownText).join(' ') || (crowded ? '' : blockLabel));
    // A name that ends with the control's current choice ("Select country calling code: United
    // Kingdom") is named without it, so the question reads the same after a choice.
    const shown = el.matches('button,[role="button"],[role="combobox"]') ? text(el) : '';
    let aria = ariaName(el);
    // Rippling's own questions: the words stand above the field, and the control is named only
    // "Select" (or by a random code). Every such question read the same, and took each other's answers.
    const ripple = (!aria || /^(?:select|search|textbox)$/i.test(aria)) && !(el.labels || []).length && ripplingQuestion(el);
    if (ripple) return cleanLabel(ripple);
    if (shown && aria.length > shown.length && aria.endsWith(shown)) aria = aria.slice(0, -shown.length).replace(/[\s:,–—-]+$/, '') || aria;
    const direct = menu || aria || labelled;
    // A date split into parts (Workday: Month / Day / Year) names only the part; the question is on its block.
    if(direct && blockLabel && el.getAttribute('role')==='spinbutton' && !normalized(direct).includes(normalized(cleanLabel(blockLabel)))) {
      const head=cleanLabel(blockLabel),starred=labelStarred,result=cleanLabel(`${head} - ${direct}`);
      labelStarred=starred || labelStarred;return result;
    }
    const zoho = !direct && zohoLabel(el);
    if(zoho){const starred=zoho.required,result=cleanLabel(zoho.name);labelStarred=starred || labelStarred;return result;}
    // In a section, the question is the <label> just above the control.
    let own = !direct && (!block || crowded) ? looseLabel(el) : '';
    // Still nothing, in a section: the text just above the control. A phone number's country
    // picker sits under the phone's own label (Recruitee): it is named as that number's code.
    if (!own && crowded) {
      const near = precedingText(el);
      if (near && near.length <= 120) own = /country|dial|calling ?code|flag/i.test(`${el.id} ${el.getAttribute('name') || ''} ${el.className || ''}`) && /phone|mobile/i.test(near) ? `${near.replace(/\s*[*]\s*$/, '')} - country code` : near;
    }
    return cleanLabel(rangeEnd(el, direct || own || blockLabel || precedingText(el)) || hostLabel(el) || el.placeholder || el.name || el.id || 'Unlabelled field');
  }
  function ripplingQuestion(el) {
    if (!/(?:^|\.)rippling\.com$/.test(location.hostname)) return '';
    const box = el.closest('[data-testid="field"]');
    if (!box || box.querySelector('[id$="-label"]')) return '';
    const above = box.previousElementSibling;
    return above && !above.querySelector(questionControls) && text(above) || '';
  }
  // The second box of a range is called only "to" (Paylocity's Salary Range): it is named after
  // the first. Workday's From / To dates are told apart by their own block.
  function rangeEnd(el, name) {
    if (!name || onWorkday() || !/^to\s*(?:[*]|\(\s*required\s*\))?$/i.test(name)) return name;
    for (let node = el.closest('.form-group') || el.parentElement, depth = 0; node && depth < 4 && !node.matches('form,body'); node = node.parentElement, depth++) {
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
        const first = [...(prev.matches('label') ? [prev] : prev.querySelectorAll('label'))].map(text).filter(Boolean).at(-1);
        if (first && first !== name) return first.replace(/(?:\s*(?:[*]|\(\s*required\s*\)))+\s*$/i, '') + ' - ' + name;
      }
    }
    return name;
  }
  // A control inside a web component (SmartRecruiters' spl-input label="First name") is named
  // on the component itself: its label attribute, or the <label> it holds in the page.
  function hostLabel(el) {
    const hosts = [];
    for (let home = el.getRootNode?.(), depth = 0; home && home !== document && home.host && depth < 4; home = home.host.getRootNode?.(), depth++) hosts.push(home.host);
    // A name or title on any of the components around it comes before a placeholder ("MM/DD/YYYY")
    // of the inner one (SuccessFactors' date picker: title="Today's Date" outside, a placeholder inside).
    for (const host of hosts) {
      const named = host.getAttribute('label') || host.getAttribute('aria-label') || host.getAttribute('title') || text(host.querySelector(':scope > label,:scope > [slot="label"]'));
      if (named) return named;
    }
    return hosts.map(host => host.getAttribute('placeholder')).find(Boolean) || '';
  }
  // A <label> not tied to its control (no "for"), just above it: the control's question.
  function looseLabel(el) {
    for(let node=el,depth=0;node && depth<6 && !node.matches('form,body,fieldset');node=node.parentElement,depth++) {
      for(let prev=node.previousElementSibling;prev;prev=prev.previousElementSibling) {
        if(prev.matches('label') && !prev.htmlFor && !prev.querySelector(questionControls)){const value=ownText(prev);if(value)return value.length<=500?value:'';}
        // The same question drawn twice (Pinpoint: a styled dropdown, then a plain one sharing its id).
        if(el.id && prev.querySelector(`[id="${CSS.escape(el.id)}"]`))continue;
        if(prev.matches(questionControls) || prev.querySelector(questionControls))return '';
      }
    }
    return '';
  }
  // ---------- Workday's work experience and education ----------
  // Workday's My Experience step repeats one block per job (Job Title, Company, Location, I
  // currently work here, From, To, Role Description) and per school (School or University,
  // Degree, Field of Study, From, To), and its resume parser fills them in, often with the title,
  // company and location in the wrong boxes. Each of these fields is tagged with its section
  // ('work' or 'education'), its entry (in page order) and its part, so background.js can set
  // them from the resume and the profile.
  const onWorkday = () => /myworkdayjobs\.com$|myworkdaysite\.com$/.test(location.hostname);
  const HISTORY = {
    work: {anchor: 'title', other: 'company', heading: /^work experience\b/i, avoid: /school|university|degree|field ?of ?study|fieldofstudy/i,
      parts: [['title',/job ?title|jobtitle/i],['company',/company|employer/i],['current',/currently ?work|currentlywork/i],
        ['start',/\bfrom\b|start ?date|startdate/i],['end',/\bto\b|end ?date|enddate/i],['location',/location/i],['description',/description|responsibilit/i]]},
    education: {anchor: 'school', other: 'degree', heading: /^education\b/i, avoid: /job ?title|jobtitle|company/i,
      parts: [['school',/school|universit|institution/i],['field',/field ?of ?study|fieldofstudy|major|discipline/i],['degree',/degree/i],
        ['start',/\bfrom\b|first ?year|firstyear|start/i],['end',/\bto\b|last ?year|lastyear|end ?date|enddate|graduat/i],['gpa',/\bgpa\b|grade ?average|overall ?result/i]]},
  };
  const automationHint = el => {
    const block = el.closest('[data-automation-id^="formField-"]');
    return [block?.getAttribute('data-automation-id') || '', el.getAttribute('data-automation-id') || '', el.id || '', el.name || ''].join(' ');
  };
  // Which part of a job or school entry a control is: by Workday's own ids first, then by label.
  function historyPart(section, el, name) {
    const parts = HISTORY[section].parts, hint = automationHint(el);
    return parts.find(([, pattern]) => pattern.test(hint))?.[0] || parts.find(([, pattern]) => pattern.test(name || ''))?.[0] || null;
  }
  const experiencePart = (el, name) => historyPart('work', el, name);
  const anchorBoxes = section => [...document.querySelectorAll('input')].filter(input => visible(input) && historyPart(section, input, label(input)) === HISTORY[section].anchor);
  // The block of one job (or school): the nearest container holding exactly one Job Title (or
  // School) and its Company (or Degree), and nothing of the other section.
  function historyEntry(section, el, anchors = anchorBoxes(section)) {
    const {other, avoid} = HISTORY[section];
    for (let node = el.parentElement, depth = 0; node && depth < 14 && node !== document.body; node = node.parentElement, depth++) {
      const inside = anchors.filter(anchor => node.contains(anchor));
      if (inside.length > 1) return null;
      if (inside.length !== 1) continue;
      const controls = [...node.querySelectorAll('input,textarea,select,button[aria-haspopup]')];
      if (controls.some(control => avoid.test(`${automationHint(control)} ${label(control)}`))) return null;
      if (controls.some(control => control !== inside[0] && historyPart(section, control, label(control)) === other)) return {node, index: anchors.indexOf(inside[0])};
    }
    return null;
  }
  // Paylocity lists the jobs and schools it read from the resume too; its ids say which entry and
  // which part a box is. The parts no resume holds (company website and phone, its address,
  // reason for leaving) are tagged 'other' and left as they are.
  const onPaylocity = () => /(?:^|\.)paylocity\.com$/.test(location.hostname);
  const PAYLOCITY_PARTS = {companyName:'company', position:'title', responsibilities:'description', currentlyWorkingHere:'current', startDate:'start', endDate:'end',
    name:'school', areaOfStudy:'field', degreeId:'degree', graduationDate:'end'};
  function paylocitySlot(el) {
    const id = el.id || comboInput(el)?.id || '';
    const address = /^public-candidate-(work|education)-history-address-(\d+)-/.exec(id);
    if (address) return {section: address[1], index: +address[2], key: 'other', part: null};
    const found = /^(?:txt-)?(work|education)History[.-](\w+)[.-](\d+)$/.exec(id);
    if (!found) return null;
    const key = PAYLOCITY_PARTS[found[2]] || 'other';
    return {section: found[1], index: +found[3], key, part: key === 'start' || key === 'end' ? 'whole' : null};
  }
  // What the form holds now. Paylocity reads an uploaded resume for some seconds, then draws the
  // form again with what it found, over anything typed meanwhile.
  const paylocityForm = () => [...document.querySelectorAll('input,textarea,.input-select-input-single-value,.react-tagsinput-tag')].map(el => `${el.id}=${el.matches('input,textarea') ? el.type === 'file' ? '' : el.value : text(el)}`).join('|');
  const paylocityEntries = section => new Set([...document.querySelectorAll('input')].map(paylocitySlot).filter(slot => slot?.section === section).map(slot => slot.index)).size;
  async function setPaylocityCount(section, count) {
    const named = button => text(button).replace(/\s+/g, ' ').trim();
    const buttons = pattern => [...document.querySelectorAll('button')].filter(button => visible(button) && pattern.test(named(button)));
    const [add, remove] = section === 'work' ? [/^add work history$/i, /^delete this work history$/i] : [/^add education(?: history)?$/i, /^delete this education(?: history)?$/i];
    for (let guard = 0; guard < 12 && paylocityEntries(section) !== count; guard++) {
      const before = paylocityEntries(section), button = before > count ? buttons(remove).at(-1) : buttons(add)[0];
      if (!button) break;
      button.click();
      for (let tries = 0; tries < 15 && paylocityEntries(section) === before; tries++) await pause(100);
      if (paylocityEntries(section) === before) break;
    }
    return {count: paylocityEntries(section)};
  }
  function experienceSlot(el, name, anchorsBySection) {
    if (onPaylocity()) return paylocitySlot(el);
    if (!onWorkday()) return null;
    for (const section of Object.keys(HISTORY)) {
      const key = historyPart(section, el, name);
      if (!key) continue;
      const entry = historyEntry(section, el, anchorsBySection?.[section]);
      if (!entry) continue;
      const words = `${el.getAttribute('data-automation-id') || ''} ${el.getAttribute('aria-label') || ''} ${name}`;
      const part = key === 'start' || key === 'end' ? (/month/i.test(words) ? 'month' : /\bday\b|dateSectionDay/i.test(words) ? 'day' : /year/i.test(words) ? 'year' : null) : null;
      // A From / To is a date box: "Type to Add Skills" only shares the word "to".
      if ((key === 'start' || key === 'end') && !part && !el.closest('[data-automation-id*="date" i]') && !/date|year|^\s*(?:from|to)\s*\*?\s*$/i.test(name || '')) continue;
      return {section, index: entry.index, key, part};
    }
    return null;
  }
  const historyEntries = (section, anchors = anchorBoxes(section)) => anchors.map(anchor => historyEntry(section, anchor, anchors)?.node).filter(Boolean);
  // Makes the form list `count` jobs (or schools): Add / Add Another is pressed for a missing
  // one, and an entry beyond the resume's (the parser invents some) is deleted from the end.
  async function setHistoryCount(section, count) {
    if (onPaylocity() && HISTORY[section]) return setPaylocityCount(section, count);
    if (!onWorkday() || !HISTORY[section]) return {count: 0};
    const named = button => (text(button) || button.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    for (let guard = 0; guard < 12 && historyEntries(section).length > count; guard++) {
      const last = historyEntries(section).at(-1);
      const remove = [...last.querySelectorAll('button')].find(button => visible(button) && (/^(?:delete|remove)\b/i.test(named(button)) || /delete|remove/i.test(button.getAttribute('data-automation-id') || '')));
      if (!remove) break;
      pressButton(remove);await pause(900);
    }
    const topic = section === 'work' ? /work experience/i : /education/i;
    for (let guard = 0; guard < 12 && historyEntries(section).length < count; guard++) {
      const heading = [...document.querySelectorAll('h2,h3,h4,legend,[role="heading"]')].find(node => visible(node) && HISTORY[section].heading.test(text(node)));
      let add = [...document.querySelectorAll('button')].find(button => visible(button) && new RegExp(`add.{0,20}${topic.source}`, 'i').test(named(button)));
      for (let node = heading?.parentElement, depth = 0; !add && node && depth < 6 && node !== document.body; node = node.parentElement, depth++) {
        add = [...node.querySelectorAll('button')].find(button => visible(button) && /^add(?: another)?$/i.test(named(button)));
      }
      if (!add) break;
      pressButton(add);await pause(1100);
    }
    return {count: historyEntries(section).length};
  }
  // ---------- Workday's dates ----------
  // Workday keeps a date in parts (month, day, year boxes) and only counts it once a date is chosen
  // in its calendar: typed parts alone leave the field incomplete. Once every part has a value, the
  // calendar is opened, moved to that year (or month), and its month (or day) card clicked.
  const MONTH_ABBR = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  // ---------- Date boxes ----------
  // A whole date in one box, in the order its placeholder shows ("MM/DD/YYYY", "yyyy-mm-dd"),
  // or the browser's own date box. Workday's Month / Day / Year parts are not.
  function dateBoxFormat(el) {
    if (el.type === 'date') return 'YYYY-MM-DD';
    // Inside a date-picker component, the shape it shows is on the component.
    if (!el.getAttribute('placeholder')) {for (let home = el.getRootNode?.(), d = 0; home?.host && d < 4; home = home.host.getRootNode?.(), d++) {const shape = String(home.host.getAttribute('placeholder') || '').trim().toUpperCase();if (/^(?:MM\/DD\/YYYY|DD\/MM\/YYYY|YYYY-MM-DD)$/.test(shape)) return shape;}}
    if (el.getAttribute('role') === 'spinbutton') return null;
    const shape = String(el.getAttribute('placeholder') || '').trim().toUpperCase();
    return /^(?:M\/D\/YY|MM([\/.-])DD\1YYYY|DD([\/.-])MM\2YYYY|YYYY([\/.-])MM\3DD)$/.test(shape) ? shape : null;
  }
  // "M/D/YY" (Taleo's signature date) is 12/6/26.
  const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const formatDate = (date, shape) => shape.replace(/YYYY|YY|MM|M|DD|D/g, part => {
    const value = String(part[0] === 'Y' ? date.getFullYear() : part[0] === 'M' ? date.getMonth() + 1 : date.getDate());
    return part === 'YY' ? value.slice(-2) : part.length === 2 ? value.padStart(2, '0') : value;
  });
  // The answer as a date: written in any common way, or as "Immediately" (today) or "2 weeks"
  // (that long from today). Nothing it cannot read as a date.
  function dateAnswer(answer, shape) {
    const value = answer.trim(), today = startOfDay(new Date());
    let date = null, found;
    const counts = {one:1,two:2,three:3,four:4,five:5,six:6};
    if (/^(?:immediately|asap|as soon as possible|now|today|right away|any ?time|upon offer)\b/i.test(value)) date = today;
    else if ((found = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) date = new Date(+found[1], +found[2] - 1, +found[3]);
    else if ((found = value.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) {
      // Month first, as US forms write it, unless the first number cannot be a month.
      const [first, second] = [+found[1], +found[2]], dayFirst = first > 12 || /^DD/.test(shape) && second <= 12;
      date = new Date(+found[3], (dayFirst ? second : first) - 1, dayFirst ? first : second);
    } else if ((found = value.match(/^(\d+|one|two|three|four|five|six)\s*weeks?\b/i))) date = new Date(today.getTime() + (counts[found[1].toLowerCase()] || +found[1]) * 7 * 86400000);
    else if (/\b\d{4}\b/.test(value) && /[a-z]{3}/i.test(value) && !Number.isNaN(Date.parse(value))) date = startOfDay(new Date(Date.parse(value)));
    return date && !Number.isNaN(date.getTime()) ? {date, text: formatDate(date, shape)} : null;
  }
  const dateHint = box => `${box.getAttribute('data-automation-id') || ''} ${box.getAttribute('aria-label') || ''} ${box.id || ''}`;
  // Which part of a date a Workday box holds: 'month', 'day', 'year' or ''.
  const datePartKind = box => /month/i.test(dateHint(box)) ? 'month' : /\bday\b|dateSectionDay/i.test(dateHint(box)) ? 'day' : /year/i.test(dateHint(box)) ? 'year' : '';
  // The date each Workday box was asked to hold: {month, day, year}, by its wrapper.
  const datesAsked = new WeakMap();
  // Puts right what the calendar left (the day beside the one wanted, a digit lost while typing):
  // each part is stepped to its value with the arrow keys, as Workday's own boxes allow.
  async function correctWorkdayDate(wrap, kind, want) {
    const now = box => parseInt(box.getAttribute('aria-valuenow') || box.getAttribute('aria-valuetext') || box.value || '', 10);
    const parts = () => [...wrap.querySelectorAll('[role="spinbutton"]')].filter(box => kind(box) && Number.isFinite(want[kind(box)]));
    for (let round = 0; round < 2 && parts().some(box => now(box) !== want[kind(box)]); round++) {
      // Year and month first: they decide which days there are.
      for (const name of ['year', 'month', 'day']) {
        const find = () => parts().find(box => kind(box) === name);
        for (let guard = 0; guard < 40; guard++) {
          const box = find();if (!box) break;
          const held = now(box);
          if (held === want[name]) break;
          if (!Number.isFinite(held) || Math.abs(held - want[name]) > 31) {focusControl(box);setValue(box, String(want[name]));await pause(80);if (now(find() || box) !== want[name]) break;continue;}
          const key = held < want[name] ? 'ArrowUp' : 'ArrowDown';
          focusControl(box);
          pressKey(box, key);
          await pause(40);
          if (now(find() || box) === held) break;
        }
        const box = find();if (box) blurControl(box);
      }
      await pause(120);
    }
    const wrong = parts().find(box => now(box) !== want[kind(box)]);
    if (wrong) throw new Error(`The date shows ${now(wrong) || 'nothing'} for its ${kind(wrong)} instead of ${want[kind(wrong)]}. Set it on the page.`);
  }
  // A Workday date the page calls invalid ("Invalid Date: 12//2012") although each of its boxes
  // shows its part: Workday kept an earlier, broken entry. The date is entered again through
  // Workday's own keys (the day stepped away and back), so the site takes it from the boxes.
  async function redoInvalidDates() {
    if (!onWorkday()) return {redone:0};
    const kind = datePartKind;
    const now = box => parseInt(box.getAttribute('aria-valuenow') || box.getAttribute('aria-valuetext') || box.value || '', 10);
    let redone = 0;
    for (const wrap of [...document.querySelectorAll('[data-automation-id="dateInputWrapper"]')].filter(visible)) {
      const field = wrap.closest('fieldset,[data-automation-id^="formField-"],[data-fkit-id]');
      const alert = field && [...field.querySelectorAll('[data-automation-id="inputAlert"],[role="alert"]')].map(text).find(said => /invalid date/i.test(said));
      if (!alert) continue;
      const boxes = [...wrap.querySelectorAll('[role="spinbutton"]')].filter(kind);
      const want = {};
      for (const box of boxes) want[kind(box)] = now(box);
      // A part left empty is the fill's to put in; only a whole date is entered again.
      if (!boxes.length || boxes.some(box => !Number.isFinite(want[kind(box)]))) continue;
      const step = boxes.find(box => kind(box) === 'day') || boxes.find(box => kind(box) === 'month') || boxes[0];
      focusControl(step);
      pressKey(step, 'ArrowDown');await pause(60);
      pressKey(step, 'ArrowUp');await pause(60);
      blurControl(step);await pause(120);
      await correctWorkdayDate(wrap, kind, want);
      redone++;
    }
    return {redone};
  }
  async function commitWorkdayDate(el) {
    if (!onWorkday()) return;
    const wrap = el.closest('[data-automation-id="dateInputWrapper"]') || el.closest('[data-automation-id^="formField-"]');
    if (!wrap) return;
    const boxes = [...wrap.querySelectorAll('[role="spinbutton"]')];
    const kind = datePartKind;
    const want = {};
    const asked = datesAsked.get(wrap) || {};
    if (kind(el)) {const typed = parseInt(el.dataset.resumeApplyPart || '', 10);if (Number.isFinite(typed)) asked[kind(el)] = typed;datesAsked.set(wrap, asked);}
    for (const box of boxes) if (kind(box)) want[kind(box)] = asked[kind(box)] ?? parseInt(box.value || box.getAttribute('aria-valuenow') || box.getAttribute('aria-valuetext') || '', 10);
    // Not until every part is in: the year is filled last.
    if (!Number.isFinite(want.year) || boxes.some(box => kind(box) && !Number.isFinite(want[kind(box)]))) return;
    const button = wrap.querySelector('[data-automation-id="dateIcon"],[data-automation-id*="datePicker" i] button,button[aria-label*="calendar" i],[role="button"][aria-label*="calendar" i]');
    if (!button || !visible(button)) return;
    pressButton(button);await pause(600);
    // The calendar itself, not a part of it whose name also says datePicker (its header).
    const found = [...document.querySelectorAll('[data-automation-id*="datePicker" i],[data-automation-id*="calendar" i],[role="dialog"],[class*="calendar" i]')].filter(node => visible(node) && !node.contains(wrap));
    const popup = found.filter(node => !found.some(other => other !== node && other.contains(node))).at(-1);
    if (!popup) return;
    const header = () => text(popup.querySelector('[data-automation-id*="header" i],[data-automation-id*="Label" i],[aria-live],h2,h3') || popup);
    const yearShown = () => +((header().match(/\b(?:19|20)\d{2}\b/) || [])[0] || 0);
    const monthShown = () => {const found = header().toLowerCase().match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);return found ? MONTH_ABBR.indexOf(found[1]) + 1 : 0;};
    const arrow = way => [...popup.querySelectorAll('button,[role="button"]')].find(node => visible(node) && (way === 'back' ? /previous|prev\b|back/i : /next|forward/i).test(`${node.getAttribute('aria-label') || ''} ${node.getAttribute('data-automation-id') || ''} ${node.title || ''}`));
    const byDay = Number.isFinite(want.day);
    for (let guard = 0; guard < 240; guard++) {
      const year = yearShown(), month = monthShown();
      if (!year || byDay && !month) break;
      const shown = byDay ? year * 12 + month : year, target = byDay ? want.year * 12 + want.month : want.year;
      if (shown === target) break;
      const step = arrow(shown > target ? 'back' : 'forward');
      if (!step) break;
      pressButton(step);await pause(120);
    }
    const cards = [...popup.querySelectorAll('button,[role="button"],[role="gridcell"],td')].filter(card => visible(card) && !card.disabled && card.getAttribute('aria-disabled') !== 'true');
    const card = byDay
      ? cards.find(card => text(card) === String(want.day) && !/outside|other.?month|adjacent|disabled/i.test(`${card.className} ${card.getAttribute('data-automation-id') || ''}`))
      : cards.find(card => {const name = text(card).toLowerCase();return name.slice(0, 3) === MONTH_ABBR[want.month - 1] || name === String(want.month);});
    if (card) {pressButton(card);await pause(300);}
    if (byDay && wrap.isConnected) await correctWorkdayDate(wrap, kind, want);
  }
  // Zoho Recruit links no label to its inputs: each field sits in a component that names it
  // (<crux-email-component cx-prop-label="Email">), and the star of a required one is in the
  // label with the component's id (crc-label-rec-form_...). The phone's country picker shares
  // the phone's component.
  function zohoLabel(el) {
    const component=el.closest('[cx-prop-label]');
    const name=component && component.getAttribute('cx-prop-label').trim();
    if(!name)return null;
    const required=!!document.getElementById(`crc-label-${component.id}`)?.querySelector('.crc-form-mandatory');
    const dialCode=component.tagName==='CRUX-PHONE-COMPONENT' && !el.matches('input[type="text"],input[type="tel"],input:not([type])');
    return {name:dialCode?`${name} - country dial code`:name, required:required && !dialCode};
  }
  // The question for a radio/checkbox group. An option's own label is never the
  // question, and a heading shared with other questions only counts as a last resort.
  function groupLabel(members) {
    const belongs=control=>members.some(member=>member===control || member.contains(control) || control.contains(member));
    const isOption=node=>members.some(member=>node.contains(member) || [...(member.labels || [])].includes(node));
    let group=members[0].parentElement;
    while(group && !members.every(member=>group.contains(member)))group=group.parentElement;
    const common=members.length>1?group:null;
    // Workday wraps its checkbox list in a grid named only "grid", several boxes below the
    // fieldset whose legend asks the question: a role's own name is not a question.
    const generic=/^(?:grid|group|list|listbox|table|row|rows|cell|region|presentation|checkbox group|radio group)$/i;
    for(let depth=0;group && depth<8 && !group.matches('form,body');group=group.parentElement,depth++) {
      if([...group.querySelectorAll(questionControls)].some(control=>!belongs(control)))break;
      const title=[...group.querySelectorAll('legend,.application-label,.ashby-application-form-question-title,.question-title,label')].find(node=>!isOption(node) && text(node));
      const aria=ariaName(group);
      const name=(aria && !generic.test(aria.trim()) ? aria : '') || (title ? ownText(title) : '');
      if(name)return cleanLabel(name);
    }
    // Text beside the first choice, else above the box holding every choice (Gem).
    const near=precedingText(members[0].closest('label') || members[0]) || (common && precedingText(common)) || '';
    return cleanLabel(near || columnQuestion(common || members[0], belongs));
  }
  // The question in its own column beside the choices, several levels up (Paycom: an empty
  // legend, and the text "1 * . Are you at least 18?" in a sibling column). Climbs only while
  // the box holds no other question, and stops at another question's controls.
  function columnQuestion(start,belongs) {
    for(let node=start,depth=0;node && depth<10 && node.parentElement && !node.parentElement.matches('form,body');node=node.parentElement,depth++) {
      if([...node.parentElement.querySelectorAll(questionControls)].some(control=>!belongs(control)))return '';
      for(let prev=node.previousElementSibling;prev;prev=prev.previousElementSibling) {
        if(prev.matches('script,style,template') || !visible(prev))continue;
        if(prev.querySelector(questionControls))return '';
        const value=text(prev);
        if(!value)continue;
        if(value.length>500)return '';
        // Drop the question number ("1 * . ", "2. "); its star still marks it required.
        const numbered=/^\d{1,3}\s*(\*)?\s*[.)]\s+/.exec(value);
        return numbered?value.slice(numbered[0].length)+(numbered[1]?' *':''):value;
      }
    }
    return '';
  }
  let scanned = new Map(), scanUrl = '', scanId = '';
  // Stop raises haltCount: what was under way here ends at its next wait or next question, and a
  // click about to be made is not made.
  const STOPPED='Stopped by you.';
  let haltCount=0;
  const halt=()=>{haltCount++;};
  const pause=ms=>{const at=haltCount;return new Promise((resolve,reject)=>setTimeout(()=>at===haltCount?resolve():reject(new Error(STOPPED)),ms));};
  const soon=click=>{const at=haltCount;setTimeout(()=>{if(at===haltCount)click();},50);};
  const normalized=value=>String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  // Sites change the #hash or query while you work (tabs, "#" links, step state).
  // That is the same document; a real navigation clears this script's scan anyway,
  // and replaced controls are caught by isConnected.
  const pageKey=url=>{try{const u=new URL(url);return u.origin+u.pathname;}catch(_){return String(url);}};
  const samePage=()=>pageKey(location.href)===pageKey(scanUrl);
  // Validation text ("This field is required") or a counter can be added to a
  // label after interaction. A different question shares neither start nor text.
  const sameQuestion=(now,before)=>{const a=normalized(now),b=normalized(before);return a===b || !!b && (a.startsWith(b) || a.endsWith(b));};
  const comboInput=el=>el.matches('input,textarea')?el:el.querySelector('input:not([type="hidden"]),textarea');
  // Oracle Candidate Experience exposes dropdown choices as a grid of cells,
  // not listbox options. Restrict grid support to its selection-menu markup.
  // Menus opened from a plain button (Gem's "Please select") list menu items instead.
  const popupSelector='[role="listbox"],[role="menu"],menu,.cx-select__list';
  // Workday shows a chosen answer (the phone code's "United States of America (+1)") as a pill in a
  // listbox of its own that stays on the page. It lists what was chosen, never what can be: taking it
  // for the menu that just opened left State and Phone Device Type unanswered.
  const choiceList=list=>!list.matches('[data-automation-id="selectedItemList"]');
  const pageLists=()=>[...document.querySelectorAll(popupSelector)].filter(choiceList);
  // Of the lists that appeared on opening, the one holding choices; one alone is the menu.
  const newList=created=>{const full=created.filter(list=>listOptions([list]).length);return full.length===1?full:created.length===1?created:null;};
  // Workday's searchable prompts list their choices as multiselectlistitem rows.
  const optionSelector='[role="option"],[role="menuitem"],[role="menuitemradio"],[role="gridcell"].cx-select__list-item,[data-uxi-widget-type="multiselectlistitem"]';
  // Workday: a searchable prompt ("How did you hear about us?", school) is a text box whose
  // choices appear after typing and Enter; the choice is shown as a "selected item" beside it.
  const workdayPrompt=el=>!!el && el.getAttribute('data-uxi-widget-type')==='selectinput';
  const workdayChosen=el=>{
    const box=el.closest('[data-automation-id^="formField-"]') || el.closest('[data-automation-id="multiselectInputContainer"]')?.parentElement;
    return [...(box?.querySelectorAll('[data-automation-id="selectedItem"]') || [])].map(text).filter(Boolean);
  };
  // Workday keeps a hidden text box beside its "Select One" button, for validation only.
  // It is not always marked hidden; with no name of its own it is still only the button's shadow.
  const validationOnly=input=>input.getAttribute('aria-hidden')==='true' || input.tabIndex<0 || !input.labels?.length && !ariaName(input) && !input.placeholder;
  const listboxButton=':scope > button[aria-haspopup="listbox"],:scope > [role="button"][aria-haspopup="listbox"]';
  // A button that only says "Please select" is a dropdown waiting for a choice.
  const placeholderText=/^[\s\-–—]*(?:please )?(?:select|choose)(?: (?:one|an? option|an? answer|from list))?(?:\.\.\.|…)?[\s\-–—]*$/i;
  const menuButton=el=>(el.tagName==='BUTTON' || el.getAttribute('role')==='button') && !comboInput(el);
  const menuButtonValue=el=>placeholderText.test(text(el))?'':text(el);
  // BambooHR draws a dropdown as a button (aria-haspopup="true") over a hidden, empty <select>
  // that only carries the label and the form value. The button is the question.
  const menuOpener='button[aria-haspopup],[role="button"][aria-haspopup]';
  const hiddenSelect=el=>el.tagName==='SELECT' && (el.getAttribute('aria-hidden')==='true' || el.tabIndex<0);
  function shadowSelectOf(button) {
    for(let node=button.parentElement,depth=0;node && depth<4 && !node.matches('form,body');node=node.parentElement,depth++) {
      const found=[...node.querySelectorAll('select')].filter(hiddenSelect);
      if(found.length===1 && node.querySelectorAll(menuOpener).length<=2)return found[0];
      if(found.length>1 || node.querySelectorAll(questionControls).length>2)return null;
    }
    return null;
  }
  const selectShadow=el=>{
    if(!hiddenSelect(el))return false;
    for(let node=el.parentElement,depth=0;node && depth<3 && !node.matches('form,body');node=node.parentElement,depth++) {
      const opener=node.querySelector(menuOpener);
      if(opener)return shadowSelectOf(opener)===el;
    }
    return false;
  };
  const observedLists=new WeakMap();
  function comboLists(el) {
    const input=comboInput(el);
    const ids=[el,input].filter(Boolean).flatMap(node=>[node.getAttribute('aria-controls'),node.getAttribute('aria-owns')]).filter(Boolean).join(' ').split(/\s+/);
    const prompt=workdayPrompt(input) && input.getAttribute('data-uxi-multiselect-id');
    const promptLists=prompt?[...document.querySelectorAll(`[data-uxi-widget-type="multiselectlistitem"][data-uxi-multiselect-id="${CSS.escape(prompt)}"]`)].map(item=>item.parentElement).filter(Boolean):[];
    return [...new Set([...ids.map(id=>document.getElementById(id)).filter(Boolean),...el.querySelectorAll(popupSelector),...promptLists,...(observedLists.get(el) || []).filter(list=>list.isConnected)])].filter(choiceList);
  }
  // A listbox whose rows carry no role (Workday's "Select One" menus) lists its <li> rows.
  const listOptions=lists=>[...new Set(lists.flatMap(list=>{
    const found=[...list.querySelectorAll(optionSelector)];
    const all=found.length || !list.matches('[role="listbox"]')?found:[...list.querySelectorAll('li')];
    // An option drawn inside another (SuccessFactors: li[role=option] > a[role=menuitem]) is that option.
    return all.filter(option=>!all.some(other=>other!==option && other.contains(option)));
  }))].filter(option=>option.getAttribute('aria-disabled')!=='true' && !option.disabled);
  // Libraries such as react-select open on mouse-down or an arrow key, never on
  // click() alone. Unfocused pages ignore the mouse path, so the key is the fallback.
  function pressControl(target) {
    const fire=(Type,name)=>target.dispatchEvent(new Type(name,{bubbles:true,cancelable:true,composed:true,button:0}));
    fire(PointerEvent,'pointerdown');fire(MouseEvent,'mousedown');fire(PointerEvent,'pointerup');fire(MouseEvent,'mouseup');
  }
  const arrowDown=target=>target.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',code:'ArrowDown',keyCode:40,bubbles:true,cancelable:true,composed:true}));
  const multiChoice=(el,lists,question)=>el.getAttribute('aria-multiselectable')==='true' || lists.some(list=>list.getAttribute('aria-multiselectable')==='true') || !!el.closest('[class*="--is-multi"]') || !!comboInput(el)?.closest('[class*="--is-multi"]') || /select all that apply/i.test(question);
  // Selected values often render beside the input rather than inside it.
  const comboControl=el=>el.closest('[class*="__control"],[class*="-control"]') || el.parentElement;
  // A react-widgets dropdown (Paylocity's Yes / No) shows its choice in .rw-input, "--" for none.
  const widgetValue=el=>{const box=el.closest?.('.rw-dropdownlist'),shown=box?text(box.querySelector('.rw-input')):'';return /^[-\u2013\u2014\s]*$/.test(shown)?'':shown;};
  // Ant Design (Dayforce) and the first react-select (HiringThing) show the choice beside their
  // search box, not in it.
  const shownBeside=el=>{
    const ant=el.closest?.('.ant-select'),old=!ant && el.closest?.('.Select');
    // Rippling's dropdown is a plain box showing its choice, or "Select".
    if(!ant && !old && el.matches?.('[role="combobox"]:not(input)') && el.closest('[data-testid="select-controller"]') && !el.querySelector('input')){const shown=text(el);return placeholderText.test(shown)?'':shown;}
    return ant?text(ant.querySelector('.ant-select-selection-item')):old?text(old.querySelector('.Select-value-label')):'';
  };
  const singleValue=el=>shownBeside(el) || text(comboControl(el)?.querySelector('[class*="single-value"],[class*="singleValue"]')) || widgetValue(el) || (workdayPrompt(comboInput(el))?workdayChosen(el).join(', '):'');
  const multiValues=el=>[...(comboControl(el)?.querySelectorAll('[class*="multi-value__label"],[class*="multiValueLabel"]') || [])].map(text);
  // Pages behind a focused side panel can move activeElement without firing
  // focus events, and many controls only respond once they have seen one.
  function focusControl(target) {
    let focused=false;
    const record=()=>{focused=true;};target.addEventListener('focus',record);
    target.focus();target.removeEventListener('focus',record);
    if(!focused) {
      target.dispatchEvent(new FocusEvent('focus',{composed:true}));
      target.dispatchEvent(new FocusEvent('focusin',{bubbles:true,composed:true}));
    }
  }
  function blurControl(target) {
    let blurred=false;
    const record=()=>{blurred=true;};target.addEventListener('blur',record);
    target.blur();target.removeEventListener('blur',record);
    if(!blurred) {
      target.dispatchEvent(new FocusEvent('blur',{composed:true}));
      target.dispatchEvent(new FocusEvent('focusout',{bubbles:true,composed:true}));
    }
  }
  // A choice is "clicked" in whatever way the control actually listens for. A plain click is
  // what most dropdowns take, and it stays first so a control that works today works the same
  // way. Libraries that decide on mousedown (and cancel the click that follows) never saw it,
  // which left the list open with the option merely highlighted - chosen, but not selected.
  // The keyboard is the last resort: the arrow keys walk the list to the option, then Enter.
  function pressChoice(option) {
    // The deepest node under the pointer is what a real click lands on.
    const spot=option.querySelector('span,div,li,a,label,p') || option;
    const fire=(Type,name,init)=>spot.dispatchEvent(new Type(name,{bubbles:true,cancelable:true,composed:true,button:0,...init}));
    fire(PointerEvent,'pointerover');fire(MouseEvent,'mouseover');fire(MouseEvent,'mousemove');
    fire(PointerEvent,'pointerdown',{buttons:1});fire(MouseEvent,'mousedown',{buttons:1});
    fire(PointerEvent,'pointerup');fire(MouseEvent,'mouseup');
  }
  // Walks the open list with the arrow keys until the option is the active one, then Enter.
  // Used only when neither clicking nor pressing committed the choice.
  async function keyChoice(target,option,check) {
    if(!target)return;
    const active=()=>{
      const id=target.getAttribute('aria-activedescendant');
      return id?document.getElementById(id):document.querySelector('[aria-selected="true"],[class*="focused" i],[class*="highlight" i]');
    };
    focusControl(target);
    for(let step=0;step<40;step++) {
      check();
      if(active()===option)break;
      arrowDown(target);
      await pause(40);
    }
    pressKey(target,'Enter',{press:true});
  }
  // Oracle's boxes that only suggest (ZIP Code, City, Address Line 1) and keep whatever is typed,
  // unlike its dropdowns (Country, Veteran Status), which look the same but take only a choice.
  const takesAnyText=input=>!!input && (input.matches('.cx-select-input--auto-suggest') || !!input.closest('.cx-single-select-combo-box,cx-autosuggest-form-element'));
  function dismissCombo(el) {
    const input=comboInput(el),target=input || el;
    // Oracle clears an already-closed selection on Escape. Only dismiss an
    // actual open popup, then blur to commit free-text combobox values.
    if(el.getAttribute('aria-expanded')==='true' || input?.getAttribute('aria-expanded')==='true' || comboLists(el).some(visible))target.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true}));
    // Oracle commits editable combobox text through its blur handler.
    blurControl(target);
  }
  function optionScroller(list) {
    const scrollable=node=>node.clientHeight>0 && node.scrollHeight>node.clientHeight+1 && /auto|scroll/.test(getComputedStyle(node).overflowY);
    const nested=[list,...list.querySelectorAll('*')].find(scrollable);
    if(nested)return nested;
    for(let parent=list.parentElement,depth=0;parent && depth<2 && !parent.matches('body,html,form');parent=parent.parentElement,depth++)if(scrollable(parent))return parent;
    return null;
  }
  const US_STATES={al:'alabama',ak:'alaska',az:'arizona',ar:'arkansas',ca:'california',co:'colorado',ct:'connecticut',de:'delaware',dc:'district of columbia',fl:'florida',ga:'georgia',hi:'hawaii',id:'idaho',il:'illinois',in:'indiana',ia:'iowa',ks:'kansas',ky:'kentucky',la:'louisiana',me:'maine',md:'maryland',ma:'massachusetts',mi:'michigan',mn:'minnesota',ms:'mississippi',mo:'missouri',mt:'montana',ne:'nebraska',nv:'nevada',nh:'new hampshire',nj:'new jersey',nm:'new mexico',ny:'new york',nc:'north carolina',nd:'north dakota',oh:'ohio',ok:'oklahoma',or:'oregon',pa:'pennsylvania',pr:'puerto rico',ri:'rhode island',sc:'south carolina',sd:'south dakota',tn:'tennessee',tx:'texas',ut:'utah',vt:'vermont',va:'virginia',wa:'washington',wv:'west virginia',wi:'wisconsin',wy:'wyoming'};
  function choiceKey(value,field) {
    const key=normalized(value);
    // "CA" in a State question is California, as the list names it.
    if(/\bstate\b|province|region/i.test(field.label) && US_STATES[key])return US_STATES[key];
    if(/country/i.test(field.label) && !/code/i.test(field.label)) {
      if(['us','usa','u s','u s a','united states','united states of america'].includes(key))return 'united states';
      if(['uk','u k','gb','gbr','united kingdom'].includes(key))return 'united kingdom';
    }
    if(/gender/i.test(field.label)) {
      if(['male','man'].includes(key))return 'male';
      if(['female','woman'].includes(key))return 'female';
    }
    return key;
  }
  // ---------- Degrees ----------
  // A Degree list names levels in its own words ("Bachelor's Degree", "Bachelors", "BS - Bachelor
  // of Science") where the profile says "Bachelor of Science" or "B.S.". When no option has the
  // profile's own wording, the option of the same level is taken: the one of the same kind
  // (science, arts, ...) where the list has several, else the plain one ("Bachelor's Degree").
  // Never an unfinished one ("Some college", "in progress"), and nothing when it stays unclear.
  const isDegreeField=field=>field?.experience?.key==='degree' || /\bhighest (?:level of )?education\b|\beducation(?:al)? level\b/i.test(field?.label || '') || /\bdegree\b/i.test(field?.label || '') && !/field of study|major|discipline|subject/i.test(field?.label || '');
  function degreeLevel(value) {
    const t=` ${String(value || '').toLowerCase().replace(/[.’']/g,'').replace(/[^a-z0-9]+/g,' ')} `;
    if(/ (?:phd|doctor|doctorate|doctoral|dphil|edd|md|jd) /.test(t))return 'doctorate';
    if(/ (?:master|masters|ms|msc|ma|mba|meng|mfa|mtech|mcs|mph|mse|mpa|llm) /.test(t))return 'master';
    if(/ (?:bachelor|bachelors|bs|bsc|ba|beng|btech|bba|bfa|bse|bcs|baccalaureate|undergraduate degree) /.test(t))return 'bachelor';
    if(/ (?:associate|associates|aa|aas) /.test(t))return 'associate';
    if(/ (?:high school|ged|secondary school) /.test(t))return 'high school';
    return '';
  }
  function degreeKind(value) {
    const t=` ${String(value || '').toLowerCase().replace(/[.']/g,'').replace(/[^a-z0-9]+/g,' ')} `;
    if(/ (?:mba|bba|business administration) /.test(t))return 'business';
    if(/ (?:mfa|bfa|fine arts) /.test(t))return 'fine arts';
    if(/ (?:beng|meng|of engineering) /.test(t))return 'engineering';
    if(/ (?:btech|mtech|of technology) /.test(t))return 'technology';
    if(/ (?:bs|bsc|ms|msc|bse|mse|of science) /.test(t))return 'science';
    if(/ (?:ba|ma|of arts) /.test(t))return 'arts';
    return '';
  }
  function degreeChoice(labels,answer) {
    const level=degreeLevel(answer);
    if(!level)return null;
    const same=labels.filter(label=>degreeLevel(label)===level && !/progress|pursuing|some |incomplete|current|expected|not complete/i.test(label));
    if(same.length===1)return same[0];
    if(!same.length)return null;
    const kind=degreeKind(answer);
    const sameKind=kind?same.filter(label=>degreeKind(label)===kind):[];
    if(sameKind.length===1)return sameKind[0];
    const plain=same.filter(label=>!degreeKind(label));
    return plain.length===1?plain[0]:null;
  }
  const CAPTCHA_FRAME=/(?:^|\.)(?:recaptcha\.net|hcaptcha\.com|arkoselabs\.com|funcaptcha\.com|challenges\.cloudflare\.com)\b|google\.com\/recaptcha|gstatic\.com\/recaptcha/i;
  // Long lists are asked as plain text, then narrowed down on the page.
  const LONG_LIST=25;
  // A dropdown with this many choices or fewer, all shown at once, is a fixed list (discoverOptions).
  const SHORT_LIST=10;
  function closestOption(labels,answer,field) {
    const key=choiceKey(answer,field),words=key.split(' ').filter(Boolean);
    const named=labels.map(label=>({label,text:normalized(label)}));
    const dialed=dialCodeOptions(labels,answer,String);
    if(dialed.length===1)return {match:dialed[0]};
    // "No, I have no conflicts of interest." against a plain Yes / No.
    const lead=String(answer || '').trim().match(/^(yes|no)\s*[,.;:!–—-]/i)?.[1].toLowerCase();
    if(lead){const plain=labels.filter(label=>normalized(label)===lead);if(plain.length===1)return {match:plain[0]};}
    // Not a veteran: the "not a protected veteran" choice, never "a veteran, but not protected".
    if(/veteran/i.test(field?.label || '') && /^(?:i am )?not (?:a )?(?:protected )?veteran$|^no$|^none$/i.test(normalized(answer))) {
      const not=labels.filter(label=>/\bnot\b/i.test(label) && /veteran/i.test(label) && !/\b(?:am|is) a veteran\b|\bbut\b|identify as (?:one|a)/i.test(label));
      if(not.length===1)return {match:not[0]};
    }
    // An amount against bands ("$140,000" is "$130,000 - $150,000").
    const amount=moneyAmounts(answer)[0];
    if(amount!=null && !/%/.test(String(answer)) && (/[$€£]/.test(String(answer)) || /salary|compensation|\bpay\b|wage|income|rate/i.test(field?.label || ''))) {
      const bands=labels.filter(label=>{const band=moneyBand(label);return band && amount>=band[0] && amount<=band[1];});
      if(bands.length===1)return {match:bands[0]};
    }
    const tiers=[
      item=>item.text===key || choiceKey(item.label,field)===key,
      // "United States" should settle on "United States +1", not its longer neighbours.
      item=>item.text.startsWith(key+' ') && !/[a-z]/.test(item.text.slice(key.length)),
      item=>item.text.startsWith(key+' '),
      item=>words.length>0 && words.every(word=>item.text.split(' ').includes(word)),
    ];
    // A place answer against a list of places, or of the states or countries in it
    // ("Kirkland, Washington, United States" is "Washington" in a list of states).
    if(String(answer || '').includes(',') && /locat|resid|live|where|city|state|province|region|country|address/i.test(field?.label || '')) {
      const places=labels.filter(label=>samePlace(label,answer));
      if(places.length===1)return {match:places[0]};
      const parts=placeParts(answer).slice(1);
      const regions=labels.filter(label=>parts.includes(placeParts(label).join(' ')));
      if(!places.length && regions.length===1)return {match:regions[0]};
    }
    for(const tier of tiers) {
      const hits=named.filter(tier).map(item=>item.label);
      // The same name listed twice (Workday shows "LinkedIn" under two sources) is one answer.
      if(hits.length===1 || hits.length>1 && hits.every(hit=>normalized(hit)===normalized(hits[0])))return {match:hits[0]};
      // Several options all fit the answer: a real choice, not a weak guess.
      if(hits.length>1)return {candidates:hits,close:true};
    }
    if(isDegreeField(field)){const degree=degreeChoice(labels,answer);if(degree)return {match:degree};}
    // Nothing fits outright: anything left is only a suggestion for ChatGPT to confirm.
    const overlap=item=>words.filter(word=>item.text.split(' ').includes(word)).length;
    return {candidates:named.filter(item=>overlap(item)>0).sort((a,b)=>overlap(b)-overlap(a)).slice(0,10).map(item=>item.label)};
  }
  // A phone country code answer ("+1") against a list naming countries with their codes
  // ("United States +1", "Canada (+1)"): the one option with that code, else the United States
  // among those sharing +1.
  function dialCodeOptions(available,value,read=text) {
    const code=String(value || '').trim().match(/^\+\s?(\d{1,4})$/)?.[1];
    if(!code)return [];
    const pattern=new RegExp(`\\+\\s?${code}(?!\\d)`);
    const hits=available.filter(option=>pattern.test(read(option)));
    // A list naming the countries only (Recruitee's calling codes): +1 is the United States.
    if(!hits.length && code==='1') {
      const named=available.filter(option=>['united states','united states of america','usa','us'].includes(normalized(read(option))));
      return named.length===1?named:[];
    }
    if(hits.length<=1)return hits;
    const us=hits.filter(option=>['united states','united states of america','usa','us'].includes(normalized(read(option).replace(pattern,''))));
    return code==='1' && us.length===1?us:[];
  }
  // Money in a text: "$140,000", "140k", "$120K - $150K". Only sums of 1,000 or more count, so
  // "0 - 10%" or "Option 2" are never read as money.
  function moneyAmounts(value) {
    return [...String(value || '').matchAll(/(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b)?/gi)]
      .map(found=>parseFloat(found[1].replace(/,/g,''))*(found[2]?1000:1)).filter(amount=>amount>=1000);
  }
  function moneyBand(label) {
    if(/%/.test(label))return null;
    const amounts=moneyAmounts(label);
    if(amounts.length===2)return amounts[0]<=amounts[1]?amounts:[amounts[1],amounts[0]];
    if(amounts.length!==1)return null;
    if(/\+|or more|and above|above|over|greater|at least|minimum/i.test(label))return [amounts[0],Infinity];
    if(/less than|under|below|up to|or less|maximum/i.test(label))return [0,amounts[0]];
    return null;
  }
  // A place written in parts ("Kirkland, WA, USA"), each in one wording: states and the
  // United States named in full, so "Kirkland, Washington, United States" is the same place.
  const placeParts=value=>String(value || '').split(',').map(part=>normalized(part)).filter(Boolean)
    .map(part=>US_STATES[part] || (['us','usa','u s','u s a','united states of america'].includes(part)?'united states':part));
  function samePlace(a,b) {
    const x=placeParts(a),y=placeParts(b);
    if(x.length<2 || y.length<2 || x[0]!==y[0])return false;
    for(let i=1;i<Math.min(x.length,y.length);i++)if(x[i]!==y[i])return false;
    return true;
  }
  // "Job Sites > LinkedIn", "Social Media: LinkedIn", "Internet - LinkedIn": a group and its choice.
  function workdayPath(value) {
    const parts=String(value || '').split(/\s*[-=–—]+>\s*|\s*→\s*|\s+>\s+|\s*›\s*|:\s+|\s+[-–—]\s+/).map(part=>part.trim()).filter(Boolean);
    return parts.length===2?{parent:parts[0],child:parts[1]}:null;
  }
  // A dropdown is server-backed if opening it or typing in it makes a request.
  const notOptionData=/google-analytics|googletagmanager|segment\.(?:io|com)|sentry|datadog|hotjar|doubleclick|amplitude|mixpanel|newrelic|nr-data/i;
  function watchRequests() {
    const seen=[];let observer;
    try {
      observer=new PerformanceObserver(list=>{
        for(const entry of list.getEntries())if(['fetch','xmlhttprequest'].includes(entry.initiatorType) && !notOptionData.test(entry.name))seen.push(entry.name);
      });
      observer.observe({type:'resource'});
    }catch(_){}
    return {seen,stop:()=>observer?.disconnect()};
  }
  async function searchesServer(input,watch) {
    watch.seen.length=0;
    setValue(input,'qzx');
    const found=await waitFor(()=>watch.seen.length>0 || null,800);
    setValue(input,'');
    // Let the follow-up request finish so it isn't credited to the next dropdown.
    await pause(found?300:60);
    return !!found;
  }
  // Site searches match the typed text literally: "University of California,
  // Berkeley" finds nothing where the option reads "University of California -
  // Berkeley". So also try the site's other separator and the distinctive part
  // after a comma ("Berkeley") before dropping words from the start.
  function narrowingQueries(value) {
    const plain=String(value).replace(/\s*\([^)]*\)/g,'').replace(/\s+/g,' ').trim() || String(value);
    const parts=plain.split(/\s*,\s*/).filter(Boolean),first=parts[0] || plain;
    const queries=[value,plain];
    if(parts.length>1) {
      queries.push(parts.join(' - '));
      // A short tail is a state or country code ("San Francisco, CA"), which finds unrelated places.
      for(const part of parts.slice(1))if(part.replace(/[^\p{L}]/gu,'').length>=4)queries.push(part);
    }
    queries.push(first);
    let words=first.split(/\s+/);
    for(let added=0;words.length>1 && added<3;) {
      words=words.slice(0,-1);
      if(words.join(' ').length>=3){queries.push(words.join(' '));added++;}
    }
    return [...new Set(queries)].filter(Boolean);
  }
  function choiceError(message,candidates,query) {
    const error=new Error(message);
    error.candidates=[...new Set(candidates)].slice(0,30);error.query=query;
    return error;
  }
  async function waitFor(read,ms=1600) {
    const until=Date.now()+ms;
    // Checked every 40 ms: each wait ends as soon as the page has done what it waits for.
    do {const result=read();if(result)return result;await pause(40);}while(Date.now()<until);
    return null;
  }
  // The open shadow roots of the page's web components, nested ones included (up to six deep).
  function openShadowRoots() {
    const found=[],seen=new Set();
    for(let nodes=[document],depth=0;nodes.length && depth<6;depth++) {
      const next=[];
      for(const node of nodes)for(const el of node.querySelectorAll('*'))if(el.shadowRoot && !seen.has(el.shadowRoot)){seen.add(el.shadowRoot);found.push(el.shadowRoot);next.push(el.shadowRoot);}
      nodes=next;
    }
    return found;
  }
  // The page's words, those drawn inside web components included: ADP's dialogs keep their titles
  // ("Get your verification code", "Enter the Verification Code") in a shadow root.
  const onSmart=()=>adapter[1]==='smartrecruiters';
  // The nearest element matching a selector around a control, out through the web components it
  // is drawn in.
  const insideOf=(el,selector)=>{for(let node=el;node;){const found=node.closest(selector);if(found)return found;node=node.getRootNode?.().host || null;}return null;};
  function deepText() {
    let said=document.body?.innerText || '';
    for(const shadow of openShadowRoots())for(const el of shadow.children)if(!/^(?:STYLE|SCRIPT|TEMPLATE)$/.test(el.tagName) && visible(el))said+='\n'+(el.innerText || '');
    return said;
  }
  // Every element matching, in the page and in its open shadow roots.
  const deepAll=selector=>[...document.querySelectorAll(selector),...openShadowRoots().flatMap(shadow=>[...shadow.querySelectorAll(selector)])];
  // The element's host when it sits in a shadow root, or its parent: climbing out of web components.
  const upDeep=el=>el.parentElement || el.getRootNode?.()?.host || null;
  // The dialog an element is in, across shadow roots: an element marked as one, or a web component
  // (ADP's sdf modal) that draws one in its shadow root around the element.
  function dialogOf(el) {
    for(let node=el;node && node!==document.body;node=upDeep(node))
      if(node.matches?.('[role="dialog"],[aria-modal="true"],dialog,[data-sdf-modal],sdf-focus-pane') || node.shadowRoot?.querySelector('[role="dialog"],[aria-modal="true"]'))return node;
    return null;
  }
  // ---------- ADP's own dropdown (State / Territory once the country is the United States) ----------
  // <wfn-dropdown-list> around <sdf-select-simple>: a box that opens a floating pane with a Filter
  // box and <sdf-select-item role="option" value="CA">CA - California</sdf-select-item> rows, some of
  // it inside shadow roots, where nothing else here looks. Read and filled as one question.
  const SDF_SELECT='wfn-dropdown-list,sdf-select-simple,sdf-select';
  // Every element matching inside one element, its shadow roots and theirs included.
  function insideAll(host,selector) {
    const found=[];
    for(const root of [host,host.shadowRoot].filter(Boolean)) {
      found.push(...root.querySelectorAll(selector));
      for(const el of root.querySelectorAll('*'))if(el.shadowRoot)found.push(...insideAll({querySelectorAll:()=>[],shadowRoot:el.shadowRoot},selector));
    }
    return [...new Set(found)];
  }
  // The dropdown an element belongs to (the outermost one), across shadow roots, or null.
  function sdfHostOf(el) {
    let host=null;
    for(let node=el;node;node=upDeep(node))if(node.matches?.(SDF_SELECT))host=node;
    return host;
  }
  const sdfHosts=()=>[...new Set(deepAll(SDF_SELECT).map(sdfHostOf))].filter(host=>visible(host) || insideAll(host,'*').some(visible));
  const sdfName=item=>text(item) || item.getAttribute('aria-label') || '';
  // myjobs.adp.com writes each row twice: <sdf-select-item> children of the dropdown, never shown,
  // that it copies from (a click on one does nothing, and it never says it is selected), and the
  // rows it draws in its pane. The drawn ones count; the hidden ones only until those exist.
  // workforcenow.adp.com moves an open list out of its dropdown to the end of the page
  // (<sdf-floating-pane-portal>): read as part of the dropdown being filled, only while it is.
  let sdfFilling=null;
  const sdfPortals=()=>deepAll('sdf-floating-pane-portal').filter(portal=>insideAll(portal,'sdf-select-item,[role="listbox"]').some(visible));
  const sdfParts=(host,selector)=>[...new Set([...insideAll(host,selector),...(sdfFilling===host?sdfPortals().flatMap(portal=>insideAll(portal,selector)):[])])];
  const sdfItems=host=>{
    const all=sdfParts(host,'sdf-select-item,[role="option"]').filter(item=>sdfName(item) && item.getAttribute('aria-disabled')!=='true' && !item.hasAttribute('disabled'));
    const drawn=all.filter(inPane);
    return drawn.length?drawn:all;
  };
  // A list that adds its rows as you scroll starts with about 20: never taken as all there is.
  const SDF_PAGE=20;
  // The box that opens the list: never a part of the floating pane itself.
  const inPane=el=>{for(let node=el;node;node=upDeep(node))if(node.matches?.('sdf-floating-pane,[role="listbox"]'))return true;return false;};
  const sdfTrigger=host=>{
    const parts=selector=>insideAll(host,selector).filter(el=>visible(el) && !inPane(el));
    return parts('.trigger-button,[part~="frame"]')[0] || parts('[role="combobox"],[aria-haspopup]')[0] || parts('button,[role="button"]')[0] || parts('[tabindex="0"]')[0] || parts('sdf-select-simple,sdf-select')[0] || host;
  };
  // The choice it shows, or ''.
  function sdfValue(host) {
    const items=sdfItems(host),said=value=>/^[\s\-–—]*$/.test(value) || placeholderText.test(value)?'':value;
    const chosen=items.find(item=>item.getAttribute('aria-selected')==='true');
    if(chosen)return said(sdfName(chosen));
    // Its own box says what is chosen, also when that row is not in the part of the list drawn now.
    const label=insideAll(host,'#selected-label,[part~="selected-label"]')[0];
    if(label)return said(text(label));
    if(items.length)return '';
    const trigger=sdfTrigger(host),shown=trigger===host?'':text(trigger);
    return placeholderText.test(shown)?'':shown;
  }
  // The option an answer means: its whole text, its code ("CA"), or its name without the code
  // ("California", and "Virginia" is never "WV - West Virginia"); else the usual matching.
  function sdfExact(items,answer) {
    const bare=item=>normalized(sdfName(item).replace(/^[A-Z]{2,3}\s*[-–—]\s*/,''));
    const exactly=value=>{const key=normalized(value);const hits=key?items.filter(item=>[normalized(sdfName(item)),bare(item),normalized(item.getAttribute('value'))].includes(key)):[];return hits.length===1?hits[0]:null;};
    const whole=exactly(answer);
    if(whole)return whole;
    const parts=String(answer || '').split(',').slice(1).map(exactly).filter(Boolean);
    if(parts.length===1)return parts[0];
    // A phone type: a mobile is a "Cell" here.
    if(/^(?:mobile|cell|cellular)(?: phone)?$/i.test(String(answer || '').trim())) {
      const cell=items.filter(item=>/^(?:mobile|cell|cellular)(?: phone)?$/i.test(sdfName(item)));
      if(cell.length===1)return cell[0];
    }
    return null;
  }
  function sdfOption(items,answer,field) {
    const item=sdfExact(items,answer);
    if(item)return {item};
    const found=closestOption(items.map(sdfName),String(answer ?? ''),field);
    return found.match?{item:items.find(item=>sdfName(item)===found.match)}:{candidates:found.candidates || []};
  }
  // The answer's row in a list that is not all drawn: typed into the list's own filter, else
  // scrolled to the end for more rows until it appears or no more come.
  async function sdfSeek(host,answer,ensure) {
    const found=()=>sdfExact(sdfItems(host),answer);
    if(found())return;
    const filter=sdfParts(host,'input').find(el=>inPane(el) && visible(el) && !/^(?:checkbox|radio|hidden)$/.test(el.type));
    if(filter) {
      for(const query of [...new Set(String(answer ?? '').split(',').map(part=>part.trim()).filter(Boolean).reverse())]) {
        setValue(filter,query);
        if(await waitFor(found,1500))return;
        ensure();
      }
      setValue(filter,'');
      await pause(300);
    }
    const until=Date.now()+20_000;
    for(let quiet=0;quiet<2 && Date.now()<until && !found();) {
      const rows=sdfItems(host).filter(visible),count=rows.length;
      // Fewer than one page of rows is the whole list.
      if(count<SDF_PAGE)return;
      rows.at(-1).scrollIntoView({block:'end'});
      for(let node=rows.at(-1);node && node!==host;node=node.assignedSlot || upDeep(node)) {
        if(node.scrollHeight>node.clientHeight+4)node.scrollTop=node.scrollHeight;
        if(node.matches?.('.list,[role="listbox"],sdf-floating-pane'))node.dispatchEvent(new Event('scroll',{bubbles:true,composed:true}));
      }
      quiet=await waitFor(()=>sdfItems(host).length>count,1000)?0:quiet+1;
      ensure();
    }
  }
  // ---------- SmartRecruiters' lists ----------
  // <spl-select> (a button that opens its rows) and <spl-autocomplete> (a box that searches: City,
  // school). The rows are components of their own, beside the box or in its shadow root, so the
  // ARIA links the general way follows lead nowhere.
  const smartBoxText=el=>{const box=onSmart() && insideOf(el,'spl-checkbox');return box?text(box).replace(/\s+/g,' ').trim():'';};
  const smartListOf=el=>onSmart()?insideOf(el,'spl-autocomplete,spl-multiselect-autocomplete,spl-select'):null;
  const smartRows=host=>[...new Set([host,host.shadowRoot].filter(Boolean).flatMap(root=>{
    const inner=[root,...[...root.querySelectorAll('*')].map(node=>node.shadowRoot).filter(Boolean)];
    return inner.flatMap(scope=>[...scope.querySelectorAll('spl-select-option')]);
  }))].filter(row=>!row.hasAttribute('disabled'));
  const smartRowName=row=>(row.getAttribute('label') || text(row) || text(row.shadowRoot?.querySelector('[role="option"]'))).replace(/\s+/g,' ').trim();
  // A file its Resume section lists by name.
  const smartFile=(section,name)=>!!section && deepInside(section,'*').some(node=>!/^(?:STYLE|SCRIPT|INPUT)$/.test(node.tagName) && !node.children.length && name.test(node.textContent || ''));
  const smartInput=host=>deepInside(host,'input').find(visible) || null;
  const deepInside=(root,selector)=>{const out=[];const walk=scope=>{out.push(...scope.querySelectorAll(selector));for(const node of scope.querySelectorAll('*'))if(node.shadowRoot)walk(node.shadowRoot);};if(root.shadowRoot)walk(root.shadowRoot);walk(root);return [...new Set(out)];};
  // What the list shows as chosen, '' while nothing is. Read from the page alone: the component's
  // own properties belong to the page's scripts, and are not there for an extension to read.
  function smartValue(host) {
    const picked=smartRows(host).filter(row=>deepInside(row,'[role="option"][aria-selected="true"]').length).map(smartRowName).filter(Boolean);
    if(picked.length)return picked.join(', ');
    return host.matches('spl-select')?'':String(smartInput(host)?.value || '').trim();
  }
  async function fillSmartList(entry,answer,ensure) {
    const host=smartListOf(entry.el),field=entry.field;
    const search=!host.matches('spl-select'),trigger=search?smartInput(host):deepInside(host,'button[role="combobox"]')[0];
    if(!trigger)throw new Error('This dropdown could not be opened. Choose it manually.');
    const waitRows=async ms=>{let rows=[];for(const until=Date.now()+ms;Date.now()<until;){rows=smartRows(host).filter(row=>smartRowName(row) && visible(row));if(rows.length)return rows;await pause(100);}return rows;};
    for(const wanted of [].concat(answer).map(String)) {
      let rows=[],found={match:'',candidates:[]};
      if(search) {
        // The whole answer first, then its first part ("Austin" of "Austin, Texas, United States").
        for(const query of [...new Set([wanted,wanted.split(',')[0].trim()])].filter(Boolean)) {
          ensure();focusControl(trigger);trigger.focus();setValue(trigger,'');setValue(trigger,query);
          // The list of the search before stays up until the new one arrives.
          await pause(500);rows=await waitRows(5000);ensure();
          found=closestOption(rows.map(smartRowName),wanted,field);
          if(!found.match && rows.length)found=closestOption(rows.map(smartRowName),query,field);
          if(found.match)break;
        }
      } else {
        ensure();trigger.scrollIntoView({block:'center'});focusControl(trigger);
        if(trigger.getAttribute('aria-expanded')!=='true')trigger.click();
        rows=await waitRows(3000);
        found=closestOption(rows.map(smartRowName),wanted,field);
      }
      const row=found.match && rows.find(item=>smartRowName(item)===found.match);
      if(!row) {
        pressKey(trigger,'Escape');
        if(rows.length)throw choiceError('No option on this list matches the answer. Choose it manually.',found.candidates?.length?found.candidates:rows.map(smartRowName),wanted);
        throw new Error('No matching dropdown option appeared. Check this field manually.');
      }
      row.scrollIntoView({block:'nearest'});
      const target=deepInside(row,'[role="option"]')[0] || row;
      const chosen=()=>normalized(smartValue(host)).includes(normalized(found.match));
      clickChoice(target);
      for(let tries=0;tries<15 && !chosen();tries++)await pause(100);
      if(!chosen() && row.isConnected && visible(row)){row.click();for(let tries=0;tries<15 && !chosen();tries++)await pause(100);}
      if(!chosen())throw new Error('The dropdown did not keep this choice. Choose it manually.');
    }
    if(trigger.isConnected) {
      if(trigger.getAttribute('aria-expanded')==='true')pressKey(trigger,'Escape');
      blurControl(trigger);
    }
    if(!smartValue(host))throw new Error('The dropdown did not keep this choice. Choose it manually.');
  }
  // ---------- Taleo Business Edition (tbe.taleo.net) ----------
  // One form in steps, only the step in view shown: Register (email and a new password), Your
  // Information, Resume and Questions, Review and Submit. Its way on is an arrow link. The
  // resume goes in through Add Resume, the file, then Save; the hidden *_template file boxes are
  // only copied from. "Select All That Apply" opens a small window of boxes, kept by its Save.
  const onTaleo=()=>/\.tbe\.taleo\.net$/.test(location.hostname);
  const taleoStep=()=>[...document.querySelectorAll('.oracletaleocwsv2-step')].find(visible) || null;
  const taleoNext=()=>onTaleo()?[...document.querySelectorAll('.oracletaleocwsv2-arrow-nav-next')].find(visible) || null:null;
  const taleoResume=()=>onTaleo()?[...document.querySelectorAll('.oracletaleocwsv2-dynamic-content-resume')].find(visible) || null:null;
  const taleoPick=el=>el.matches?.('input.oracletaleocwsv2-multiselect-input')?el.closest('.oracletaleocwsv2-multiselect'):null;
  const taleoChoices=box=>[...box.querySelectorAll('.oracletaleocwsv2-multiselect-popup input[type="checkbox"]')].map(input=>({input,label:input.parentElement.querySelector('label'),name:text(input.parentElement.querySelector('label')) || input.value}));
  async function fillTaleoPick(entry,answer,ensure) {
    const box=taleoPick(entry.el),popup=box.querySelector('.oracletaleocwsv2-multiselect-popup'),wanted=[].concat(answer).map(String);
    const choices=taleoChoices(box);
    if(wanted.some(value=>!choices.some(choice=>choice.name===value)))throw new Error('Choose an exact option.');
    ensure();
    if(!visible(popup)){box.querySelector('button.oracletaleocwsv2-multiselect-trigger').click();await waitFor(()=>visible(popup) || null,2500);}
    for(const choice of choices) {
      if(choice.input.checked===wanted.includes(choice.name))continue;
      // The site puts its own check back after a click on the box itself; its label takes one.
      (choice.label || choice.input).click();await pause(150);
      if(choice.input.checked!==wanted.includes(choice.name)){choice.input.click();await pause(150);}
    }
    const save=popup.querySelector('a.btn-primary.oracletaleocwsv2-close-popup-trigger');
    if(!save)throw new Error('This list has no Save. Choose it manually.');
    save.click();
    await waitFor(()=>entry.el.value.trim() || null,2500);
    if(choices.some(choice=>choice.input.checked!==wanted.includes(choice.name)) || wanted.length && !entry.el.value.trim())throw new Error('The list did not keep this choice. Choose it manually.');
  }
  // Add Resume, the file into the box it opens, Save.
  async function addTaleoResume(file) {
    const area=taleoResume(),add=area?.querySelector('.oracletaleocwsv2-add-resume-trigger');
    const save=()=>[...(taleoResume()?.querySelectorAll('.oracletaleocwsv2-save-edit-trigger') || [])].find(visible);
    if(!save()) {
      if(!add || !visible(add))throw new Error('The site shows no Add Resume button. Upload it manually.');
      add.click();
      if(!await waitFor(()=>save() || null,4000))throw new Error('Add Resume did not open. Upload it manually.');
    }
    const boxes=[...taleoResume().querySelectorAll('input[type="file"][name="resume"]')];
    // The box Add Resume made is the one without an id; the one beside Browse only looks like it.
    const input=boxes.find(box=>!box.id) || boxes[0];
    if(!input)throw new Error('Add Resume opened no file box. Upload it manually.');
    const transfer=new DataTransfer();transfer.items.add(file);
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    if(!await waitFor(()=>save() && !save().hasAttribute('disabled') || null,5000))throw new Error('The site did not take the resume file. Upload it manually.');
    save().click();
    return input;
  }
  // ---------- Paylocity's own dropdowns (Country, State) ----------
  // A box showing the choice, with a search input inside. It opens on the press of the mouse, not
  // on a click, and draws only the rows in view, so the list is read by scrolling it through.
  const pctyBox=el=>el.closest?.('.pcty-input-select-full-container[aria-owns]') || null;
  const pctyValue=box=>{const shown=text(box.querySelector('.input-select-input-single-value'));return /^(?:select|choose|please)\b|^-*$/i.test(shown)?'':shown;};
  const pctyMenu=box=>{const list=byId(box,box.getAttribute('aria-owns'));return list && visible(list)?list:null;};
  const pctyRowName=row=>row.getAttribute('title') || text(row);
  const pctyRows=box=>[...(pctyMenu(box)?.querySelectorAll('[role="listitem"],[role="option"]') || [])].filter(row=>pctyRowName(row) && !/^no results/i.test(pctyRowName(row)));
  async function fillPctyList(entry,answer,ensure) {
    let box=pctyBox(entry.el);
    const field=entry.field,input=entry.el.matches('input')?entry.el:box.querySelector('input'),wanted=String([].concat(answer)[0] ?? '');
    const shows=value=>{box=pctyBox(input.isConnected?input:byId(document.body,input.id)) || box;return !!value && normalized(pctyValue(box))===normalized(value);};
    if(shows(wanted))return;
    const press=()=>{for(const type of ['mousedown','mouseup'])input.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,composed:true,button:0,view:window}));};
    const close=async()=>{
      if(pctyMenu(box))pressKey(input,'Escape');
      blurControl(input);await pause(100);
    };
    try {
      // The page scrolling under it closes the list: the box is brought into view first, and the
      // list opened once the page has come to rest (again, if it closed all the same).
      const open=async()=>{
        for(let round=0;round<3;round++) {
          focusControl(input);
          if(!pctyMenu(box))press();
          for(let tries=0;tries<10 && !pctyRows(box).length;tries++)await pause(100);
          await pause(120);
          if(pctyRows(box).length)return true;
        }
        return false;
      };
      ensure();box.scrollIntoView({block:'center',behavior:'instant'});focusControl(input);
      await pause(250);
      if(!await open())throw new Error('This dropdown could not be opened. Choose it manually.');
      const scroller=()=>{for(let node=pctyRows(box)[0]?.parentElement;node && box.ownerDocument.body!==node;node=node.parentElement)if(node.scrollHeight>node.clientHeight+4 && /auto|scroll/.test(getComputedStyle(node).overflowY))return node;return null;};
      const goTo=async top=>{const node=scroller();if(!node)return false;node.scrollTop=top;node.dispatchEvent(new Event('scroll'));await pause(60);return true;};
      // Every row by name, with where the list stood when it was in view.
      const places=new Map();
      const whole=()=>{const node=scroller(),rows=pctyRows(box);return !node || rows.length*rows[0].offsetHeight>=node.scrollHeight-2;};
      if(whole())for(const row of pctyRows(box))places.set(pctyRowName(row),null);
      else await goTo(0);
      for(let guard=0;guard<200 && places.get([...places.keys()][0])!==null;guard++) {
        ensure();
        const node=scroller(),top=node?node.scrollTop:0;
        for(const row of pctyRows(box))if(!places.has(pctyRowName(row)))places.set(pctyRowName(row),top);
        if(!node || top+node.clientHeight>=node.scrollHeight-2)break;
        await goTo(top+Math.max(40,node.clientHeight-40));
        if(scroller()?.scrollTop===top)break;
      }
      const labels=[...places.keys()],found=closestOption(labels,wanted,field);
      if(!found.match)throw choiceError('No option on this list matches the answer. Choose it manually.',found.candidates?.length?found.candidates:labels,wanted);
      if(!pctyRows(box).length)await open();
      if(places.get(found.match)!==null)await goTo(places.get(found.match));
      const row=()=>pctyRows(box).find(item=>pctyRowName(item)===found.match);
      for(let tries=0;tries<10 && !row();tries++)await pause(100);
      ensure();
      // A row is taken by the press, and the choice shows once the box is left. Pressing the
      // chosen row again would clear it, so it is pressed once.
      const target=row();
      if(target)pressChoice(target);
      await pause(150);blurControl(input);
      for(let tries=0;tries<15 && !shows(found.match);tries++)await pause(100);
      if(!shows(found.match))throw new Error('The dropdown did not keep this choice. Choose it manually.');
    } finally {await close().catch(()=>{});}
  }
  // ---------- Boxes of tags (Paylocity's Skills) ----------
  // Each entry becomes a tag on Enter. Tags already there (the site adds the resume's skills) are
  // the answer; typing into the box again would only add more.
  const tagBox=el=>el.matches?.('input')?el.closest('.react-tagsinput'):null;
  const tagsIn=box=>[...box.querySelectorAll('.react-tagsinput-tag')].map(tag=>text(tag).replace(/\s*[\u00d7x]\s*$/,'')).filter(Boolean);
  async function fillTags(entry,answer,ensure) {
    const box=tagBox(entry.el);
    if(tagsIn(box).length)return;
    const wanted=[...new Set([].concat(answer).flatMap(value=>String(value).split(/[,;\n]/)).map(value=>value.replace(/^[\s\u2022-]+|\s+$/g,'')).filter(Boolean))];
    for(const tag of wanted) {
      ensure();
      const input=box.querySelector('input');if(!input)break;
      const before=tagsIn(box).length;
      focusControl(input);setValue(input,tag);
      pressKey(input,'Enter',{press:true});
      for(let tries=0;tries<10 && tagsIn(box).length===before;tries++)await pause(50);
    }
    const input=box.querySelector('input');
    if(input){if(input.value)setValue(input,'');blurControl(input);}
    if(wanted.length && !tagsIn(box).length)throw new Error('The site did not add these entries. Add them manually.');
  }
  async function fillSdfSelect(entry,answer,ensure) {
    // A list another dropdown left open would be taken for this one's.
    for(const portal of sdfPortals()) {
      const box=insideAll(portal,'input').find(visible) || insideAll(portal,'[role="option"]')[0];
      if(box)pressKey(box,'Escape');
    }
    await waitFor(()=>!sdfPortals().length,2500);
    sdfFilling=entry.el;
    try {await chooseSdfOption(entry,answer,ensure);} finally {sdfFilling=null;}
  }
  async function chooseSdfOption(entry,answer,ensure) {
    const {el:host,field}=entry,want=[].concat(answer)[0];
    ensure();
    const shown=()=>sdfItems(host).filter(visible);
    const trigger=sdfTrigger(host);
    // The box itself says whether its list is open; the rows can still show while it closes.
    const isOpen=()=>{const said=trigger.getAttribute('aria-expanded');return said==='true' || said!=='false' && shown().length>0;};
    // Left open, the list would cover the boxes and buttons below it.
    const close=async chosen=>{
      // A choice closes it by itself, over about a second.
      if(await waitFor(()=>!isOpen(),chosen?2500:40))return;
      const filter=sdfParts(host,'input').find(visible) || trigger;
      pressKey(filter,'Escape');
      if(!await waitFor(()=>!isOpen(),2500)){clickChoice(trigger);await waitFor(()=>!isOpen(),600);}
    };
    if(!shown().length) {
      trigger.scrollIntoView({block:'center'});focusControl(trigger);
      for(const open of [()=>clickChoice(trigger),()=>{pressControl(trigger);clickChoice(trigger);},()=>arrowDown(trigger)]) {
        open();
        if(await waitFor(()=>shown().length,1200))break;
      }
    }
    ensure();
    await sdfSeek(host,want,ensure);
    const items=sdfItems(host);
    if(!items.length){await close();throw new Error('This dropdown did not open. Choose it manually.');}
    const {item,candidates}=sdfOption(items,want,field);
    if(!item) {
      const offered=candidates.length?candidates:items.map(sdfName);
      await close();
      throw choiceError('No option matches this answer. Choose it manually.',offered,String(want ?? ''));
    }
    const name=sdfName(item),holds=()=>normalized(sdfValue(host))===normalized(name);
    if(!holds()) {
      item.scrollIntoView({block:'nearest'});
      clickChoice(item);
      if(!await waitFor(holds,1500) && item.isConnected && visible(item)){pressButton(item);await waitFor(holds,1500);}
    }
    await close(true);
    ensure();
    if(!holds())throw new Error('The dropdown did not keep this choice. Choose it manually.');
    blurControl(trigger);
  }
  // The people who vouch for you: their name, email and phone are theirs, never your own, and
  // nothing here knows them. Those boxes are left for you. Told by the box's own name, by the
  // "Personal or Work Reference?" question that ends each person's block, or by the heading above.
  function markReferences(fields) {
    const REFERENCE=/(?<!p)reference/i,PERSON=/^(?:(?:full|first|last|contact|company|reference|employer)(?:'s)? )*name\b|e-?mail|phone|telephone|\bmobile\b|relationship|^company$|^employer$|^(?:job )?title$|^occupation$|^years (?:known|acquainted)/i;
    const KIND=/^(?:(?:personal|work|professional|business|or|\/)[\s\/]*)+references?\b|^(?:type of reference|reference type)\b/i;
    const HEADING=/^(?:(?:professional|personal|work|business|employment|your|and|or|&|\/)\s*)*references?(?:\s*(?:#?\d+|information|details|contacts?))*\s*[:*]?$/i;
    const person=field=>!field.experience && field.type!=='file' && PERSON.test(String(field.label || '').trim());
    const mark=field=>{field.manualOnly=true;field.reference=true;};
    const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,legend,[role="heading"]')].filter(node=>visible(node) && text(node));
    fields.forEach((field,index)=>{
      const el=scanned.get(field.id)?.el;
      if(KIND.test(String(field.label || '').trim())) {
        mark(field);
        for(let i=index-1;i>=0 && person(fields[i]);i--){mark(fields[i]);if(/^(?:full |contact |first )?name\b/i.test(fields[i].label.trim()))break;}
        return;
      }
      if(!person(field) || !el)return;
      const above=headings.filter(node=>!node.contains(el) && node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
      if(REFERENCE.test(`${field.label} ${el.id} ${el.name || ''}`) || el.closest('fieldset')?.querySelector(':scope > legend') && HEADING.test(text(el.closest('fieldset').querySelector(':scope > legend'))) || above && HEADING.test(text(above)))mark(field);
    });
  }
  // A form that folds its sections away (SuccessFactors: "Expand all sections", an <a
  // role="button" id="…_expandAllSections">) shows its questions, its resume upload among them,
  // only once they are open. Opened before the page is read; doing it again changes nothing.
  function expandSections() {
    const all=[...document.querySelectorAll('[id$="_expandAllSections"],a,button,[role="button"]')].filter(el=>visible(el)
      && (/_expandAllSections$/.test(el.id) || /^[+\s]*(?:expand|show|open) all(?: sections)?$/i.test(text(el))) && !el.closest('header,nav,footer'));
    for(const el of all)el.click();
    return {clicked:all.length};
  }
  // A posting's own small forms: send this job to a friend, share it, job alerts, a talent
  // community or newsletter, and its Save job toggle (Phenom: "Email this job to", "Save job").
  // Never the application, and their Submit is never the application's.
  const SHARE_WIDGET=/\b(?:e-?mail|send|share|forward) (?:this )?(?:job|position|posting|opening)\b|\b(?:email|send) (?:it )?to (?:a )?(?:friend|colleague)\b|\brefer (?:a )?friend\b|\bjob alerts?\b|\bget (?:notified|job alerts?)\b|\btalent (?:community|network)\b|\bnewsletter\b|\bsubscribe\b|\bsimilar jobs\b/i;
  function shareWidget(el) {
    for(let node=el.parentElement,depth=0;node && depth<7 && node!==document.body;node=node.parentElement,depth++) {
      if(node.querySelectorAll('input:not([type="hidden"]),textarea,select').length>6)return false;
      const head=[text(node.querySelector('h1,h2,h3,h4,h5,h6,legend,[role="heading"]')),node.getAttribute('aria-label') || '',node.id || '',typeof node.className==='string'?node.className:'',text(node).slice(0,160)].join(' ');
      if(SHARE_WIDGET.test(head))return true;
    }
    return false;
  }
  const saveJobToggle=el=>/^(?:save|saved|unsave|remove saved) (?:this )?job\b/i.test(`${el.getAttribute?.('aria-label') || ''} ${text(el)}`.trim()) || /^(?:save|saved|unsave|remove saved) (?:this )?job\b/i.test(el.closest?.('label,button,[role="button"]') ? text(el.closest('label,button,[role="button"]')) : '');
  function scan() {
    scanned = new Map();scanUrl = location.href;scanId = crypto.randomUUID();
    // A CAPTCHA's own frame ("I'm not a robot", hCaptcha's language menu) holds no application
    // questions: the CAPTCHA is left for you.
    if (CAPTCHA_FRAME.test(location.hostname + location.pathname)) return {scanId,url:scanUrl,adapter:adapter[1],site:location.hostname.replace(/^www\./,''),fields:[],missed:[]};
    // Workday's Job Title boxes, read once: each job entry is found from them (experienceSlot).
    const historyAnchors = onWorkday() ? {work: anchorBoxes('work'), education: anchorBoxes('education')} : null;
    const countable = el => !el.disabled && !['hidden','button','submit','reset','image'].includes(el.type) && (el.type === 'file' || visible(el)) && !el.closest(popupSelector);
    // Search and newsletter boxes are site furniture, not application questions.
    const utilityForms = new Set([...document.querySelectorAll('form')].filter(form => {
      if (form.matches('[role="search"]')) return true;
      const controls = [...form.querySelectorAll(scanSelector)].filter(countable);
      return controls.length <= 2 && /search|newsletter|subscri/i.test([form.id,form.className,form.getAttribute('action'),...controls.map(el => label(el)+' '+(el.name || ''))].join(' '));
    }));
    // A careers site's own job search ("Search by Keyword" on every SuccessFactors page) is no
    // question of the application, wherever the page puts it.
    // A dropdown's own search box (Ant Design, Dayforce) is a question; only a plain one counts.
    const jobSearch = el => !el.matches('[role="combobox"],[aria-autocomplete]') && !el.closest('[role="combobox"],.ant-select,.Select') && (!!el.closest('[role="search"]') || el.type === 'search')
      || /^(?:q|query|keywords?|search\w*|location)$/i.test(el.name || '') && /\bsearch\b|\bkeywords?\b/i.test(`${el.getAttribute('aria-label') || ''} ${el.placeholder || ''} ${el.getAttribute('data-testid') || ''} ${el.id || ''}`);
    const siteFurniture = el => !!el.closest('header,footer,nav,[role="banner"],[role="contentinfo"],[role="navigation"]') || utilityForms.has(el.closest('form')) || jobSearch(el) || saveJobToggle(el) || shareWidget(el);
    const questionCount = node => [...node.querySelectorAll(scanSelector)].filter(el => countable(el) && !siteFurniture(el)).length;
    const roots = [...document.querySelectorAll(adapter[4])];
    // A form is the application only if it holds most of the page's questions;
    // otherwise a stray form would hide a form-less or multi-form application.
    const best = roots.map(node => ({node,size:questionCount(node)})).sort((a,b) => b.size-a.size)[0];
    const singleRoot = roots.length === 1 || adapter[4] === 'form';
    const root = singleRoot && best && best.size*2 > questionCount(document.body) ? best.node : document.body;
    const fields = [], handled = new Set();
    function add(el, type, members, options) {
      const id = crypto.randomUUID();
      const field = {id, scanId, type, name:el.name || '', label:label(el), required:labelStarred || !!el.required || el.getAttribute('aria-required') === 'true', options:options || [], value:type === 'password' ? '' : fieldText(el) || ''};
      // A phone number's own country-code picker (Greenhouse's "Country" beside Phone): the number
      // then goes in without its +1.
      if (type !== 'tel' && !el.matches('input[type="tel"]') && el.closest('[class*="phone-input__country" i],[class*="phoneinput" i]:not(input),.iti__country-container,[class*="phone-country" i],[class*="phonecountry" i],[class*="country-code" i],[class*="countrycode" i]')) field.phoneCode = true;
      const input=el.matches('input,textarea')?el:comboInput(el);
      if(input)field.inputHints=Object.fromEntries(Object.entries({placeholder:input.getAttribute('placeholder'),autocomplete:input.getAttribute('autocomplete'),inputMode:input.getAttribute('inputmode'),pattern:input.getAttribute('pattern'),maxLength:input.maxLength>0?input.maxLength:null}).filter(([,value])=>value!=null && value!==''));
      if ((type === 'radio' || type === 'checkbox') && members.length > 1) {field.label = groupLabel(members) || el.name || field.label;if(labelStarred)field.required=true;}
      // SmartRecruiters keeps a choice's question on the group around it, not on the choices.
      const choices=onSmart() && type==='radio' && insideOf(el,'spl-radio-group');
      if(choices) {
        const asked=choices.getAttribute('label') || text(choices.querySelector('[slot^="label"]')) || text(choices.shadowRoot?.querySelector('label'));
        if(asked){field.label=cleanLabel(asked);field.required=labelStarred || choices.hasAttribute('required');}
      }
      // Its consent boxes: the sentence to agree to is written inside the component, in the page.
      const consent=type==='checkbox' && members.length===1 && smartBoxText(el);
      if(consent){field.label=cleanLabel(consent);field.options=[consent];field.required=field.required || labelStarred || insideOf(el,'spl-checkbox').hasAttribute('required');}
      field.answered=['radio','checkbox'].includes(type)?members.some(member=>member.checked===true || member.getAttribute('aria-checked')==='true' || member.getAttribute('aria-pressed')==='true'):type==='file'?el.files?.length>0:type==='combobox'?!!(comboInput(el)?.value || singleValue(el) || multiValues(el).length):!!String(fieldText(el) || '').trim() && !dialCodeOnly(el,field);
      field.preset=field.answered && preset(el,members,type);
      // Workday's work-experience and education entries: which job or school, and which part.
      const slot=experienceSlot(el,field.label,historyAnchors);
      if(slot)field.experience=slot;
      // A Workday date outside the work history is three boxes named only Month, Day and Year;
      // the question ("Date", the day you sign the disability form) is on their block.
      if(!slot && onWorkday() && /^dateSection(?:Month|Day|Year)/.test(el.getAttribute('data-automation-id') || '')) {
        const block=el.closest('[data-automation-id^="formField-"]');
        field.datePart=/Month/.test(el.getAttribute('data-automation-id'))?'month':/Day/.test(el.getAttribute('data-automation-id'))?'day':'year';
        field.dateOf=cleanLabel(text(block?.querySelector('legend,label')) || '') || '';
        field.dateBlock=(block?.getAttribute('data-automation-id') || '').replace(/^formField-/,'');
      }
      const scannedLabel=field.label;
      // The group around a single question may be what is marked (Paylocity's "form-required").
      const marked=el.closest('.form-group.form-required');
      if(marked && [...marked.querySelectorAll(questionControls)].filter(visible).length===1)field.required=true;
      // A job already on the form asks only for its company, a school for its name; the address
      // boxes say they are required and the site takes them empty.
      if(slot && onPaylocity() && slot.key==='other')field.required=false;
      if(tagBox(el)){const tags=tagsIn(tagBox(el));Object.assign(field,{controlKind:'tags',answered:!!tags.length,preset:false,value:tags.join(', ')});}
      if(type==='file') {
        // The label on the input is often just "Attach"; the question is on its group.
        const groupName=el.closest('[role="group"][aria-labelledby]') && ariaName(el.closest('[role="group"][aria-labelledby]'));
        if(groupName){field.label=cleanLabel(groupName);if(labelStarred)field.required=true;}
        // A drop zone's own text is an instruction ("Drop or select (.pdf)"); the field's name is
        // linked to it for screen readers instead (Rippling: "R\u00e9sum\u00e9").
        const owner=!groupName && /^(?:drop|drag|select|choose|upload|browse|attach|click)\b/i.test(field.label) && el.closest('[aria-labelledby]');
        const ownerName=owner && ariaName(owner).replace(/\btotal \d+ files? selected\b/ig,'').trim();
        if(ownerName){field.label=cleanLabel(ownerName);if(labelStarred)field.required=true;}
        // A name like "file-input" is the widget's, not the question's (BambooHR): use the text above it.
        if(/^(?:file[\s_-]*(?:input|upload)?|upload|attachment|unlabelled field)$/i.test(field.label)) {
          const above=fileQuestion(el);
          if(above){field.label=cleanLabel(above);if(labelStarred)field.required=true;}
        }
      }
      if(type==='file' && onSmart()) {
        const box=insideOf(el,'oc-resume-upload');
        if(box){field.label='Resume';field.required=!!box.querySelector('[data-test="section-required-mark"]') || field.required;}
      }
      // Test ids name the upload when its text does not ("input-resume", "cover_letter").
      const testIds=type==='file'?[el,el.closest('label')].map(node=>node?.getAttribute('data-testid') || '').concat([...(el.parentElement?.parentElement?.querySelectorAll('input[type="hidden"]') || [])].map(node=>node.name)).join(' '):'';
      if(type==='file'){field.accept=el.accept || '';field.resumeUpload=/resume|r[e\u00e9]sum[e\u00e9]|\bcv\b|curriculum vitae/i.test(field.label+' '+field.name+' '+el.id+' '+testIds) && !/cover.?letter|portfolio/i.test(field.label+' '+field.name+' '+testIds);}
      // Upload widgets often clear the input once the file is sent and show its name instead,
      // so a resume you (or the site) already attached is seen by its file name next to the field.
      if(field.resumeUpload && !field.answered) {
        const area=el.closest('.file-upload,[role="group"],fieldset,.form-group') || el.parentElement;
        const fileName=/(?:^|[\s"'(])\w[\w\-()]*\.(?:pdf|docx?|rtf|odt)\b/i;
        field.answered=fileName.test(area?.innerText || '') || onSmart() && smartFile(insideOf(el,'oc-resume-upload'),fileName);
        // Workday lists an uploaded file outside the upload box, under its own automation id.
        if(!field.answered && onWorkday())field.answered=[...document.querySelectorAll('[data-automation-id*="file-upload" i],[data-automation-id*="fileUpload" i]')]
          .some(node=>!node.contains(el) && visible(node) && fileName.test(node.innerText || '') && !/\buploading\b/i.test(node.innerText || ''));
      }
      // Only the question itself counts: "Are you employed by X? By answering Yes, I consent to
      // texts..." asks about employment, while "Do you consent to ...?" is yours to answer.
      const question = /^[^?]{8,}\?/.exec(field.label)?.[0] || field.label;
      // Agreements, consents and typed signatures are answered for you (core.mjs); only a
      // CAPTCHA, a drawn signature (unsupported) and a password stay yours.
      const manualOnly = (type==='file' && !field.resumeUpload) || ['password','unsupported'].includes(type) || /\bcaptcha\b/i.test(question);
      field.manualOnly = manualOnly;
      scanned.set(id, {el, members, field, label:type==='file'?scannedLabel:field.label});
      fields.push(field);
      members.forEach(member => handled.add(member));
    }
    // Choices without a name (Gem) belong together when they share a small container.
    function namelessGroup(el, type) {
      for (let node=el.parentElement, depth=0; node && depth<3 && node!==root; node=node.parentElement, depth++) {
        const group=[...node.querySelectorAll(`input[type="${type}"]`)].filter(m => !m.name && !handled.has(m));
        if (group.length>1) return group;
      }
      return [el];
    }
    // An optional photo box (SmartRecruiters' "Upload profile image") takes pictures only: it is
    // no question, and no resume goes in it.
    const photoBox = el => el.type==='file' && !el.required && el.getAttribute('aria-required')!=='true' && !!el.accept && el.accept.split(',').filter(kind=>kind.trim()).every(kind=>/^\s*(?:image\/|\.(?:png|jpe?g|jfif|gif|webp|heic|bmp|tiff?)\b)/i.test(kind.trim()));
    const readScope = scope => {
    for (const el of scope.querySelectorAll(scanSelector)) {
      // SmartRecruiters' "autocomplete your application" box reads a resume to fill the form in;
      // the resume itself goes in the form's own Resume box, and the answers come from here.
      if (onSmart() && el.type==='file' && insideOf(el,'oc-apply-with-resume')) continue;
      // Taleo: its file boxes are the site's own workings; the resume is asked for as one question below.
      // So are the boxes inside a pick-list's window, and a number only an employee would have.
      if (onTaleo() && (el.type==='file' || el.closest('.oracletaleocwsv2-multiselect-popup') || el.name==='cc305EmpId')) continue;
      // The phone's country picker follows the number typed beside it.
      if (onSmart() && el.type!=='tel' && insideOf(el,'spl-phone-field')) continue;
      const custom=el.getAttribute('role')==='combobox' || el.hasAttribute('aria-autocomplete') || workdayPrompt(el);
      if (el.matches('input') && validationOnly(el) && el.parentElement?.querySelector(listboxButton)) continue;
      if (selectShadow(el) || sdfHostOf(el)) continue;
      if (handled.has(el) || photoBox(el) || siteFurniture(el) || trapField(el) || el.disabled || el.getAttribute('aria-disabled')==='true' || el.readOnly && !custom || el.closest(popupSelector)) continue;
      const role=el.getAttribute('role') || '',native=el.matches('input,select,textarea');
      // Only the outermost editable box is the field; its paragraphs are editable too.
      if (!native && el.matches(editableSelector) && (!el.isContentEditable || el.parentElement?.isContentEditable)) continue;
      let type = el.tagName === 'SELECT' ? 'select' : custom ? 'combobox' : el.tagName === 'TEXTAREA' || editableBox(el) ? 'textarea' : !native && role==='radio' ? 'radio' : !native && ['checkbox','switch'].includes(role) ? 'checkbox' : el.type || 'text';
      if (['hidden','button','submit','reset','image'].includes(type)) continue;
      // A styled choice often hides its input and shows only its label.
      const shownByLabel=['radio','checkbox'].includes(el.type) && [...(el.labels || [])].some(visible);
      if (type !== 'file' && !visible(el) && !shownByLabel) continue;
      // Choices drawn as role="checkbox" / role="radio" elements outside a radiogroup.
      if (!native && ['radio','checkbox'].includes(type) && role!=='radiogroup') {
        if (type==='radio' && el.closest('[role="radiogroup"]')) continue;
        // An icon drawn for a real radio or checkbox in the same label (Jobvite: <label><i
        // role="radio"></i><input type="radio"> Male</label>) is not a choice of its own: the real
        // input is the question. Read as one, every such question came out twice, once with
        // blank options nothing could answer, and auto-fill stopped on it.
        const decoration=m=>!!m.closest('label')?.querySelector('input[type="radio"],input[type="checkbox"]');
        if (decoration(el)) continue;
        const same=m=>!m.matches('input') && (type==='radio'?m.getAttribute('role')==='radio':['checkbox','switch'].includes(m.getAttribute('role'))) && !handled.has(m) && !decoration(m) && visible(m) && !m.closest(popupSelector);
        const box=el.closest('fieldset,[role="group"],[data-automation-id^="formField-"],.application-question');
        let members=box?[...box.querySelectorAll(ariaChoices)].filter(same):[];
        for (let node=el.parentElement,depth=0;members.length<2 && node && depth<3 && node!==scope;node=node.parentElement,depth++)members=[...node.querySelectorAll(ariaChoices)].filter(same);
        if (!members.includes(el)) members=[el];
        add(el,type,members,members.map(m=>ariaName(m) || choiceName(m)));
        continue;
      }
      if (el.getAttribute('role') === 'radiogroup') {
        const members = [...el.querySelectorAll('[role="radio"]')];
        if (members.length) add(el,'radio',members,members.map(choiceName));
        continue;
      }
      // The hidden checkbox behind button choices (Ashby's Yes / No) is read through its buttons.
      if (type === 'checkbox' && el.parentElement?.querySelector(':scope > button[data-option]')) continue;
      if (['checkbox','radio'].includes(type)) {
        // In a shadow root without a form, the root's top element stands for the page's body.
        const container = el.closest('fieldset,[role="group"],.application-question,.ashby-application-form-field-entry') || el.form || (scope.matches ? scope : scope.firstElementChild && scope.firstElementChild.parentNode === scope && scope.children.length === 1 ? scope.firstElementChild : el.parentElement || scope);
        let members = el.name ? [...container.querySelectorAll('input')].filter(m => m.type === type && m.name === el.name) : namelessGroup(el, type);
        // Each Workday job's "I currently work here" box belongs to that job alone.
        if (type === 'checkbox' && onWorkday() && experiencePart(el, label(el)) === 'current') members = [el];
        // "Select all that apply" whose every box has its own name (Greenhouse), or none at all
        // (Workday's checkbox groups): the fieldset holding only these boxes is the question, and
        // each box is one of its options.
        if (type === 'checkbox' && members.length <= 1 && container.matches('fieldset,[role="group"]')) {
          const boxes = [...container.querySelectorAll('input[type="checkbox"]')].filter(m => !handled.has(m) && m.closest('fieldset,[role="group"]') === container);
          const onlyBoxes = [...container.querySelectorAll(questionControls)].every(control => control.matches('input[type="checkbox"]'));
          const ownNames = boxes.every(m => !m.name) || new Set(boxes.map(m => m.name)).size === boxes.length;
          if (boxes.length > 1 && onlyBoxes && ownNames) members = boxes;
        }
        add(el,type,members,members.map(m => [...(m.labels || [])].map(text).join(' ') || m.value));
      } else if (type === 'select') {
        add(el,el.multiple ? 'multiselect' : type,[el],[...el.options].filter(o => o.value && !o.disabled && !placeholderOption(o)).map(o => text(o)));
        if(!el.multiple && el.selectedOptions[0] && placeholderOption(el.selectedOptions[0]))Object.assign(fields.at(-1),{answered:false,preset:false});
        const added=fields.at(-1);
        if(!el.multiple && added.options.length>LONG_LIST){added.options=[];added.answerFormat='text';added.fillMode='local';added.optionsStatus='not-applicable';}
      } else if (type === 'combobox') {
        const input=comboInput(el),lists=comboLists(el);
        const oracleFreeText=takesAnyText(input);
        const gridText=el.getAttribute('aria-haspopup')==='grid' || input?.getAttribute('aria-haspopup')==='grid' || !!input?.matches('.cx-select-input') || lists.some(list=>list.matches('[role="grid"],.cx-select__list'));
        const freeText=gridText || !!input && !input.readOnly && (oracleFreeText || /address|street/i.test(label(el)) && !/country|state|province|city|county|postal|zip/i.test(label(el)));
        const options=freeText?[]:[...new Set(listOptions(lists).map(text).filter(Boolean))];
        add(el,'combobox',[...new Set([el,input].filter(Boolean))],options);
        const field=fields.at(-1);field.allowFreeText=freeText;field.controlKind=gridText?'grid-text':oracleFreeText?'oracle-free-text':'combobox';
        // Its choices load only from a search, often in nested categories: answered as text,
        // then searched for on the page.
        field.answerFormat=gridText?'text':multiChoice(el,lists,field.label)?'multiple':freeText?'text':'single';
        if(gridText){field.fillMode='text';field.optionsStatus='not-applicable';}
        if(workdayPrompt(input)){field.controlKind='workday-prompt';field.options=[];field.answerFormat='text';field.fillMode='search';field.optionsStatus='not-applicable';field.answered=!!workdayChosen(el).length;}
      } else add(el,type,[el],[]);
    }
    };
    readScope(root);
    // A form built of web components (SmartRecruiters) has its controls inside their shadow
    // roots, where the page itself shows none: read there, the same way, only when the page
    // gave no questions at all, or nothing but upload boxes beside such components.
    // On SmartRecruiters always: its Yes / No choices are in the page, the boxes and lists beside
    // them are not.
    if (onSmart() || !fields.length || fields.every(field => field.type==='file') && !sdfHosts().length) for (const shadow of openShadowRoots()) readScope(shadow);
    if (onSmart()) for (const field of fields.filter(item => item.type==='combobox')) {
      const host=smartListOf(scanned.get(field.id).el);
      if (!host) continue;
      const search=!host.matches('spl-select'),multiple=host.matches('spl-multiselect-autocomplete') || host.hasAttribute('multiple'),options=search?[]:[...new Set(smartRows(host).map(smartRowName).filter(Boolean))];
      const required=field.required || host.hasAttribute('required');
      Object.assign(field,{controlKind:'smart-list',allowFreeText:false,answered:!!smartValue(host),preset:false,value:smartValue(host),required,options,
        answerFormat:options.length?multiple?'multiple':'single':'text',optionsStatus:options.length?'complete':'not-applicable',...(options.length?{}:{fillMode:search?'search':'local'})});
    }
    // SuccessFactors' Resume is a "+" (role="button", id "…_attachIcon") that opens a dialog with
    // the file box; until then there is no file box at all. Asked for as the resume upload.
    for (const box of [...root.querySelectorAll('.attachmentField')].filter(visible)) {
      const name = text(box.querySelector('label')).replace(/^\*\s*/, '').trim(), icon = box.querySelector('[id$="_attachIcon"][role="button"]');
      if (!icon || handled.has(icon) || !/resume|r[eé]sum[eé]|\bcv\b/i.test(name) || /cover/i.test(name)) continue;
      add(icon,'file',[icon]);
      const shown = box.querySelector('[id$="_attachDownloadLabel"]');
      // A resume already on the account is an earlier one, and only one sent here is read into
      // Previous Employment and Education: this job's own goes in, once per run (uploadTarget).
      Object.assign(fields.at(-1),{label:'Resume',resumeUpload:true,manualOnly:false,opensPicker:true,required:!!box.querySelector('.requiredField'),accept:'',
        answered:false,attachedBefore:!!shown && visible(shown) && /\.(?:pdf|docx?|rtf|txt)\b/i.test(text(shown))});
      scanned.get(fields.at(-1).id).uploadBox = box;
    }
    if (onTaleo()) {
      for (const field of fields) {
        const box=taleoPick(scanned.get(field.id).el);
        if (box) Object.assign(field,{type:'combobox',controlKind:'taleo-pick',allowFreeText:false,answerFormat:'multiple',options:taleoChoices(box).map(choice=>choice.name),optionsStatus:'complete',answered:!!scanned.get(field.id).el.value.trim(),preset:false});
      }
      const area=taleoResume(),input=area?.querySelector('input[type="file"][name="resume"]') || area?.querySelector('input[type="file"]');
      if (input) {
        add(input,'file',[input]);
        const field=fields.at(-1);
        Object.assign(field,{label:'Resume',resumeUpload:true,manualOnly:false,required:!!area.querySelector('.oracletaleocwsv2-required'),accept:input.accept || '',answered:/\.(?:pdf|docx?|rtf|txt|html?)\b/i.test(area.innerText || '')});
      }
    }
    for (const field of fields.filter(item => item.type==='combobox')) {
      const box=pctyBox(scanned.get(field.id).el);
      if (!box) continue;
      const value=pctyValue(box);
      Object.assign(field,{controlKind:'pcty-list',allowFreeText:false,answered:!!value,value,options:[],answerFormat:'text',fillMode:'local',optionsStatus:'not-applicable'});
      if (!value) field.preset=false;
    }
    // A date picker made as a web component (SuccessFactors' ui5-date-picker): its text box is inside
    // it, where the page itself shows none.
    for (const host of [...root.querySelectorAll('[data-testid="datePicker"],ui5-date-picker,ui5-daterange-picker,ui5-datetime-picker')].filter(visible)) {
      const input = deepInside(host,'input').find(visible) || deepInside(host,'input')[0];
      if (!input || input.disabled) continue;
      // Read already, inside its shadow root: that question is the one completed here.
      const seen = handled.has(input) && fields.find(item => scanned.get(item.id)?.el === input);
      if (handled.has(input) && !seen) continue;
      if (!seen) add(input,'text',[input]);
      const field = seen || fields.at(-1), named = host.getAttribute('title') || text(document.querySelector(`label[for="${CSS.escape(host.parentElement?.closest('[id]')?.id || '')}"]`));
      if (named) {field.label = cleanLabel(named);scanned.get(field.id).label = field.label;}
      if (host.hasAttribute('required') || labelStarred) field.required = true;
      field.inputHints = {...(field.inputHints || {}), placeholder: host.getAttribute('placeholder') || field.inputHints?.placeholder};
    }
    for (const host of sdfHosts()) {
      const off=host.getAttribute('disabled');
      if (handled.has(host) || siteFurniture(host) || off!==null && off!=='false') continue;
      const options=[...new Set(sdfItems(host).map(sdfName))];
      add(host,'combobox',[host],options);
      const field=fields.at(-1);
      Object.assign(field,{controlKind:'sdf-select',allowFreeText:false,answered:!!sdfValue(host),preset:false,answerFormat:'single',optionsStatus:'complete'});
      if(/^(?:true|required)?$/.test(host.getAttribute('required') ?? 'false'))field.required=true;
      // A list drawn only once it opens, one that may still add rows, or a very long one: answered
      // as text, then matched.
      if(!options.length || options.length>=SDF_PAGE)Object.assign(field,{options:[],answerFormat:'text',fillMode:'local',optionsStatus:'not-applicable'});
    }
    for (const block of root.querySelectorAll('.ashby-application-form-field-entry, fieldset, [role="group"]')) {
      const members = [...block.querySelectorAll('button[data-option]')].filter(visible);
      if (members.length && !members.some(m => handled.has(m))) {
        add(members[0], 'radio', members, members.map(text));
        const field = fields[fields.length-1];
        field.label = text(block.querySelector('.ashby-application-form-question-title,legend,label')) || field.label;
        scanned.get(field.id).label = field.label;
      }
    }
    // Dropdowns drawn as a plain button that opens a floating menu (Gem's "Please select").
    // A button found once is remembered, so it is still read after a choice replaces its text.
    for (const button of root.querySelectorAll('button,[role="button"][aria-haspopup]')) {
      if (handled.has(button) || sdfHostOf(button) || !visible(button) || button.disabled || siteFurniture(button) || button.closest(popupSelector)) continue;
      const popup=button.getAttribute('aria-haspopup');
      if (!button.hasAttribute('data-resume-apply-menu') && !placeholderText.test(text(button)) && !['listbox','menu'].includes(popup) && !(popup==='true' && shadowSelectOf(button))) continue;
      const beside=button.parentElement?.querySelector('input:not([type="hidden"]),select,textarea');
      if (button.closest('[role="combobox"]') || button.querySelector('input,select,textarea') || beside && !(beside.matches('input') && validationOnly(beside))) continue;
      if (button.type==='submit' && button.form && !popup) continue;
      button.setAttribute('data-resume-apply-menu','');
      add(button,'combobox',[button],[]);
      const field=fields[fields.length-1];
      field.controlKind='button-menu';field.answerFormat='single';field.allowFreeText=false;field.answered=!!menuButtonValue(button);
    }
    // Workday puts every question in a formField block. One that yielded nothing holds a control
    // this scanner does not know yet: its markup is logged to the page console so it can be added.
    const found=fields.map(field=>scanned.get(field.id)?.el).filter(Boolean);
    const missed=[...root.querySelectorAll('[data-automation-id^="formField-"]')].filter(block=>visible(block) && !found.some(el=>block.contains(el)));
    if(missed.length)console.warn('[Resume Apply] questions with no recognised control:',missed.map(block=>({question:text(block.querySelector('label,legend')) || text(block).slice(0,120),html:block.outerHTML.slice(0,2000)})));
    // Many sites offer an upload that reads your resume and fills the application from it:
    // Workable's "Autofill application", Workday's "Autofill with Resume", or wording such as
    // "Upload your resume to fill in the form". The naming differs per site but it means the
    // same thing, so the resume goes there first: the site then fills the form and usually
    // attaches the resume itself. Found by the words around each upload rather than by site,
    // since any site may offer one. A plain resume field the site leaves empty is still
    // uploaded to afterwards (background.js).
    {
      const fillsForm=/auto-?(?:fill|complete|populate)|\b(?:fill|fills|filling|complete|completes|populate|populates|pre-?fill|pre-?populate|import|imports|parse|parses)\b[^.!?]{0,40}\b(?:form|application|fields?|details|info(?:rmation)?|profile|questions|answers)\b|\b(?:form|application|fields?|details|info(?:rmation)?)\b[^.!?]{0,40}\b(?:auto-?filled|filled in|filled out|completed for you|pre-?filled|pre-?populated)\b/i;
      const resumeWord=/resume|r[e\u00e9]sum[e\u00e9]|\bcv\b|curriculum vitae|linked ?in/i;
      const otherFile=/cover.?letter|portfolio|transcript|photo|headshot|certificat|licen[cs]e|diploma|writing sample|reference letter/i;
      const attrs=el=>['data-ui','data-testid','data-automation-id','data-qa','id','name','class'].map(name=>el?.getAttribute?.(name) || '').join(' ');
      // The largest block around an upload that holds no other upload: that upload's own box.
      const ownBox=input=>{
        let box=input.parentElement;
        for(let node=input.parentElement,depth=0;node && depth<6 && node!==document.body;node=node.parentElement,depth++) {
          if(node.querySelectorAll('input[type="file"]').length>1)break;
          box=node;
        }
        return box;
      };
      const uploads=[...document.querySelectorAll('input[type="file"]')].filter(input=>!input.disabled && !siteFurniture(input));
      // The words that belong to one upload: its own label and attributes, its box, and the one
      // or two blocks before the box, which is where a heading above it sits. "near" is only
      // those; "far" adds the step's own heading, which on a page with a single upload is about
      // that upload (Workday's "Autofill with Resume" step, whose box says only "Upload a file").
      const wordsOf=input=>{
        const box=ownBox(input),parts=[label(input),attrs(input)];
        if(box) {
          parts.push(attrs(box),text(box));
          for(let sibling=box.previousElementSibling,i=0;sibling && i<2;sibling=sibling.previousElementSibling,i++)
            if(!sibling.querySelector('input,select,textarea'))parts.push(text(sibling));
        }
        const near=parts.join(' ').replace(/\s+/g,' ').slice(0,2000);
        const heading=uploads.length===1?[...document.querySelectorAll('h1,h2,h3,[data-automation-id*="pageHeader" i],[role="heading"]')].filter(visible).map(text).join(' '):'';
        return {near,far:`${near} ${heading}`.replace(/\s+/g,' ').slice(0,3000)};
      };
      // "Autofill" says it outright. Softer wording ("upload your resume and we'll fill the
      // form") counts only when the resume is named next to the upload itself, so a plain
      // "Attach a file" on a page that merely says "fill out the form below" is not mistaken
      // for one.
      const autofill=uploads.filter(input=>!otherFile.test(label(input)+' '+attrs(input))).map(input=>({input,...wordsOf(input)}))
        .find(item=>/auto-?(?:fill|populate)/i.test(item.far) || fillsForm.test(item.far) && resumeWord.test(item.near));
      if(autofill) {
        let field=fields.find(item=>scanned.get(item.id)?.el===autofill.input);
        if(!field){add(autofill.input,'file',[autofill.input]);field=fields[fields.length-1];}
        Object.assign(field,{resumeUpload:true,manualOnly:false,autofill:true});
        // A short label naming the resume is kept; a whole instruction sentence is not a question.
        if(!(field.label.length<=40 && resumeWord.test(field.label)))field.label='Autofill application with resume';
        scanned.get(field.id).uploadBox=ownBox(autofill.input);
      }
      // The same card may have no upload on the page at all: Workable's "Autofill application"
      // offers a button, "Import resume from", and the file box only exists once its menu is
      // open and "your device" is chosen (its other choices are Dropbox and Google Drive). The
      // button is kept as this card's resume upload, and filling it opens the menu first (see
      // revealUpload). Only a button that names the resume and an importing word, inside a card
      // that says it fills the form and holds no upload of its own, counts as one.
      if(!autofill) {
        const importWord=/\b(?:import|upload|attach|add|choose|select|browse)\b/i;
        // The card around the button: its own block, up to five levels, never a whole form.
        const cardOf=node=>{
          let card=node.parentElement;
          for(let box=node.parentElement,depth=0;box && depth<5 && box!==document.body;box=box.parentElement,depth++) {
            if(box.querySelector('form') || text(box).length>900)break;
            card=box;
          }
          return card;
        };
        const opener=[...document.querySelectorAll('button,[role="button"],label')]
          .filter(node=>visible(node) && !node.disabled && !siteFurniture(node) && !node.closest(popupSelector) && !node.querySelector('input[type="file"]'))
          .map(node=>({node,card:cardOf(node)}))
          .find(item=>{
            const own=`${text(item.node)} ${attrs(item.node)}`;
            if(!importWord.test(own) || !resumeWord.test(own) || otherFile.test(own))return false;
            // A card with an upload of its own was already judged above.
            if(item.card && item.card.querySelector('input[type="file"]'))return false;
            const near=`${own} ${item.card?`${text(item.card)} ${attrs(item.card)}`:''}`.replace(/\s+/g,' ').slice(0,2000);
            return /auto-?(?:fill|populate)/i.test(near) || fillsForm.test(near);
          });
        if(opener) {
          // It may already have been read as a dropdown question: it is this card's upload.
          let field=fields.find(item=>scanned.get(item.id)?.el===opener.node);
          if(!field){add(opener.node,'file',[opener.node]);field=fields[fields.length-1];}
          Object.assign(field,{type:'file',resumeUpload:true,manualOnly:false,autofill:true,opensPicker:true,answered:false,preset:false,options:[],value:''});
          delete field.controlKind;delete field.answerFormat;delete field.allowFreeText;
          field.label='Autofill application with resume';
          scanned.get(field.id).uploadBox=opener.card;
        }
      }
    }
    // Questions in the order the page shows them, including dropdown buttons found last.
    const position=new Map(fields.map(field=>[field,scanned.get(field.id)?.el]));
    fields.sort((x,y)=>{const a=position.get(x),b=position.get(y);if(!a || !b || a===b)return 0;return a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1;});
    // Several boxes under one label (Address: street / city) differ by placeholder.
    const sameLabel=new Map();
    for(const field of fields)if(!['radio','checkbox'].includes(field.type))sameLabel.set(field.label,(sameLabel.get(field.label) || 0)+1);
    for(const field of fields) {
      const hint=(field.inputHints?.placeholder || '').trim();
      if(sameLabel.get(field.label)>1 && hint && hint.toLowerCase()!==field.label.toLowerCase())field.label=`${field.label} - ${hint}`;
    }
    // Anything on the page that looks like a question but was not read, and why. A question
    // left out is invisible otherwise: it reaches neither ChatGPT nor the list you review, so
    // its box simply stays empty. Named here, it reaches the step's own message instead.
    const read=new Set();
    for(const entry of scanned.values()) {read.add(entry.el);(entry.members || []).forEach(member=>read.add(member));}
    const inside=el=>[...read].some(node=>node!==el && node.contains && node.contains(el));
    const name=el=>cleanLabel(label(el) || ariaName(el) || el.getAttribute?.('placeholder') || el.getAttribute?.('name') || el.id || '').slice(0,80) || 'unlabelled field';
    const unread=[];
    const note=(el,reason)=>{if(unread.length<12)unread.push({label:name(el),control:(el.tagName || '').toLowerCase(),type:el.getAttribute?.('role') || el.type || '',reason});};
    for(const el of document.querySelectorAll(questionControls)) {
      if(read.has(el) || handled.has(el) || inside(el) || sdfHostOf(el))continue;
      // Not questions: site search and newsletter boxes, honeypots, and the inside of an open
      // menu (which is read as part of the field that opens it).
      if(siteFurniture(el) || trapField(el) || el.closest(popupSelector))continue;
      if(el.disabled || el.getAttribute('aria-disabled')==='true')continue;
      // A box the page has not shown yet (a step or section still closed) is read once it opens.
      if(el.type!=='file' && !visible(el))continue;
      if(el.readOnly)continue;
      note(el,'not recognised');
    }
    // Controls inside a web component: this scanner does not read into shadow roots yet, so a
    // form built that way looks empty. Saying so beats filling nothing without a word.
    const shadowRoots=openShadowRoots();
    for(const shadow of shadowRoots)for(const el of shadow.querySelectorAll(questionControls)) {
      if(read.has(el) || handled.has(el) || el.disabled || el.type==='hidden' || sdfHostOf(el))continue;
      note(el,'inside a web component (shadow DOM)');
    }
    if(unread.length)console.warn('[Resume Apply] questions on this page that were not read:',unread);
    markReferences(fields);
    return {scanId,url:scanUrl,adapter:adapter[1],site:adapter[1]!=='generic'?adapter[1]:location.hostname.replace(/^www\./,''),fields,missed:unread};
  }
  // A choice drawn as a button, such as Ashby's Yes / No, is often a <button> without a type,
  // which HTML treats as a submit button. One that carries a choice's state is clicked, and
  // any form submission that click would start is stopped. A plain submit button is never clicked.
  const choiceButton=member=>member.hasAttribute('aria-pressed') || member.hasAttribute('data-option') || member.matches('[role="radio"],[role="checkbox"],[role="option"],[role="switch"]');
  function clickChoice(member) {
    const stop=event=>{if(userSubmit(event))return;event.preventDefault();event.stopImmediatePropagation();};
    window.addEventListener('submit',stop,true);
    try {member.click();} finally {window.removeEventListener('submit',stop,true);}
  }
  function setValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  // The value React holds for a controlled field, read by page-main.js in the
  // page's own world. undefined when the field is not React-controlled (or the
  // helper is absent): then only what the page shows can be checked.
  function reactValue(el) {
    const attr='data-resume-apply-react';
    el.removeAttribute(attr);
    el.dispatchEvent(new CustomEvent('resume-apply-react-value'));
    const raw=el.getAttribute(attr);el.removeAttribute(attr);
    try {return raw?JSON.parse(raw).value:undefined;}catch(_){return undefined;}
  }
  // Whether React holds a radio or checkbox as chosen; undefined when it does not say.
  function reactChecked(el) {
    if(!el.matches('input[type="radio"],input[type="checkbox"]'))return undefined;
    const attr='data-resume-apply-react';
    el.removeAttribute(attr);
    el.dispatchEvent(new CustomEvent('resume-apply-react-value'));
    const raw=el.getAttribute(attr);el.removeAttribute(attr);
    try {return raw?JSON.parse(raw).checked:undefined;}catch(_){return undefined;}
  }
  // What a choice shows: true, false, or undefined for a button that shows it only by styling.
  function choiceShown(member) {
    if(typeof member.checked==='boolean')return member.checked;
    for(const name of ['aria-checked','aria-pressed'])if(member.hasAttribute(name))return member.getAttribute(name)==='true';
    return undefined;
  }
  // Sets one radio, checkbox or choice button, and makes sure the site took it rather than only
  // marking it. reselect: the page refused this question although the choice may already look
  // made, so it is made again instead of being left as it is.
  async function setChoice(member,desired,reselect) {
    const native=member.matches('input');
    const taken=()=>{const held=reactChecked(member),shown=choiceShown(member);return !member.isConnected || (shown===undefined || shown===desired) && (held===undefined || held===desired);};
    const settled=async()=>{for(let tries=0;tries<8;tries++){await pause(tries?50:10);if(taken())return true;}return false;};
    // Buttons decide on the press, its release or the click: all three, as a real press sends them.
    const press=()=>{if(!native)pressControl(member);if(member.isConnected)clickChoice(member);};
    // Chosen again from the opposite state, so the click is a change React cannot overlook.
    const again=()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked').set.call(member,!desired);
      member.dispatchEvent(new CustomEvent('resume-apply-react-forget'));
      // A radio cannot be clicked off: choosing another one is what clears it.
      if(desired || member.type!=='radio')clickChoice(member);
    };
    const shown=choiceShown(member);
    if(shown===undefined) {
      if(desired)press();
      return;
    }
    if(shown!==desired)press();
    else if(reselect && desired) {
      if(native)again();
      // A toggle goes off at the first press, so it is pressed once more.
      else {press();await settled();if(choiceShown(member)===false)press();}
    } else if(taken())return;
    if(await settled())return;
    if(native) {
      again();
      if(await settled())return;
    }
    if(choiceShown(member)===desired)throw new Error('The page shows this choice but the site did not register it. Choose it manually.');
  }
  // Types the way the browser does: execCommand fires trusted beforeinput and
  // input events, which components that ignore synthetic input still handle.
  // Only into the field itself; if focus went elsewhere, nothing is typed.
  // The focused control itself, inside a web component's shadow root too (where the page only
  // reports the component).
  const deepActive=()=>{let active=document.activeElement;while(active?.shadowRoot?.activeElement)active=active.shadowRoot.activeElement;return active;};
  function typeInto(el,value) {
    focusControl(el);
    if(deepActive()!==el)return false;
    try{el.select();}catch(_){ /* not selectable */ }
    const typed=value?document.execCommand('insertText',false,value):document.execCommand('delete');
    blurControl(el);
    return typed;
  }
  async function discoverOptions(ids) {
    if(!samePage() || !scanId)throw new Error('The application page changed. Scan questions again before requesting answers.');
    const entries=ids?ids.map(id=>scanned.get(id)):[...scanned.values()];
    if(entries.some(entry=>!entry))throw new Error('The question scan was cleared. Scan questions again.');
    const currentScan=scanId;
    for(const entry of entries) {
      const {el,field,members}=entry;
      const ensure=()=>{if(scanId!==currentScan || !samePage() || !el.isConnected || !sameQuestion(label(el),entry.label) && !['radio','checkbox'].includes(field.type))throw new Error('An application question changed. Scan questions again.');};
      ensure();
      if(field.manualOnly)continue;
      if(field.fillMode==='local')continue;
      // Already read during this scan (an earlier Ask or the automatic retry).
      if(entry.discovered)continue;
      if(field.type==='select' || field.type==='multiselect') {
        field.options=[...el.options].filter(option=>option.value && !option.disabled && !placeholderOption(option) && !option.closest('optgroup')?.disabled).map(text);
        field.optionsStatus=field.options.length?'complete':'unavailable';continue;
      }
      if(field.type==='radio' || field.type==='checkbox') {
        field.options=members.map(member=>smartBoxText(member) || (member.matches('input')?[...(member.labels || [])].map(text).join(' ') || member.getAttribute('aria-label') || member.value:choiceName(member)));
        field.optionsStatus=field.options.length?'complete':'unavailable';continue;
      }
      if(field.type!=='combobox' || field.answerFormat==='text')continue;
      if(field.controlKind==='smart-list')continue;
      if(field.controlKind==='taleo-pick'){field.options=taleoChoices(taleoPick(el)).map(choice=>choice.name);field.optionsStatus=field.options.length?'complete':'unavailable';continue;}
      if(field.controlKind==='sdf-select'){field.options=[...new Set(sdfItems(el).map(sdfName))];field.optionsStatus=field.options.length?'complete':'unavailable';continue;}
      const input=comboInput(el),trigger=input || el.querySelector('button[aria-haspopup="listbox"],button[aria-expanded]') || el;
      const labels=new Set(),positions=new Map();let complete=true,attemptedSubmit=false;
      const preventSubmit=event=>{if(userSubmit(event))return;attemptedSubmit=true;event.preventDefault();event.stopImmediatePropagation();};
      document.addEventListener('submit',preventSubmit,true);
      const watch=watchRequests();
      try {
        const before=new Set(pageLists().filter(visible));
        let lists=comboLists(el);
        if(!lists.some(visible)) {
          if(trigger.matches('button,input[type="submit"],input[type="image"]') && ['submit','image'].includes(trigger.type) && trigger.form)throw new Error('This dropdown trigger could submit the form.');
          el.scrollIntoView({block:'center'});focusControl(trigger);
          if(!comboLists(el).some(visible)){pressControl(trigger);trigger.click();}
        }
        const openLists=()=>{
          ensure();if(attemptedSubmit)throw new Error('This dropdown tried to submit the form.');
          const owned=comboLists(el).filter(visible);
          if(owned.length && owned.some(list=>listOptions([list]).length))return owned;
          const created=pageLists().filter(list=>visible(list) && !before.has(list)),found=newList(created);
          return found && listOptions(found).length?found:null;
        };
        // Open but empty, with nothing being fetched: a dropdown that lists choices only once
        // something is typed (a city, a school). Waiting the full time for choices that never
        // come cost three seconds on each.
        const openedAt=Date.now();
        const emptyOpen=()=>{
          if(Date.now()-openedAt<600 || watch.seen.length)return null;
          const shown=[...comboLists(el),...pageLists()].filter(list=>visible(list) && !before.has(list));
          return shown.length?shown:null;
        };
        // A dropdown you can type in is filled by typing and choosing from what the site finds,
        // so it is not waited on as long: one whose choices are slow to appear is answered as text.
        const patience=input && !input.readOnly?1200:2500;
        lists=await waitFor(openLists,500) || (arrowDown(trigger),await waitFor(()=>openLists() || emptyOpen(),patience)) || lists;
        observedLists.set(el,lists);
        await pause(60);
        const loadedOnOpen=watch.seen.length>0;
        let expected=0;
        const collect=()=>{
          ensure();
          for(const option of listOptions(lists)) {
            const label=text(option);if(label && !/^[-–—\s]+$/.test(label))labels.add(label);
            expected=Math.max(expected,Number(option.getAttribute('aria-setsize')) || 0);
          }
          for(const list of lists)expected=Math.max(expected,Number(list.getAttribute('aria-setsize')) || 0);
        };
        collect();
        for(const list of lists.filter(visible)) {
          const scroller=optionScroller(list);
          if(!scroller)continue;
          // A list short enough to show every choice at once has nothing below to load.
          if(scroller.scrollTop===0 && scroller.scrollHeight-scroller.clientHeight<=1)continue;
          positions.set(scroller,scroller.scrollTop);
          // Every choice already drawn (a plain list, not one that draws only what is in view):
          // scrolling can only make the site load more at the end, so it jumps there instead of
          // stepping through a country list a screen at a time.
          const drawn=listOptions([list]).reduce((sum,option)=>sum+option.getBoundingClientRect().height,0);
          if(drawn>=scroller.scrollHeight*0.9) {
            let end=false;
            for(let step=0;step<40 && labels.size<2000;step++) {
              ensure();
              const height=scroller.scrollHeight;
              scroller.scrollTop=height;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(120);collect();
              if(scroller.scrollHeight===height && !list.matches('[aria-busy="true"]')){end=true;break;}
            }
            if(!end)complete=false;
            continue;
          }
          scroller.scrollTop=0;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(80);collect();
          let bottom=false;
          for(let step=0;step<120 && labels.size<2000;step++) {
            ensure();
            const next=Math.min(scroller.scrollTop+Math.max(1,Math.floor(scroller.clientHeight*0.8)),scroller.scrollHeight-scroller.clientHeight);
            if(next<=scroller.scrollTop) {
              const height=scroller.scrollHeight;await pause(160);collect();
              if(height===scroller.scrollHeight){bottom=true;break;}continue;
            }
            scroller.scrollTop=next;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(80);collect();
          }
          if(!bottom)complete=false;
        }
        if(expected>labels.size || lists.some(list=>list.getAttribute('aria-busy')==='true'))complete=false;
        field.options=[...labels];field.optionsStatus=!labels.size?'unavailable':complete?'complete':'partial';
        field.answerFormat=multiChoice(el,lists,field.label)?'multiple':'single';
        // No choices until something is typed, choices that come from the server,
        // or too many to send: ChatGPT supplies plain text and the fill narrows to it.
        const editable=!!input && !input.readOnly,single=field.answerFormat!=='multiple';
        const tooLong=labels.size>LONG_LIST && single;
        // Whether typing fetches the choices from the site's server is tested by typing (nearly a
        // second each). A short list that came complete without a request (Yes/No, gender,
        // veteran status) is the whole list: a search dropdown opens empty, or on a long list.
        const shortAndWhole=complete && labels.size<=SHORT_LIST && !loadedOnOpen;
        const fromServer=editable && single && !!labels.size && (loadedOnOpen || tooLong || !shortAndWhole && await searchesServer(input,watch));
        if((!labels.size || tooLong || fromServer) && editable){entry.fullOptions=[...labels];field.options=[];field.answerFormat='text';field.fillMode='search';field.optionsStatus='not-applicable';}
        delete field.optionsError;entry.discovered=true;
      }catch(error){
        ensure();field.options=[...labels];field.optionsStatus=labels.size?'partial':'unavailable';field.optionsError=error.message;
      }finally{
        watch.stop();
        for(const [scroller,position] of positions)if(scroller.isConnected){scroller.scrollTop=position;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));}
        if(trigger.isConnected)dismissCombo(el);
        document.removeEventListener('submit',preventSubmit,true);
      }
    }
    return {scanId:currentScan,url:scanUrl,fields:entries.map(entry=>entry.field)};
  }
  // Lever's Current location is a search box: the place counts only once picked from the
  // site's own results (it keeps that choice in a hidden field). The result naming the same
  // place is picked ("Kirkland, WA, USA" is "Kirkland, Washington, United States").
  async function fillPlaceSearch(el,answer,ensure) {
    const area=el.closest('.application-field') || el.parentElement;
    const chosen=area.querySelector('input[type="hidden"]');
    const results=()=>[...area.querySelectorAll('.dropdown-results > *')].filter(visible);
    const loading=()=>[...area.querySelectorAll('.dropdown-loading-results')].some(visible);
    const city=answer.split(',')[0].trim();
    let seen=[];
    for(const query of [...new Set([answer,answer.split(',').slice(0,2).join(',').trim(),city])]) {
      ensure();focusControl(el);setValue(el,query);
      // Lever looks a place up when a key is pressed, not when the box changes.
      pressKey(el,query.slice(-1) || ' ');
      await pause(400);
      // Results come from the site: wait until they stop loading and stop changing.
      let last='',since=Date.now();
      const until=Date.now()+5000;
      while(Date.now()<until) {
        ensure();const now=results().map(text).join('|');
        if(now!==last){last=now;since=Date.now();}
        if(!loading() && now && Date.now()-since>=400)break;
        await pause(80);
      }
      const shown=results();seen=shown.map(text);
      const hit=shown.filter(node=>samePlace(text(node),answer) || normalized(text(node))===normalized(answer));
      if(hit.length!==1)continue;
      const node=hit[0],place=text(node);
      pressChoice(node);node.click();
      const taken=()=>{ensure();return (!chosen || !!chosen.value) && (normalized(el.value)===normalized(place) || samePlace(el.value,place));};
      if(await waitFor(taken,1500))return;
    }
    setValue(el,'');blurControl(el);
    throw choiceError(seen.length?'Several results could match. Choose it manually.':'The site found no results for this answer. Choose it manually.',seen,city);
  }
  async function fillCombo(entry,answer,ensure,item={}) {
    const {el,field}=entry,input=comboInput(el);
    const multiple=field.answerFormat==='multiple',answers=[...new Set([].concat(answer))];
    if(!multiple && answers.length!==1)throw new Error('Choose one dropdown option.');
    let attemptedSubmit=false;
    const preventSubmit=event=>{if(userSubmit(event))return;attemptedSubmit=true;event.preventDefault();event.stopImmediatePropagation();};
    document.addEventListener('submit',preventSubmit,true);
    const check=()=>{ensure();if(attemptedSubmit)throw new Error('The custom control tried to submit the form. Complete it manually.');};
    const click=node=>{
      check();
      const button=node.closest('button,input[type="submit"],input[type="image"]');
      if(button && (button.type==='submit' || button.type==='image') && button.form)throw new Error('This dropdown control may submit the form. Choose it manually.');
      node.click();check();
    };
    let openedLists=[];
    const options=()=>listOptions([...new Set([...comboLists(el),...openedLists.filter(list=>list.isConnected)])]);
    async function open() {
      check();
      const linked=[...comboLists(el),...openedLists.filter(list=>list.isConnected)];
      if(linked.some(list=>visible(list) && listOptions([list]).some(visible)))return;
      const before=new Set(pageLists().filter(visible));
      const trigger=input || el.querySelector('button[aria-haspopup="listbox"],button[aria-expanded]') || el;
      el.scrollIntoView({block:'center'});focusControl(trigger);if(!comboLists(el).some(visible)){pressControl(trigger);click(trigger);}
      const openLists=()=>{
        check();
        const owned=comboLists(el).filter(visible);
        if(owned.some(list=>listOptions([list]).length))return owned;
        const created=pageLists().filter(list=>visible(list) && !before.has(list));
        return newList(created) || (owned.length?owned:null);
      };
      const lists=await waitFor(openLists,400) || (arrowDown(trigger),await waitFor(openLists,800));
      if(lists){openedLists=lists;observedLists.set(el,lists);}
    }
    // Same-level degree options count only once the whole list was searched for the exact wording.
    let degreeLevels=false;
    function matching(value) {
      const available=options().filter(visible);
      let matches=available.filter(option=>normalized(text(option))===normalized(value));
      if(!matches.length)matches=available.filter(option=>choiceKey(text(option),field)===choiceKey(value,field));
      if(!matches.length)matches=dialCodeOptions(available,value);
      // The same choice in another company's wording: "Asian (United States of America)" is
      // "Asian (Not Hispanic or Latino) (United States of America)" here. Only one may fit.
      if(!matches.length) {
        const bare=label=>normalized(String(label || '').replace(/\([^)]*\)/g,' '));
        const plain=bare(value);
        if(plain && plain!==normalized(value) || /\(/.test(String(value))) {const same=available.filter(option=>bare(text(option))===plain);if(same.length===1)matches=same;}
        else if(plain) {const same=available.filter(option=>/\(/.test(text(option)) && bare(text(option))===plain);if(same.length===1)matches=same;}
      }
      // An answer naming a group and its choice ("Job Sites: LinkedIn") against a flat list:
      // the choice when the list has it, else the group.
      if(!matches.length && workdayPath(value)) {
        const {parent,child}=workdayPath(value);
        for(const part of [child,parent]) {
          const named=available.filter(option=>normalized(text(option))===normalized(part));
          if(named.length===1){matches=named;break;}
        }
      }
      // "Kirkland,WA,US" is "Kirkland, Washington, United States".
      if(!matches.length && String(value).includes(',')) {
        const same=available.filter(option=>samePlace(text(option),value));
        if(same.length===1)matches=same;
      }
      if(!matches.length && degreeLevels) {
        const degree=degreeChoice(available.map(text),value);
        if(degree)matches=available.filter(option=>text(option)===degree).slice(0,1);
      }
      if(!matches.length && field.allowFreeText) {
        const street=value=>normalized(value).replace(/\bstreet\b/g,'st').replace(/\bavenue\b/g,'ave').replace(/\broad\b/g,'rd');
        matches=available.filter(option=>street(text(option)).startsWith(street(value)+' '));
      }
      if(matches.length>1) {
        if(field.controlKind==='oracle-free-text')return null;
        throw new Error('More than one matching dropdown option. Choose it manually.');
      }
      return matches[0];
    }
    async function seek(value) {
      for(const list of [...new Set([...comboLists(el),...openedLists])].filter(visible)) {
        const scroller=optionScroller(list);if(!scroller)continue;
        scroller.scrollTop=0;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(80);
        for(let step=0;step<120;step++) {
          check();const found=matching(value);if(found)return found;
          const next=Math.min(scroller.scrollTop+Math.max(1,Math.floor(scroller.clientHeight*0.8)),scroller.scrollHeight-scroller.clientHeight);
          if(next<=scroller.scrollTop)break;
          scroller.scrollTop=next;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(80);
        }
      }
      return null;
    }
    // Inside an opened Workday group: the choice that fits one of the wanted answers is taken.
    // None fits: every choice of the group, named with it ("Job Sites > LinkedIn"), goes back
    // to ChatGPT to choose from.
    async function pickInGroup(group,wants,query) {
      const children=new Set(options().filter(visible).map(text).filter(Boolean));
      for(const list of comboLists(el).filter(visible)) {
        const scroller=optionScroller(list);if(!scroller)continue;
        for(let step=0;step<60;step++) {
          const next=Math.min(scroller.scrollTop+Math.max(1,Math.floor(scroller.clientHeight*0.8)),scroller.scrollHeight-scroller.clientHeight);
          if(next<=scroller.scrollTop)break;
          scroller.scrollTop=next;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await pause(80);check();
          options().filter(visible).forEach(option=>children.add(text(option)));
        }
      }
      const labels=[...children].filter(Boolean);
      const fit=wants.map(want=>closestOption(labels,want,field).match).find(Boolean);
      const option=fit && (options().filter(visible).find(node=>text(node)===fit) || await seek(fit));
      if(!option) {
        setValue(input,'');dismissCombo(el);
        throw choiceError('Several results could match. Choose it manually.',labels.map(label=>`${group} > ${label}`),query);
      }
      const target=option.querySelector('[data-automation-id="promptOption"]') || option;
      const chosen=()=>{check();return workdayChosen(el).length>0 || option.isConnected && selected(option);};
      click(target);
      if(await waitFor(chosen))return;
      if(target.isConnected){pressChoice(target);if(await waitFor(chosen))return;}
      throw new Error('The site did not confirm the search result. Check manually.');
    }
    const selected=option=>option.getAttribute('aria-selected')==='true' || option.getAttribute('aria-checked')==='true';
    const display=()=>{
      if(input?.value)return input.value;
      if(singleValue(el))return singleValue(el);
      if(input)return '';
      if(el.getAttribute('data-value'))return el.getAttribute('data-value');
      // Read as shown: a detached copy also reads text the page hides (a flag's own name).
      if(!el.querySelector(popupSelector+','+optionSelector))return text(el);
      const copy=el.cloneNode(true);copy.querySelectorAll(popupSelector+','+optionSelector).forEach(node=>node.remove());return text(copy);
    };
    try {
      // Already showing the answer (a site's default, such as Greenhouse's phone country "+1"):
      // left as it is. Picking it again from a list that words it differently ("United States
      // +1") could only fail.
      if(!multiple && !item.reselect) {
        const shown=normalized(display());
        if(shown && (shown===normalized(answers[0]) || choiceKey(display(),field)===choiceKey(answers[0],field) || dialCodeOptions([display()],answers[0],String).length)){dismissCombo(el);return;}
      }
      if(field.fillMode==='text') {
        if(!input || input.disabled || input.readOnly)throw new Error('This grid control has no editable text input. Complete it manually.');
        check();el.scrollIntoView({block:'center'});focusControl(input);
        const value=String(answer),key=choiceKey(value,field);
        setValue(input,key!==normalized(value)?key:value);
        // Typing may produce a filtered suggestion. Commit only a unique match;
        // never open the complete grid, enumerate it, or scroll through choices.
        // The site's rows can word it their own way ("98034 Kirkland", "$130,000 - $150,000"):
        // the one closest row counts, as in any other list.
        let picked=null;
        const closest=()=>{
          check();const shown=options().filter(visible);
          const matches=shown.filter(option=>choiceKey(text(option),field)===key);
          if(matches.length===1)return matches[0];
          if(matches.length>1)return null;
          const found=closestOption(shown.map(text),value,field).match;
          return found?shown.find(option=>text(option)===found):null;
        };
        let suggestion=await waitFor(closest,2500);
        // Typing filtered every row out ("$140,000" against ranges): the list as it opens, read
        // as far as it shows (a short list such as Veteran Status or salary bands).
        if(!suggestion && !options().some(visible)) {
          setValue(input,'');await pause(200);
          const toggle=el.querySelector('button[aria-controls],button[aria-label*="drop-down" i]');
          if(toggle)click(toggle);else arrowDown(input);
          suggestion=await waitFor(closest,2000);
          // Nothing to pick: a box that takes any text (Oracle's ZIP Code, City, Address) gets the
          // answer back. A list that takes only its own choices stays empty, and says so.
          if(!suggestion && takesAnyText(input)){check();focusControl(input);setValue(input,value);}
        }
        const accepted=()=>choiceKey(input.value,field)===key || !!picked && normalized(input.value)===normalized(picked);
        if(suggestion) {
          picked=text(suggestion);
          click(suggestion);
          // The same three ways: a grid cell that decides on the press is not clicked into place.
          const landed=()=>{check();return accepted();};
          if(!await waitFor(landed,600) && suggestion.isConnected){pressChoice(suggestion);await waitFor(landed,600);}
        }
        dismissCombo(el);await pause(160);check();
        if(!accepted() || input.getAttribute('aria-invalid')==='true')throw new Error('The site rejected the typed value. Review this field manually.');
        return;
      }
      // A dropdown with no search box is chosen from its list, whatever mode it was saved with:
      // a saved answer's mode comes from the site, and one employer's search box is another's
      // plain menu (Workday's How Did You Hear About Us?).
      if(field.fillMode==='search' && input && !input.disabled && !input.readOnly) {
        check();el.scrollIntoView({block:'center'});
        // These menus only open for a control that was pressed before typing - and the list that
        // appears has to be kept hold of: a menu a site draws outside its own control, with
        // nothing pointing at it, is found no other way. Opening it the way every other choice
        // is opened does both.
        const surface=input.closest('[class*="__control"],[class*="-control"]') || input;
        pressControl(surface);surface.click();
        await open();
        focusControl(input);await pause(300);
        const wanted=String(answer),key=choiceKey(wanted,field);
        // Aliases such as USA are typed in the site's own wording.
        const typed=key!==normalized(wanted)?key:wanted;
        // Results arrive from the site: wait until the list stops changing.
        const results=async()=>{
          await pause(300);
          const until=Date.now()+5000;let last=null,since=Date.now();
          while(Date.now()<until) {
            check();
            if(takenByWorkday())return [];
            const shown=options().filter(visible).map(text),signature=shown.join('|');
            if(signature!==last){last=signature;since=Date.now();}
            const busy=[...document.querySelectorAll('[class*="loading-message"],[class*="loadingMessage"],[aria-busy="true"]')].some(visible);
            const empty=[...document.querySelectorAll('[class*="no-options"],[class*="noOptions"]')].some(visible);
            if(!busy && (shown.length || empty) && Date.now()-since>=500)return shown;
            await pause(80);
          }
          return options().filter(visible).map(text);
        };
        // Type the full answer, then other forms until the site shows the answer.
        // Results that only share a word with it ("Master of" shows only the
        // M.B.A.) may be hiding the right one, so keep searching; several
        // options that all fit are a real choice and go to ChatGPT as they are.
        let suggestion=null,candidates=[],query='',close=false;
        // Workday lists sources in groups ("Job Sites" holds LinkedIn, Indeed, ...). Its first list,
        // before anything is typed, names the groups: offered when the search finds nothing.
        const prompt=field.controlKind==='workday-prompt';
        const topLevel=prompt?options().filter(visible).map(text).filter(Boolean):[];
        // An answer naming a group and its choice ("Job Sites > LinkedIn", "Social Media: LinkedIn").
        const path=prompt?workdayPath(wanted):null;
        const searches=[...(item.searchText?[{value:item.searchText,target:typed}]:[]),{value:typed,target:typed},
          ...(path?[{value:path.parent,target:path.parent},{value:path.child,target:path.child}]:[]),
          ...narrowingQueries(typed).map(value=>({value,target:typed}))];
        const queries=searches.filter((search,index)=>searches.findIndex(other=>other.value===search.value)===index);
        const enter=()=>pressKey(input,'Enter',{press:true});
        // Workday picks the answer itself when the search finds exactly one result: the choice
        // appears as a selected item and no list opens. That is the answer taken, not "no results".
        const takenByWorkday=()=>field.controlKind==='workday-prompt' && workdayChosen(el).some(chosen=>normalized(chosen)===normalized(typed) || normalized(chosen)===normalized(wanted) || closestOption([chosen],typed,field).match);
        for(const {value,target:aim} of queries) {
          setValue(input,value);
          if(field.controlKind==='workday-prompt')enter();
          const shown=await results();
          if(takenByWorkday())return;
          if(!shown.length)continue;
          const found=closestOption(shown,aim,field);
          if(found.match){query=value;suggestion=options().filter(visible).find(option=>text(option)===found.match);break;}
          if(!query)query=value;
          candidates=[...new Set([...candidates,...(found.candidates.length?found.candidates:shown)])];
          if(found.close){close=true;break;}
        }
        if(!suggestion) {
          setValue(input,'');dismissCombo(el);
          // The list read when the dropdown opened may hold choices the site's search never showed.
          const listed=entry.fullOptions?.length?closestOption(entry.fullOptions,typed,field):null;
          if(listed?.match)candidates=[...new Set([listed.match,...candidates])];
          else if(listed && !close)candidates=[...new Set([...candidates,...listed.candidates])];
          // Nothing found at all ("LinkedIn" sits inside a group the search does not open): the
          // groups themselves are the choice, and the answer goes along to pick inside one.
          if(!candidates.length && topLevel.length){candidates=topLevel;query=query || wanted;}
          throw choiceError(candidates.length?'Several results could match. Choose it manually.':'The site found no results for this answer. Choose it manually.',candidates,query);
        }
        const target=suggestion.querySelector('[data-automation-id="promptOption"]') || suggestion;
        // Typed text alone proves nothing: the site must also accept the result.
        // Workday shows a choice as a selected item; the text still typed in its box is not one.
        const took=()=>{
          check();
          if(prompt)return workdayChosen(el).length>0 || suggestion.isConnected && selected(suggestion);
          return suggestion.isConnected && selected(suggestion) || !!normalized(display()) && (!suggestion.isConnected || !visible(suggestion) || el.getAttribute('aria-expanded')==='false');
        };
        // The result is taken the way this control listens for it, as a choice from an open list
        // is: a click first, then the press itself for the menus that decide on it and cancel the
        // click after (which is how a searched country stayed unchosen), then the keyboard.
        const parentLabel=text(suggestion),before=options().filter(visible).map(text).join('|');
        click(target);
        let committed=await waitFor(took);
        // A Workday group opens its own list in place of the results instead of being chosen.
        if(!committed && prompt) {
          const opened=await waitFor(()=>{check();const now=options().filter(visible).map(text);return now.length && now.join('|')!==before && !workdayChosen(el).length?now:null;},1200);
          if(opened)return await pickInGroup(parentLabel,[...(path && normalized(path.parent)===normalized(parentLabel)?[path.child]:[]),wanted,item.searchText,workdayPath(item.searchText)?.child].filter(Boolean),query);
        }
        if(!committed && target.isConnected){check();pressChoice(target);committed=await waitFor(took);}
        if(!committed && suggestion.isConnected){await keyChoice(input,suggestion,check);committed=await waitFor(took);}
        if(!committed)throw new Error('The site did not confirm the search result. Check manually.');
        return;
      }
      await open();
      if(multiple && multiValues(el).length+options().filter(selected).length===0 && comboControl(el)?.querySelector('[class*="--is-multi"]')) {
        for(const value of answers) {
          await open();const option=matching(value);
          if(!option)throw new Error('No matching dropdown option appeared. Check this field manually.');
          click(option);await pause(120);
        }
        const chosen=multiValues(el).map(value=>choiceKey(value,field));
        if(chosen.length!==answers.length || answers.some(value=>!chosen.includes(choiceKey(value,field))))throw new Error('The multiple-choice selection did not match the approved answers. Check manually.');
        dismissCombo(el);return;
      }
      if(multiple) {
        const initial=options();
        if(!initial.length || initial.some(option=>!option.hasAttribute('aria-selected') && !option.hasAttribute('aria-checked')))throw new Error('This multiple-choice dropdown does not expose its selected options. Complete it manually.');
        for(const option of initial.filter(selected))if(!answers.some(value=>choiceKey(text(option),field)===choiceKey(value,field))) {
          await open();const current=options().find(node=>normalized(text(node))===normalized(text(option)) && visible(node));
          if(!current)throw new Error('A selected dropdown option could not be cleared. Check manually.');
          click(current);await pause(100);
        }
      }
      for(const value of answers) {
        if(multiple)await open();
        let option=matching(value);
        if(!option && input && !input.readOnly && !multiple) {
          setValue(input,String(value));
          // Lists that search on key presses only (SuccessFactors' paginated picklist filters on keyup).
          pressKey(input,String(value).slice(-1) || ' ');
          option=await waitFor(()=>{check();return matching(value);});
        }
        if(!option && !field.allowFreeText)option=await seek(value);
        // A phone's kind given in other words than the list's (Landline where it offers Home,
        // Cell where it offers Mobile): the same kind of phone is taken.
        if(!option && !multiple && /\bphone\b[^?]{0,20}\btype\b|\btype of (?:tele)?phone\b/i.test(field.label || '')) {
          await open();
          const kinds=/land|home|house|fixed/i.test(String(value))?[/\bhome\b|land|fixed|residen/i,/\bmobile\b|\bcell/i]:/work|office|business/i.test(String(value))?[/work|office|business/i]:[/\bmobile\b|\bcell/i,/\bhome\b|land/i];
          for(const kind of kinds){option=options().find(node=>visible(node) && kind.test(text(node)));if(option)break;}
        }
        if(!option && !multiple && isDegreeField(field)) {
          degreeLevels=true;
          if(input && !input.readOnly && input.value)setValue(input,'');
          await open();option=matching(value) || await seek(value);
        }
        if(!option) {
          if(field.allowFreeText && !multiple && input && normalized(input.value)===normalized(value) && (field.controlKind==='oracle-free-text' || !options().some(visible)))continue;
          throw new Error('No matching dropdown option appeared. Check this field manually.');
        }
        const label=text(option),code=option.getAttribute('data-value') || option.getAttribute('value');
        const beforeDisplay=display();
        const took=()=>{
          check();
          // Some sites show a short form of the chosen option, such as +1 for "United States +1".
          const shown=normalized(display());
          const valueMatches=choiceKey(display(),field)===choiceKey(label,field) || choiceKey(display(),field)===choiceKey(value,field) || code && display()===code || !!shown && normalized(label).includes(shown);
          const selectionChanged=display()!==beforeDisplay || !option.isConnected || !visible(option) || el.getAttribute('aria-expanded')==='false';
          return option.isConnected && selected(option) || !multiple && valueMatches && selectionChanged;
        };
        let kept=true;
        if(!multiple || !selected(option)) {
          click(option);
          kept=await waitFor(took);
          // Clicked, and the site did not take it: the control listens for the press itself, or
          // only for the keyboard. Each is tried once, and the choice is checked after each.
          if(!kept && option.isConnected) {
            check();pressChoice(option);
            kept=await waitFor(took);
          }
          if(!kept && option.isConnected) {
            await keyChoice(input || el.querySelector('button[aria-haspopup="listbox"],button[aria-expanded]') || el,option,check);
            kept=await waitFor(took);
          }
        }
        if(!kept)throw new Error('The site did not confirm the dropdown selection. Check manually.');
      }
      if(multiple) {
        const chosen=options().filter(selected).map(option=>choiceKey(text(option),field));
        if(chosen.length!==answers.length || answers.some(value=>!chosen.includes(choiceKey(value,field))))throw new Error('The multiple-choice selection did not match the approved answers. Check manually.');
      }
      dismissCombo(el);await pause(160);check();
      if(!multiple && input && !normalized(display()))throw new Error('The site cleared the selected value. Check manually.');
    }catch(error){
      // For the issue log: what the site offered at the moment it failed, and what the control
      // showed, read before the list is closed.
      try{
        const offered=[...new Set([...options(),...listOptions(pageLists().filter(visible))].map(text).filter(Boolean))];
        error.shown=offered.slice(0,60);error.shownCount=offered.length;error.display=String(display() || '').slice(0,200);
      }catch(_){}
      try{dismissCombo(el);}catch(_){}
      throw error;
    }finally{document.removeEventListener('submit',preventSubmit,true);}
  }
  // Read the control back after every field is filled: answering one question
  // can re-render or reset another.
  function fieldHolds(entry,item) {
    if(entry)reattach(entry);
    if(!entry || !entry.el.isConnected)return false;
    const {el,members,field}=entry,answers=[].concat(item.answer);
    if(field.type==='file')return true;
    if(field.controlKind==='sdf-select')return !!sdfValue(el);
    if(field.controlKind==='smart-list')return !!smartValue(smartListOf(el));
    if(field.controlKind==='pcty-list')return !!pctyValue(pctyBox(el));
    if(field.controlKind==='taleo-pick')return !!el.value.trim();
    if(field.controlKind==='tags')return !!tagsIn(tagBox(el)).length;
    if(field.type==='combobox') {
      const input=comboInput(el);
      if(menuButton(el))return !!menuButtonValue(el);
      return field.answerFormat==='multiple' || !input || !!normalized(input.value || singleValue(el));
    }
    if(field.type==='select' || field.type==='multiselect') {
      const chosen=[...el.selectedOptions].map(text);
      return chosen.length===answers.length && answers.every(answer=>chosen.includes(answer));
    }
    if(field.type==='radio' || field.type==='checkbox')return members.every((member,index)=>{
      // Button-style choices may show their state only through styling.
      if(!member.matches('input') && !member.hasAttribute('aria-checked') && !member.hasAttribute('aria-pressed'))return true;
      const checked=member.checked===true || member.getAttribute('aria-checked')==='true' || member.getAttribute('aria-pressed')==='true';
      return checked===answers.includes(field.options[index]);
    });
    return !!String(fieldText(el) || '').trim();
  }
  // What the control shows now, in the site's own wording: the chosen option's
  // text rather than the answer that was typed to find it. Null when empty.
  function currentValue(entry) {
    if(entry)reattach(entry);
    if(!entry || !entry.el.isConnected)return null;
    const {el,members,field}=entry;
    let value;
    if(field.type==='file' || field.type==='password')return null;
    if(field.type==='radio' || field.type==='checkbox') {
      const chosen=members.map((member,index)=>(member.checked===true || member.getAttribute('aria-checked')==='true' || member.getAttribute('aria-pressed')==='true')?field.options[index]:null).filter(Boolean);
      value=field.type==='checkbox' && members.length===1?(chosen.length?chosen:null):field.type==='radio'?chosen[0]:chosen;
    } else if(field.type==='select' || field.type==='multiselect') {
      const chosen=[...el.selectedOptions].filter(option=>option.value && !option.disabled && !placeholderOption(option)).map(text);
      value=field.type==='multiselect'?chosen:chosen[0];
    } else if(field.controlKind==='smart-list') {
      value=smartValue(smartListOf(el));
    } else if(field.controlKind==='pcty-list') {
      value=pctyValue(pctyBox(el));
    } else if(field.controlKind==='taleo-pick') {
      value=taleoChoices(taleoPick(el)).filter(choice=>choice.input.checked).map(choice=>choice.name);
    } else if(field.controlKind==='tags') {
      value=tagsIn(tagBox(el)).join(', ');
    } else if(field.controlKind==='sdf-select') {
      value=sdfValue(el);
    } else if(field.type==='combobox') {
      const input=comboInput(el);
      if(field.answerFormat==='multiple') {
        const labels=multiValues(el);
        value=labels.length?labels:listOptions(observedLists.get(el) || []).filter(option=>option.getAttribute('aria-selected')==='true').map(text);
      } else value=singleValue(el) || input?.value || (!input && el.getAttribute('data-value')) || (menuButton(el)?menuButtonValue(el):'');
    } else value=fieldText(el);
    if(Array.isArray(value))return value.length?value:null;
    return String(value ?? '').trim() || null;
  }
  function values() {
    if(!samePage())throw new Error('The application page changed.');
    return {scanId,values:[...scanned].map(([id,entry])=>({id,value:currentValue(entry),preset:entry.el.isConnected && preset(entry.el,entry.members || [],entry.field.type)}))};
  }
  // A site that draws a block again (Workday redraws a job's entry as soon as one of its boxes
  // changes) replaces the boxes the scan saw with new ones of the same id. The question is the
  // same, so the new box is taken in its place rather than the field being called changed.
  // A box that becomes the browser's date box once focused (Paylocity) is still the same box.
  const sameKind=(a,b)=>a===b || ['text','date'].includes(a) && ['text','date'].includes(b);
  function reattach(entry) {
    if (entry.el.isConnected || !entry.el.id || entry.members?.length > 1) return;
    const again = document.getElementById(entry.el.id);
    if (!again || again.tagName !== entry.el.tagName || !sameKind(again.type, entry.el.type)) return;
    if (!sameQuestion(label(again), entry.label)) return;
    entry.el = again;
    if (entry.members?.length === 1) entry.members = [again];
  }
  // A question the page drew again, or read again since the answers were asked for (Workday
  // redraws a step's boxes; Greenhouse its education block), is the same question: it is found
  // in the current reading by its label (and job or school entry), the page read once more if
  // need be. Only one match counts.
  let rescannedFor=null;
  function relocate(item) {
    const current=scanned.get(item.id);
    if(current){reattach(current);if(item.scanId===scanId && current.el.isConnected)return;}
    if(!item.label)return;
    const find=()=>[...scanned].filter(([,other])=>other.el.isConnected && !other.field.manualOnly && sameKind(other.field.type,item.type)
      && sameQuestion(other.label,item.label) && JSON.stringify(other.field.experience || null)===JSON.stringify(item.experience || null));
    let same=find();
    if(!same.length && rescannedFor!==item.scanId){rescannedFor=item.scanId;try{scan();}catch(_){}same=find();}
    if(same.length===1){item.id=same[0][0];item.scanId=scanId;}
  }
  // An address box with Google's place suggestions under it (ADP's Address Line 1): the address
  // is kept as typed and the list closed, so it covers nothing and no suggestion is taken. A
  // suggestion would rewrite the address in Google's words and overwrite City, State and Zip,
  // which are filled from your profile as their own questions.
  async function closePlaceList(el,typed) {
    await pause(350);
    const open=()=>[...document.querySelectorAll('.pac-container')].filter(visible);
    pressKey(el,'Escape');
    if(document.activeElement===el)el.blur();
    await pause(150);
    for(const list of open())list.style.display='none';
    if(String(el.value)!==String(typed)){setValue(el,typed);el.blur();await pause(150);for(const list of open())list.style.display='none';}
  }
  async function fillOne(item) {
      relocate(item);
      const entry = scanned.get(item.id);
      if (entry) reattach(entry);
      if (!entry || item.scanId !== scanId || !entry.el.isConnected || entry.field.manualOnly) throw new Error('Field changed or requires manual input. Rescan.');
      const {el,members,field} = entry;
      // Earlier answers can come from a previous scan that already read this control.
      for(const name of ['answerFormat','fillMode'])if(item[name]!==undefined)field[name]=item[name];
        if (!['radio','checkbox'].includes(field.type) && !sameQuestion(label(el),entry.label)) throw new Error('Question changed. Rescan.');
        if(field.controlKind==='sdf-select') {
          await fillSdfSelect(entry,item.answer,()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');});
        } else if(field.controlKind==='taleo-pick') {
          await fillTaleoPick(entry,item.answer,()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');});
        } else if(field.controlKind==='pcty-list' || field.controlKind==='tags') {
          await (field.controlKind==='tags'?fillTags:fillPctyList)(entry,item.answer,()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');});
        } else if(field.controlKind==='smart-list') {
          await fillSmartList(entry,item.answer,()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');});
        } else if(field.type==='combobox') {
          await fillCombo(entry,item.answer,()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');},item);
        } else if(field.type==='file') {
          // Only the job's own exported resume, as DOCX or PDF.
          const KINDS={'resume.docx':['.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],'resume.pdf':['.pdf','application/pdf']};
          if(!field.resumeUpload || !item.file || !KINDS[item.file.name])throw new Error('Only the generated resume can be uploaded here.');
          const fileName=item.file.name, [extension,mime]=KINDS[fileName];
          // An upload behind a button is opened first; the box it reveals is the one filled.
          const box=field.opensPicker?await revealUpload(entry):el;
          const accept=(box.accept || '').toLowerCase().split(',').map(value=>value.trim()).filter(Boolean).map(value=>/^\w+$/.test(value)?'.'+value:value);
          if(accept.length && !accept.some(value=>[extension,mime,'application/*','*/*'].includes(value)))throw new Error(`This upload field does not accept ${extension.slice(1).toUpperCase()}. Choose a file manually.`);
          const bytes=Uint8Array.from(atob(item.file.base64),char=>char.charCodeAt(0));
          entry.uploadArea=entry.uploadBox || box.closest('.file-upload,[role="group"],fieldset,.form-group') || box.parentElement;
          // Bars on the page before the file goes in (a form's step tracker) are not the upload's.
          if(onPaylocity())entry.formBefore=paylocityForm();
          entry.barsBefore=new Set([...document.querySelectorAll(PROGRESS_BAR)].filter(visible).map(barKind));
          if(onTaleo()){entry.uploadInput=await addTaleoResume(new File([bytes],fileName,{type:mime}));entry.uploadName=fileName;return;}
          const transfer=new DataTransfer();transfer.items.add(new File([bytes],fileName,{type:mime}));
          box.files=transfer.files;box.dispatchEvent(new Event('input',{bubbles:true}));box.dispatchEvent(new Event('change',{bubbles:true}));
          // A site may take the file and empty its box at once (Workday does): whether it kept
          // the file is judged by uploadFinished, from the file name the page shows.
          if(box.files[0]?.name!==fileName && !onWorkday() && !onSmart())throw new Error('The site did not keep the selected file. Upload it manually.');
          entry.uploadInput=box;entry.uploadName=fileName;
          // A file box in a dialog of its own (SuccessFactors) may want its Upload pressed.
          const dialog=field.opensPicker && box.closest('[role="dialog"],[role="alertdialog"],.modal,[class*="dialog" i],[class*="Dialog"]');
          if(dialog) {
            await pause(500);
            const go=[...dialog.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]')].find(button=>visible(button) && !button.disabled && /^(?:upload|attach|save|ok|done|submit|confirm)$/i.test((text(button) || button.value || '').trim()));
            if(go){go.click();await pause(800);}
          }
        } else if (field.type === 'select' || field.type === 'multiselect') {
          if(field.fillMode==='local') {
            const found=closestOption([...el.options].filter(o=>o.value && !o.disabled).map(text),String(item.answer),field);
            if(!found.match)throw choiceError('Several options could match. Choose it manually.',found.candidates,'');
            item.answer=found.match;
          }
          const answers = [].concat(item.answer);const options = [...el.options];
          if (answers.some(answer => !options.some(o => !o.disabled && text(o) === answer))) throw new Error('Option changed or missing.');
          const choose=()=>{
            for (const option of options) option.selected = answers.includes(text(option));
            el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
          };
          choose();
          // The list can show the choice while React still holds the old one.
          if(!el.multiple) {
            const wanted=el.value,registered=async()=>{for(let tries=0;tries<8;tries++){await pause(tries?50:10);const held=reactValue(el);if(held===undefined || held===wanted)return true;}return false;};
            if(el.isConnected && !await registered()) {
              focusControl(el);choose();blurControl(el);
              if(el.isConnected && !await registered())throw new Error('The page shows this choice but the site did not register it. Choose it manually.');
            }
          }
        } else if (field.type === 'radio' || field.type === 'checkbox') {
          const answers = [].concat(item.answer);const labels = field.options;
          if (answers.some(a => !labels.includes(a))) throw new Error('Choose an exact option.');
          if (members.some(member => member.tagName === 'BUTTON' && member.type === 'submit' && !choiceButton(member))) throw new Error('This option may submit the form. Choose it manually.');
          for (let i=0;i<members.length;i++) {
            const member = members[i], desired = answers.includes(labels[i]);
            // Radios: only the wanted one is touched; the site clears the others.
            if (field.type !== 'radio' || desired) await setChoice(member,desired,item.reselect);
          }
        } else if (editableBox(el)) {
          // A contenteditable box takes text as typed input, so the site's editor sees it.
          focusControl(el);el.focus();
          const range=document.createRange();range.selectNodeContents(el);
          const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
          if(!document.execCommand('insertText',false,String(item.answer)) || normalized(text(el))!==normalized(item.answer)) {
            el.textContent=String(item.answer);el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:String(item.answer)}));
          }
          blurControl(el);
          if(normalized(text(el))!==normalized(item.answer))throw new Error('Site reformatted or rejected the value. Check manually.');
        } else if (el.matches('input.location-input,input[data-qa="location-input"]')) {
          await fillPlaceSearch(el,String(item.answer),()=>{if(!samePage() || item.scanId!==scanId || !el.isConnected)throw new Error('The application field changed. Rescan before filling.');});
        } else {
          // A numeric month box (Workday's MM spinbutton) takes "12", not "December".
          const monthName=el.getAttribute('role')==='spinbutton' && el.getAttribute('aria-valuemax')==='12'?MONTH_ABBR.indexOf(String(item.answer).trim().slice(0,3).toLowerCase()):-1;
          // A date box takes the date in the way it shows it (its mm/dd/yyyy placeholder).
          // Paylocity's turns into the browser's own date box once focused, which takes 2026-12-21
          // only: the way it shows it is read again then.
          const dateShape=()=>dateBoxFormat(el);
          if(dateShape()){focusControl(el);await pause(80);}
          const dated=dateShape()?dateAnswer(String(item.answer),dateShape()):null;
          let typed=monthName>=0 && /^[a-z]/i.test(String(item.answer).trim())?String(monthName+1):dated?dated.text:String(item.answer);
          // One part of a date given the whole of it ("2026-12-21" for Month): its own part is taken.
          if(el.getAttribute('role')==='spinbutton' && /\d+[-\/.]\d+[-\/.]\d+/.test(typed)) {
            const whole=dateAnswer(typed,'MM/DD/YYYY')?.date,hint=dateHint(el);
            if(whole)typed=String(/month/i.test(hint)?whole.getMonth()+1:/\bday\b|dateSectionDay/i.test(hint)?whole.getDate():whole.getFullYear());
          }
          // "How many years" / "number of years": the number itself ("10", not "10 years"), as a box
          // that checks for a number takes it (SuccessFactors: "Invalid number.").
          if(/\b(?:number of|how many)\b[^?]{0,40}\byears?\b|\byears? of (?:experience|professional)/i.test(field.label) && /^\s*\d+(?:\.\d+)?\s*\+?\s*(?:years?|yrs?)?\.?\s*$/i.test(typed))typed=typed.match(/\d+(?:\.\d+)?/)[0];
          // A phone box that takes digits only (type="number").
          if(el.type==='number' && /[^\d.-]/.test(typed) && /\d/.test(typed))typed=typed.replace(/[^\d.]/g,'');
          // The page prints the currency sign before the box (ADP's desired salary) and takes only
          // the number: "$140,000" is refused there.
          if(/^[$€£]$/.test(text(el.previousElementSibling))) {
            const numbers=typed.match(/\d[\d,]*(?:\.\d+)?/g) || [];
            if(numbers.length===1 && !/\d\s*[km]\b/i.test(typed))typed=numbers[0].replace(/,|\.0+$/g,'');
          }
          // Refused although it already reads the same: emptied first, so typing it is a change.
          if(item.reselect && String(el.value)===typed)setValue(el,'');
          focusControl(el);setValue(el,typed);blurControl(el);
          if(el.getAttribute('role')==='spinbutton'){el.dataset.resumeApplyPart=typed;await commitWorkdayDate(el);}
          if(el.matches('.pac-target-input'))await closePlaceList(el,typed);
          // Input masks restyle values such as phone numbers; losing the content is the failure.
          const compact=value=>String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
          let wanted=compact(typed);
          // The same day written the other way round is still that day.
          let day=dated?.date;
          const sameDay=value=>{const kept=day && value && dateAnswer(String(value),'MM/DD/YYYY');return !!kept && +startOfDay(kept.date)===+startOfDay(day);};
          const holds=value=>{const kept=compact(value);return !wanted || !!kept && (kept.includes(wanted) || wanted.includes(kept)) || sameDay(value);};
          // A start date of today, where the site wants one still to come: the next day is.
          if(dated && !holds(el.value) && dated.date<=startOfDay(new Date()) && /avail|start|join/i.test(field.label)) {
            await pause(150);
            focusControl(el);await pause(80);
            day=new Date(startOfDay(new Date()).getTime()+86400000);
            typed=formatDate(day,dateShape());wanted=compact(typed);
            setValue(el,typed);blurControl(el);await pause(150);
          }
          if(!holds(el.value))throw new Error('Site reformatted or rejected the value. Check manually.');
          // A React field can show the text while its state never changed (it ignored
          // the synthetic events). Compare React's own value once it has re-rendered;
          // if it missed the answer, type it again as real keystrokes would.
          if(wanted && reactValue(el)!==undefined) {
            const registered=async()=>{await pause(50);const held=reactValue(el);return held===undefined || holds(held);};
            if(!await registered()) {
              const notTaken=new Error('The page shows this answer but the site did not register it. Retype it manually.');
              if(!typeInto(el,typed))throw notTaken;
              if(!holds(el.value) || !await registered())throw notTaken;
            }
          }
        }
  }
  async function fill(items) {
    if (!samePage()) throw new Error('The application page changed. Scan and review again.');
    const errors=new Map(),tries=new Map(),lastShown=new Map();
    const at=haltCount,going=()=>{if(at!==haltCount)throw new Error(STOPPED);};
    // Each try's outcome is kept for the issue log: a first try that worked and a second that
    // failed reads very differently from two failures.
    const attempt=async item=>{
      going();
      const log=tries.get(item) || [];tries.set(item,log);
      try{await fillOne(item);errors.delete(item);log.push('filled');}
      catch(error){
        // A box drawn again as it was chosen in (a list that redraws on a pick): read afresh, it
        // may already show the answer. Then it is filled, not failed.
        if(/changed|rescan/i.test(error.message || '') && !item.file) {
          await pause(300);try{scan();}catch(_){ /* the page is gone */ }
          relocate({...item,scanId:'stale'});
          const now=[...scanned.values()].find(entry=>entry.el.isConnected && sameQuestion(entry.label,item.label) && entry.field.type===item.type);
          const shown=now?currentValue(now):null,wanted=[].concat(item.answer).map(normalized).join('|');
          if(shown!=null && [].concat(shown).map(normalized).join('|')===wanted){errors.delete(item);log.push('filled (the box was drawn again)');return;}
        }
        errors.set(item,error);log.push(String(error.message || error).slice(0,200));if(error.shown)lastShown.set(item,error);
      }
    };
    for(const item of items)await attempt(item);
    // A moment for the form to react (a site may clear or reformat what went in) before checking.
    await pause(300);
    for(const item of items) {
      const failed=errors.get(item);
      // Search results that need a decision go back to ChatGPT rather than being retried.
      if(item.file || !samePage() || failed?.candidates || /submit/i.test(failed?.message || ''))continue;
      // Dropdowns already confirm their own selection; refilling one only repeats the slow path.
      if(!failed && (scanned.get(item.id)?.field.type==='combobox' || fieldHolds(scanned.get(item.id),item)))continue;
      await attempt(item);
      await pause(200);
      if(!errors.has(item) && !fieldHolds(scanned.get(item.id),item))errors.set(item,new Error('The site cleared this answer. Check it manually.'));
    }
    return items.map(item=>{
      const failed=errors.get(item);
      const log=tries.get(item) || [];
      const trace=log.length>1?{attempts:log}:{};
      if(failed) {
        const seen=failed.shown?failed:lastShown.get(item);
        return {id:item.id,error:failed.message,...(failed.candidates?.length?{candidates:failed.candidates,query:failed.query}:{}),
          ...(seen?{shown:seen.shown,shownCount:seen.shownCount,display:seen.display}:{}),...trace};
      }
      const shown=item.file?null:currentValue(scanned.get(item.id));
      return {id:item.id,filled:true,...(shown!=null?{value:shown}:{}),...trace};
    });
  }
  // An upload the site hides behind a button ("Import resume from": your device, Dropbox,
  // Google Drive). The button is pressed, the choice that means a file from this computer is
  // taken, and the file box that appears is handed back. A click made by a script cannot open
  // the operating system's file dialog, so nothing pops up in front of you; when no box appears
  // the menu is closed again and the step says so, and the plain resume field on the form is
  // still uploaded to (background.js).
  const FROM_DEVICE=/\b(?:device|computer|desktop|local|machine|my files|file system|browse|upload a file|choose a file|from file|this computer)\b/i;
  const FROM_ELSEWHERE=/dropbox|google|g ?drive|one ?drive|icloud|linked ?in|url|link|paste/i;
  async function revealUpload(entry) {
    const uploads=()=>[...document.querySelectorAll('input[type="file"]')].filter(input=>!input.disabled);
    const before=new Set(uploads());
    const openMenu=()=>pageLists().filter(visible).at(-1);
    const revealed=()=>{
      const menu=openMenu();
      return menu && uploads().find(input=>menu.contains(input))
        || uploads().find(input=>!before.has(input))
        || entry.uploadBox?.isConnected && uploads().find(input=>entry.uploadBox.contains(input))
        || null;
    };
    const waitFor=async find=>{for(let tries=0;tries<15;tries++){const found=find();if(found)return found;await pause(100);}return null;};
    entry.el.click();
    let box=await waitFor(revealed);
    if(!box) {
      const menu=openMenu();
      const choices=menu?[...menu.querySelectorAll(`${optionSelector},button,a,label,li`)].filter(visible):[];
      const device=choices.find(node=>FROM_DEVICE.test(text(node)) && !FROM_ELSEWHERE.test(text(node)));
      if(device){device.click();box=await waitFor(revealed);}
    }
    if(!box) {
      document.activeElement?.dispatchEvent?.(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      throw new Error('This site asks for the resume through its own file picker, which cannot be opened from here. Attach it on the form yourself.');
    }
    return box;
  }
  // Attaching a file only starts the upload. Wait for the site to finish it.
  const PROGRESS_BAR='[role="progressbar"],progress,[class*="progress" i]';
  // What kind of bar it is, the same after the page draws it again.
  const barKind=bar=>`${bar.tagName}|${bar.id}|${bar.getAttribute('class') || ''}`;
  async function uploadFinished(id,ms=45000) {
    const entry=scanned.get(id);
    if(!entry)return {status:'failed',message:'The upload field changed. Check it on the form.'};
    // The file that went in (resume.docx or resume.pdf), as the site will show its name.
    const fileName=entry.uploadName || 'resume.docx', NAMED=new RegExp(`\\b${fileName.replace('.','\\.')}\\b`,'i');
    const area=()=>entry.uploadArea?.isConnected?entry.uploadArea:document.body;
    // A page-wide search also finds bars that have nothing to do with the upload, such as
    // Workday's step tracker, so a file the site lists as uploaded settles it.
    // So are bars that were there before the file went in: ADP replaces its upload box once it has
    // the file, and the step tracker left on the page then looked like an upload that never ended.
    const busy=()=>[...area().querySelectorAll(PROGRESS_BAR)].some(bar=>visible(bar) && !entry.barsBefore?.has(barKind(bar)));
    // Workday lists the uploaded file apart from its drop zone (file-upload-item): first as
    // uploading, then as "Successfully Uploaded!".
    const listed=()=>[...document.querySelectorAll('[data-automation-id*="file-upload" i],[data-automation-id*="fileUpload" i]')]
      .filter(node=>visible(node) && NAMED.test(node.textContent || ''));
    const listedDone=()=>{
      const nodes=listed();
      return nodes.some(node=>/successfully uploaded|upload(?:ed)? (?:complete|successful)/i.test(node.textContent || '')) ||
        nodes.length>0 && !nodes.some(node=>/\buploading\b/i.test(node.textContent || ''));
    };
    // An autofill upload is read by the site in a pop-up of its own ("Processing your resume ...
    // 100% completed", Workable), outside the upload box. Until it closes the site is still
    // filling the form and attaching the file itself: going on early filled the form under it
    // and uploaded the resume a second time into the field it was about to fill.
    const READING=/\b(?:processing|parsing|reading|analy[sz]ing|importing|scanning|extracting)\b[^.]{0,40}\b(?:resume|r[eé]sum[eé]|cv)\b|\b\d{1,3}\s?% complete/i;
    const reading=()=>[...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"],[class*="modal" i],[class*="overlay" i]')]
      .some(node=>visible(node) && READING.test((node.innerText || '').slice(0,600)));
    await pause(300);
    const until=Date.now()+ms;
    // SmartRecruiters takes the file and empties its box at once, then lists the file by name in
    // its Resume section, inside web components.
    if(onSmart()) {
      const section=insideOf(entry.uploadInput || entry.el,'oc-resume-upload') || document.querySelector('oc-resume-upload') || deepAll('oc-resume-upload')[0];
      const shown=()=>smartFile(section,NAMED);
      while(!shown() && Date.now()<until)await pause(200);
      return shown()?{status:'done'}:{status:'failed',message:`The site did not show ${fileName} as uploaded.`};
    }
    if(onTaleo()) {
      const kept=()=>{const area=taleoResume();return !!area && NAMED.test(area.innerText || '') && ![...area.querySelectorAll('.oracletaleocwsv2-save-edit-trigger')].some(visible);};
      while(!kept() && Date.now()<until)await pause(200);
      return kept()?{status:'done'}:{status:'failed',message:`The site did not save ${fileName}.`};
    }
    if(onPaylocity()) {
      // First until the form changes (or it plainly will not), then until it has been still a while.
      const shown=()=>NAMED.test(document.body.innerText || ''),from=Date.now();
      while((!shown() || paylocityForm()===entry.formBefore || !paylocityEntries('work')) && Date.now()-from<(shown()?15000:30000))await pause(250);
      for(let last=paylocityForm(),still=Date.now();Date.now()-still<2000 && Date.now()<until;) {
        await pause(250);
        const now=paylocityForm();
        if(now!==last){last=now;still=Date.now();}
      }
      return shown()?{status:'done'}:{status:'failed',message:`The site did not show ${fileName} as uploaded.`};
    }
    while((busy() && !listedDone() || reading()) && Date.now()<until)await pause(200);
    if(reading())return {status:'stuck',message:`The site is still reading ${fileName}.`};
    if(busy() && !listedDone())return {status:'stuck',message:`The site started uploading ${fileName} but did not finish.`};
    await pause(300);
    // An autofill box hands the file on: the site then shows it beside its own resume field
    // ("resume.docx  Replace file", Workable) rather than in the box it went into.
    const besideUpload=()=>[...document.querySelectorAll('input[type="file"]')].some(input=>{
      let node=input.parentElement;
      for(let depth=0;node && depth<4;depth++,node=node.parentElement)if(NAMED.test(node.innerText || ''))return true;
      return false;
    });
    const nameShown=normalized(text(area())).includes(normalized(fileName)) || listedDone() || besideUpload();
    // The field itself, or the box a button revealed when the resume went in.
    const filled=entry.uploadInput?.isConnected?entry.uploadInput:entry.el;
    if(nameShown || filled.isConnected && filled.files?.[0]?.name===fileName)return {status:'done'};
    return {status:'failed',message:`The site did not keep ${fileName}.`};
  }
  // Screens only the user can get past. Invisible reCAPTCHA badges don't count.
  // ---------- Signing in, signing up, or going on as a guest ----------
  // A site that wants an account before it takes an application. Applying as a guest is always
  // preferred: it leaves no account behind. Otherwise an account is made, and only a site that
  // already has one is signed in to. Nothing here is ever logged or sent anywhere: the page is
  // told what to do, and the answer says only what was done.
  const GUEST = /\b(?:continue|apply|proceed|carry on)\b[^.]{0,20}\bas (?:a )?guest\b|\bguest (?:apply|application|checkout)\b|\bapply without (?:an )?account\b|\bwithout (?:creating|an) account\b|\bskip (?:sign|creating|account)|\bquick apply\b[^.]{0,6}\bno account\b|\bapply (?:without|with no) (?:an )?account\b/i;
  const SIGN_UP = /\b(?:create|make|set up)\s+(?:a\s+|an\s+|your\s+)?account\b|\bsign\s?up\b|\bregister\b|\bjoin now\b|\bnew (?:user|account)\b/i;
  const SIGN_IN = /\bsign\s?in\b|\blog\s?in\b|\blogin\b|\bcontinue with (?:your )?(?:email|account)\b/i;
  const boxFor = (root, kinds) => [...root.querySelectorAll('input:not([type="hidden"])')].find(input => {
    if (!visible(input) || input.disabled || input.readOnly) return false;
    const hint = `${input.type} ${input.name} ${input.id} ${input.getAttribute('autocomplete') || ''} ${input.getAttribute('data-automation-id') || ''} ${input.placeholder || ''} ${input.getAttribute('aria-label') || ''} ${label(input)}`;
    return kinds.test(hint);
  }) || null;
  // What this page is asking for, and the controls to do it with. Null when it asks for neither.
  // The first page of a sign-in that asks for the email alone and a Next button, with the
  // password on the page after (iCIMS: "Email" and Next, then either its sign-in or its
  // make-an-account page). A form holding nothing else to fill, on a page about logging in.
  // A consent box on the email step (GitHub's iCIMS: "I accept" the privacy policy), which keeps
  // its Next button disabled until it is ticked. Consents are agreed to, as on the form itself.
  const consentBoxes = scope => [...scope.querySelectorAll('input[type="checkbox"]')].filter(box =>
    (visible(box) || [...(box.labels || [])].some(visible) || visible(box.parentElement)) && !box.disabled
    && /agree|accept|terms|privacy|consent|gdpr/i.test(`${box.name} ${box.id} ${label(box)}`));
  // A sign-in screen that shows its boxes only once you choose email (Workday: "Sign in with
  // Google" or "Sign in with email").
  function revealSignIn() {
    const own = document.querySelector('[data-automation-id="SignInWithEmailButton"]');
    if (own && visible(own)) return own;
    return [...document.querySelectorAll('button,[role="button"]')].find(el => visible(el) && /^(?:(?:sign|log) ?(?:in|up)|create (?:an )?account|continue|register) with (?:your )?e-?mail(?: address)?$/i.test(text(el))) || null;
  }
  // A choice of how to apply that offers a way without an account (JobDiva: Sign Into My
  // Account / Create an Account + Apply / Quick Apply (No Account)), with nothing yet to fill in.
  function guestOnly() {
    const named = el => (text(el) || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const guest = [...document.querySelectorAll('button,[role="button"],a[href]')].find(el => visible(el) && !el.disabled && GUEST.test(named(el)));
    if (!guest) return null;
    const boxes = [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]),select,textarea')].filter(el => visible(el) && !el.closest('header,nav,footer,[role="search"]'));
    return boxes.length <= 1 ? guest : null;
  }
  function emailFirst() {
    const fillable = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]),select,textarea';
    for (const form of [...document.querySelectorAll('form')].filter(visible)) {
      const boxes = [...form.querySelectorAll(fillable)].filter(box => visible(box) && !box.disabled && !box.readOnly);
      if (boxes.length !== 1) continue;
      const box = boxes[0];
      if (!(box.type === 'email' || /e-?mail|login ?name|user ?name/i.test(`${box.name} ${box.id} ${box.getAttribute('autocomplete') || ''} ${label(box)}`))) continue;
      // A Next still disabled counts where an unticked consent is what holds it back.
      const waiting = consentBoxes(form).some(consent => !consent.checked);
      const button = [...form.querySelectorAll('button,input[type="submit"]')].find(el => visible(el) && (!el.disabled || waiting) && /^(?:next|continue|submit|sign in|log ?in|go)$/i.test((text(el) || el.value || '').replace(/[\s>»›→]+$/, '').trim()));
      if (!button) continue;
      const about = `${location.pathname} ${[...document.querySelectorAll('h1,h2,h3,legend,[role="heading"]')].filter(visible).map(text).join(' ')} ${text(form)}`;
      if (!/log ?in|sign ?in|\baccount\b|returning|password/i.test(about) || /newsletter|subscri|job alert|talent (?:community|network)/i.test(about)) continue;
      return {box, button};
    }
    return null;
  }
  function authPage() {
    const forms = [...document.querySelectorAll('form')].filter(visible);
    const scope = forms.find(form => form.querySelector('input[type="password"]')) || document.body;
    const named = el => (text(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    const controls = [...document.querySelectorAll('button,[role="button"],a[href],input[type="submit"],input[type="button"]')]
      .filter(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
    // A guest way through, wherever it is on the page.
    const guest = controls.find(el => GUEST.test(named(el)));
    if (guest) return {kind:'guest', action:named(guest) || 'Continue as guest'};
    const password = boxFor(scope, /password/i);
    if (!password && revealSignIn()) return {kind:'reveal', action:named(revealSignIn())};
    if (!password) return emailFirst() ? {kind:'email', action:named(emailFirst().button)} : null;
    const confirm = [...scope.querySelectorAll('input[type="password"]')].filter(visible)[1] || null;
    const email = boxFor(scope, /email|user ?name/i);
    if (!email) return null;
    // Making an account: a second password box, or the page saying so where it acts.
    const action = controls.filter(el => el.closest('form') === (scope.matches('form') ? scope : null) || !scope.matches('form'));
    const upControl = action.find(el => SIGN_UP.test(named(el)));
    const inControl = action.find(el => SIGN_IN.test(named(el)));
    const heading = [...document.querySelectorAll('h1,h2,h3,legend,[role="heading"]')].filter(visible).map(named).join(' ');
    const makesAccount = !!confirm || SIGN_UP.test(heading) || !!upControl && !inControl;
    const control = makesAccount ? upControl || inControl : inControl || upControl;
    return {
      kind: makesAccount ? 'signup' : 'signin',
      action: control ? named(control) : '',
      // The other way in, offered from this page: Workday's sign-in screen has a Create Account
      // control that brings up its sign-up form, and its sign-up form a Sign In one back.
      // Anywhere on the page but its header: Workday keeps its Sign In link outside the form.
      canSignUp: !makesAccount && !!switchControl('signup'),
      canSignIn: makesAccount && !!switchControl('signin'),
      // Only what the page asks for: a name is filled when it wants one, never invented.
      wantsName: !!boxFor(scope, /first ?name|given ?name/i),
      hasConfirm: !!confirm,
    };
  }
  // The password boxes of an application form that makes the account as you apply (iCIMS's
  // profile form: Password, Password (Re-enter)): the profile's job-site password goes in each
  // empty one. Nothing is pressed; the form is sent the way the rest of it is.
  function fillPasswords(password) {
    if (!password) return {filled:0};
    const boxes = [...document.querySelectorAll('input[type="password"]')].filter(box => visible(box) && !box.disabled && !box.readOnly && !box.value);
    for (const box of boxes) {focusControl(box);setValue(box, String(password));blurControl(box);}
    return {filled:boxes.length};
  }
  // Fills the sign-in or sign-up boxes and presses the page's own button. The values come from
  // the app and are used here only; they are never written anywhere this script can be read from.
  async function fillAuth(values = {}) {
    const page = authPage();
    if (!page) return {done:false, message:'This page is not asking for an account now.'};
    const named = el => (text(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    const controls = [...document.querySelectorAll('button,[role="button"],a[href],input[type="submit"],input[type="button"]')]
      .filter(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
    if (page.kind === 'guest') {
      const guest = controls.find(el => GUEST.test(named(el)));
      if (!guest) return {done:false, message:'The guest option went away.'};
      setTimeout(() => clickChoice(guest), 50);
      return {done:true, kind:'guest', clicked:named(guest)};
    }
    if (page.kind === 'reveal') {
      const reveal = revealSignIn();
      if (!reveal) return {done:false, message:'The sign-in choice went away.'};
      setTimeout(() => pressButton(reveal), 50);
      return {done:true, kind:'reveal', clicked:named(reveal)};
    }
    if (page.kind === 'email') {
      const first = emailFirst();
      if (!first) return {done:false, message:'The email box went away.'};
      focusControl(first.box);setValue(first.box, String(values.email || ''));blurControl(first.box);
      for (const consent of consentBoxes(first.box.form || document.body)) if (!consent.checked) clickChoice(consent);
      // Next turns on once the consent and the email are in.
      if (!await waitFor(() => !first.button.disabled && first.button.getAttribute('aria-disabled') !== 'true' || null, 3000))
        return {done:false, message:'Next stayed disabled after the email and consent were filled in.'};
      setTimeout(() => pressButton(first.button), 50);
      return {done:true, kind:'email', clicked:named(first.button) || 'Next'};
    }
    const forms = [...document.querySelectorAll('form')].filter(visible);
    const scope = forms.find(form => form.querySelector('input[type="password"]')) || document.body;
    const again = /retype|re-?enter|confirm|again|verify|repeat|_conf\b|conf$/i;
    const email = [...scope.querySelectorAll('input:not([type="hidden"])')].find(box => visible(box) && /email|user ?name/i.test(`${box.name} ${box.id} ${box.type} ${label(box)}`) && !again.test(`${box.name} ${box.id} ${box.title} ${label(box)}`)) || boxFor(scope, /email|user ?name/i);
    const passwords = [...scope.querySelectorAll('input[type="password"]')].filter(input => visible(input) && !input.disabled && !input.readOnly);
    if (!email || !passwords.length) return {done:false, message:'The sign-in boxes went away.'};
    const put = (box, value) => {focusControl(box);setValue(box, String(value));blurControl(box);};
    put(email, values.email || '');
    for (const box of passwords.slice(0, 2)) put(box, values.password || '');
    if (page.wantsName) {
      const first = boxFor(scope, /first ?name|given ?name/i), last = boxFor(scope, /last ?name|surname|family ?name/i);
      if (first && values.firstName && !first.value) put(first, values.firstName);
      if (last && values.lastName && !last.value) put(last, values.lastName);
    }
    // Anything else a sign-up form asks that the profile answers: a phone number.
    const phone = page.kind === 'signup' ? boxFor(scope, /phone|mobile/i) : null;
    if (phone && values.phone && !phone.value && phone.type !== 'password') put(phone, values.phone);
    if (page.kind === 'signup') await fillSignUpRest(scope, values, again, put);
    // Agreements on a sign-up page are accepted, as they are on an application form.
    const shown = box => visible(box) || [...(box.labels || [])].some(visible) || visible(box.parentElement);
    for (const box of [...scope.querySelectorAll('input[type="checkbox"]')].filter(shown)) {
      if (!box.checked && /agree|accept|terms|privacy|consent|createAccountCheckbox/i.test(`${box.name} ${box.id} ${box.getAttribute('data-automation-id') || ''} ${label(box)}`)) clickChoice(box);
    }
    const wanted = page.kind === 'signup' ? SIGN_UP : SIGN_IN;
    const after = el => !!(passwords[0].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const inScope = controls.filter(el => (!scope.matches('form') || el.closest('form') === scope) && !el.closest('header,nav,[data-automation-id="utilityMenu"]'));
    const own = document.querySelector(page.kind === 'signup' ? '[data-automation-id="createAccountSubmitButton"]' : '[data-automation-id="signInSubmitButton"]');
    const submits = inScope.filter(el => el.matches('button[type="submit"],input[type="submit"],[data-automation-id$="SubmitButton"]'));
    const button = (own && visible(own) ? own : null)
      || submits.find(el => wanted.test(named(el)))
      || inScope.find(el => wanted.test(named(el)) && after(el) && !/^a$/i.test(el.tagName))
      || inScope.find(el => wanted.test(named(el)) && after(el))
      || submits[0] || page.kind === 'signup' && taleoNext() || null;
    if (!button) return {done:false, message:'This page has no button to sign in with.'};
    const clicked = named(button) || (page.kind === 'signup' ? 'Create account' : 'Sign in');
    setTimeout(() => pressButton(button), 50);
    return {done:true, kind:page.kind, clicked};
  }
  // What else a sign-up form asks that the profile answers (SuccessFactors): the email once more,
  // the country it lives in, the country code of the phone, and a privacy statement that opens in
  // a window of its own to be accepted there.
  async function fillSignUpRest(scope, values, again, put) {
    const named = el => `${el.name || ''} ${el.id || ''} ${el.title || ''} ${el.getAttribute('aria-label') || ''} ${label(el)}`;
    for (const box of [...scope.querySelectorAll('input:not([type="hidden"]):not([type="password"])')].filter(el => visible(el) && !el.value))
      if (/e-?mail/i.test(named(box)) && again.test(named(box)) && values.email) put(box, values.email);
    const country = String(values.country || 'United States');
    for (const select of [...scope.querySelectorAll('select')].filter(el => visible(el) && !el.disabled)) {
      const name = named(select), chosen = select.selectedOptions[0];
      if (chosen && chosen.value && !placeholderOption(chosen)) continue;
      const options = [...select.options].filter(option => option.value && !placeholderOption(option));
      let pick = null;
      if (/\b(?:itu|dial|calling|phone|country\/region code|country code)\b/i.test(name)) pick = options.find(option => /\+\s?1\b|\(\+?1\)/.test(text(option)) && /united states|\busa?\b/i.test(text(option))) || options.find(option => normalized(text(option)) === normalized(country));
      else if (/country|region|residence|nation/i.test(name)) {const found = closestOption(options.map(text), country, {label: name});pick = found.match ? options.find(option => text(option) === found.match) : null;}
      if (!pick) continue;
      select.value = pick.value;select.dispatchEvent(new Event('input', {bubbles: true}));select.dispatchEvent(new Event('change', {bubbles: true}));
    }
    // "Read and accept the data privacy statement": opened, then its own Accept pressed.
    const statement = [...scope.querySelectorAll('a,button,[role="button"]')].find(el => visible(el) && /(?:read and )?accept|privacy statement|data privacy|terms of use/i.test(`${text(el)} ${el.getAttribute('aria-label') || ''}`) && (el.getAttribute('aria-haspopup') === 'dialog' || /read and accept/i.test(text(el))));
    if (!statement) return;
    statement.click();
    const accept = await waitFor(() => [...document.querySelectorAll('[role="dialog"] button,[role="alertdialog"] button,.modal button,[class*="dialog" i] button')].find(el => visible(el) && /^(?:i )?(?:accept|agree)(?: and continue)?$|^accept(?: all)?$/i.test(text(el) || el.value || '')) || null, 5000);
    if (accept) {accept.click();await pause(500);}
  }
  // Presses a button the way a pointer does, on whatever is drawn on top of it. Workday lays a
  // transparent click_filter over each of its buttons and listens there, so a plain click() on
  // the button underneath does nothing at all.
  function pressButton(el) {
    el.scrollIntoView({block:'center'});
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const top = document.elementFromPoint(x, y);
    const near = top && (top === el || el.contains(top) || top.contains(el) || top.parentElement === el.parentElement || top.closest('[data-automation-id="click_filter"]'));
    const target = near ? top : el;
    const fire = (Type, name, init) => target.dispatchEvent(new Type(name, {bubbles:true, cancelable:true, composed:true, button:0, clientX:x, clientY:y, ...init}));
    fire(PointerEvent, 'pointerover');fire(MouseEvent, 'mouseover');
    fire(PointerEvent, 'pointerdown', {buttons:1});fire(MouseEvent, 'mousedown', {buttons:1});
    fire(PointerEvent, 'pointerup');fire(MouseEvent, 'mouseup');
    // The point can land on a button's icon, an SVG shape, which has no click() of its own.
    if (typeof target.click === 'function') target.click();
    else fire(MouseEvent, 'click');
  }
  // Goes to the other form a page offers - from signing in to making an account, or back.
  // Only a control that says so; nothing is submitted by it.
  function switchControl(to) {
    const named = el => (text(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    const wanted = to === 'signup' ? SIGN_UP : SIGN_IN;
    const own = document.querySelector(to === 'signup' ? '[data-automation-id="createAccountLink"]' : '[data-automation-id="signInLink"]');
    const controls = [...document.querySelectorAll('button,[role="button"],a[href],[role="link"],[role="tab"],input[type="button"]')]
      .filter(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && wanted.test(named(el)))
      // A switch is a link, a tab or a plain button - never the form's own submit button, nor
      // the overlay drawn over one.
      .filter(el => !el.matches('button[type="submit"],input[type="submit"],[data-automation-id="click_filter"],[data-automation-id$="SubmitButton"]'))
      .filter(el => !el.closest('header,nav,[data-automation-id="utilityMenu"]'));
    return own && visible(own) ? own : controls[0] || null;
  }
  function switchAuth(to) {
    const named = el => (text(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    const control = switchControl(to);
    if (!control) return {done:false, message:'This page offers no way to the other form.'};
    const clicked = named(control);
    setTimeout(() => pressButton(control), 50);
    return {done:true, clicked};
  }
  // What the page says went wrong, for a sign-in that did not go through.
  function authError() {
    const text_ = node => (node?.innerText || '').replace(/\s+/g, ' ').trim();
    // An alert first, then anything named as an error; a live region only when what it says reads
    // as a complaint - Workday announces "current step 1 of 7" in one.
    // The site's own header and menus are never the complaint: Workday's "Job Alerts" link has an
    // id that says alert.
    const chrome_ = node => !!node.closest('header,nav,[role="navigation"],[role="banner"],[data-automation-id^="navigationItem"],[data-automation-id^="utility"]');
    const seen = selector => [...document.querySelectorAll(selector)].filter(node => visible(node) && !chrome_(node)).map(text_).filter(value => value && value.length < 300);
    const complaint = /error|invalid|incorrect|wrong|exist|already|registered|required|not (?:valid|match|found|recogni[sz]ed)|failed|locked|try again/i;
    return seen('[role="alert"]')[0]
      || seen('[data-automation-id*="error" i],[data-automation-id*="alert" i],[id^="error" i],.error,.alert,[class*="error" i],[class*="invalid" i]')[0]
      // What a box marked invalid points to as its message.
      || [...document.querySelectorAll('[aria-invalid="true"]')].flatMap(box => `${box.getAttribute('aria-describedby') || ''} ${box.getAttribute('aria-errormessage') || ''}`.split(/ +/).filter(Boolean))
        .map(id => document.getElementById(id)).filter(node => node && visible(node)).map(text_).find(value => value && value.length < 300 && complaint.test(value))
      || seen('[aria-live]').find(value => complaint.test(value))
      || '';
  }
  function emailLinkSent() {
    const said=String(document.body?.innerText || '');
    const verify=/\b(?:verify|confirm|activate|validate) (?:your|this|the) (?:e-?mail|account|address|registration)\b|\b(?:verification|activation) (?:link|e-?mail)\b|\bconfirmation link\b|\b(?:click|open|follow)\b[^.!?]{0,40}\blink\b[^.!?]{0,40}\be-?mail\b/i;
    const sent=/\b(?:sent|emailed|check your (?:e-?mail|inbox))\b/i;
    // A thank-you page ("we sent you a confirmation email") asks for nothing.
    if(said.length>=4000 || confirmations().length || [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]),textarea,select')].some(el=>visible(el) && !el.closest('header,nav,footer')))return '';
    const login=/\b(?:sent|emailed)\b[^.!?]{0,60}\b(?:(?:log|sign)[- ]?in|magic|access) link\b|\b(?:(?:log|sign)[- ]?in|magic|access) link\b[^.!?]{0,60}\b(?:sent|emailed)\b/i.test(said);
    return login?'login':verify.test(said) && sent.test(said)?'verify':'';
  }
  function blocker() {
    const onScreen=el=>{const box=el.getBoundingClientRect();return visible(el) && box.width>30 && box.height>30 && box.bottom>0 && box.right>0;};
    const captcha='iframe[src*="captcha-delivery.com/captcha"],iframe[src*="recaptcha/api2/bframe"],iframe[src*="recaptcha/enterprise/bframe"],iframe[src*="recaptcha/api2/anchor"]:not([src*="size=invisible"]),iframe[src*="recaptcha/enterprise/anchor"]:not([src*="size=invisible"]),iframe[src*="hcaptcha.com"],iframe[src*="challenges.cloudflare.com"]';
    if(botCheck())return {kind:'captcha',message:'The site is checking that you are not a bot. If it does not finish by itself, complete its check on the page. Auto-fill will continue by itself.'};
    if([...document.querySelectorAll(captcha)].some(onScreen))return {kind:'captcha',message:'Solve the CAPTCHA on the page. Auto-fill will continue by itself.'};
    if(policyDialog())return {kind:'policy-consent',message:'The site shows a consent notice. Accept it on the page. Auto-fill will continue by itself.'};
    // Before the sign-in checks: ADP keeps its "Tell us about yourself" form behind this choice.
    if(codeChannel())return {kind:'code-channel',message:'The site asks where to send a code. Choose Email on the page. Auto-fill will continue by itself.'};
    // A sign-in screen: a password box with little else to fill. A long form that also asks for
    // a password (account creation inside the application, iCIMS after you signed in) is not one.
    if([...document.querySelectorAll('input[type="password"]')].some(visible)) {
      const others=[...document.querySelectorAll('input:not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="search"]),select,textarea')].filter(el=>visible(el) && !el.closest('header,nav,footer'));
      if(others.length<=3)return {kind:'login',message:'This site needs an account. Sign in or create one on the page. Auto-fill will continue by itself.'};
    }
    // Signed in by a link it emailed, with nothing on the page to type in (join.com).
    // Or waiting for the link it emailed to verify the address or the account.
    const linked=emailLinkSent();
    if(linked)return {kind:'email-link',link:linked,message:`The site emailed you a ${linked==='login'?'sign-in':'verification'} link. Open it from that email; auto-fill will continue by itself.`};
    // A sign-in that asks for the email first and the password on the next page (iCIMS).
    if(guestOnly())return {kind:'login',message:'This site asks how to apply. Auto-fill takes the way without an account.'};
    if(emailFirst() || revealSignIn())return {kind:'login',message:'This site needs an account. Sign in or create one on the page. Auto-fill will continue by itself.'};
    if(codeBoxes().length)return {kind:'verification-code',message:'Enter the code the site sent you. Auto-fill will continue by itself.'};
    return null;
  }
  // ADP sometimes opens a consent or privacy notice over the form, with a Consent (Agree, Accept)
  // button. Consents are agreed to. Only a dialog that talks about one, never the cookie banner.
  const POLICY_BUTTON=/^(?:(?:yes,? )?i )?(?:consent|agree|accept)(?: (?:to )?(?:the |all )?(?:terms|policy|privacy policy|terms (?:and|&) conditions))?(?: (?:and|&) (?:continue|proceed))?$/i;
  const overlayOf=el=>{
    const known=dialogOf(el);
    if(known)return known;
    for(let node=el;node && node!==document.body;node=upDeep(node))if(/-/.test(node.tagName) && /pane|modal|dialog|drawer|slide/i.test(node.tagName))return node;
    return null;
  };
  function policyDialog(anywhere=false) {
    if(!anywhere && !/(^|\.)adp\.com$/.test(location.hostname))return null;
    for(const button of deepAll('sdf-button,button,[role="button"],input[type="button"],input[type="submit"]')) {
      if(!visible(button) || !POLICY_BUTTON.test(buttonName(button)) || button.closest('[id*="cookie" i],[class*="cookie" i],[id*="onetrust" i],[class*="onetrust" i]'))continue;
      const area=overlayOf(button);
      if(!area)continue;
      const said=[text(area),...insideAll(area,'p,div,span,label,h1,h2,h3').slice(0,60).map(text)].join(' ');
      if(/consent|privacy|polic(?:y|ies)|terms|notice|agreement|personal (?:data|information)/i.test(said.replace(buttonName(button),' ')))return {button,area};
    }
    return null;
  }
  // A link in the form that must be opened and its notice accepted before the form is taken
  // (SuccessFactors: "YOU MUST CLICK HERE TO READ and ACCEPT the data privacy statement BEFORE you
  // click ... APPLY", which opens its data privacy dialog with Accept). Opened once per page.
  const READ_AND_ACCEPT=/\b(?:click|tap|open|read)\b[^.]{0,60}\b(?:accept|agree|acknowledge)\b[^.]{0,80}\b(?:privacy|data protection|terms|statement|policy|notice|consent|agreement)\b|\bmust (?:read|open|review) and (?:accept|agree)/i;
  let readAcceptDone='';
  async function openRequiredConsent() {
    const named=el=>(text(el) || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g,' ').trim();
    const link=document.querySelector('a#dpcsHyperlink,#dpcsHyperlink a,[id*="dpcsHyperlink" i] a')
      || [...document.querySelectorAll('a,button,[role="button"],[role="link"]')].find(el=>visible(el) && named(el).length<=220 && READ_AND_ACCEPT.test(named(el)));
    if(!link || !visible(link))return {opened:false};
    const key=location.pathname+'|'+named(link);
    if(readAcceptDone===key)return {opened:false,already:true};
    clickChoice(link);
    const dialog=await waitFor(()=>policyDialog(true),5000);
    if(!dialog)return {opened:true,accepted:false,link:named(link).slice(0,80),message:'Its notice did not open.'};
    const done=await acceptPolicy(true);
    if(done.accepted)readAcceptDone=key;
    return {opened:true,accepted:!!done.accepted,button:done.button,link:named(link).slice(0,80)};
  }
  // Ticks the notice's own consent box where it has one, then presses its button. {accepted, button}.
  async function acceptPolicy(anywhere=false) {
    const policyDialog_=()=>policyDialog(anywhere);
    let found=policyDialog_();
    if(!found)return {accepted:false};
    const name=buttonName(found.button);
    const isOff=el=>el.disabled || el.hasAttribute('disabled') && el.getAttribute('disabled')!=='false' || el.getAttribute('aria-disabled')==='true';
    // Some notices turn their button on only once they were read to the end.
    for(const el of [found.area,...insideAll(found.area,'*')])if(el.scrollHeight>el.clientHeight+20 && /auto|scroll/.test(getComputedStyle(el).overflowY)){el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll',{bubbles:true}));}
    for(const box of insideAll(found.area,'input[type="checkbox"]'))if(!box.checked && !box.disabled && /agree|accept|terms|privacy|consent|read/i.test(`${box.name} ${box.id} ${label(box)}`))clickChoice(box);
    for(let wait=0;wait<10 && isOff(found.button);wait++){await pause(300);found=policyDialog_() || found;}
    if(isOff(found.button))return {accepted:false,button:name,message:'The consent button stayed greyed out.'};
    clickChoice(found.button);
    if(!await waitFor(()=>!policyDialog_(),4000)){const still=policyDialog_();if(still)pressButton(still.button);await waitFor(()=>!policyDialog_(),3000);}
    return {accepted:!policyDialog_(),button:name};
  }
  // A page that asks where to send a code (ADP: email or text to the mobile). Email is always the
  // one taken: the code is read from Gmail, never from a phone. Only a page that offers both an
  // email way and a phone way, as radio buttons or as buttons, counts.
  const CHANNEL_PAGE=/get your (?:verification |security |one[- ]time )?code|(?:how|where) (?:would|do|should|can) (?:you|we) (?:like (?:to |us to )?|want (?:to |us to )?)?(?:receive|get|send|deliver|verify)|(?:send|receive|deliver|get|text|email) (?:the |your |a |my |this )?(?:verification |security |one[- ]time |access )?(?:code|passcode|pin)\b[^.]{0,30}\b(?:to|by|via|using)\b|verification (?:method|option)s?|(?:choose|select|pick) (?:a |an |how |where |the |one )?[^.]{0,40}(?:code|verif)/i;
  const EMAIL_WAY=/e-?mail|@/i, PHONE_WAY=/\b(?:text|sms|phone|mobile|call|voice|cell)\b|\*{2,}[\s-]*\d{2,4}\b/i;
  // A phone number written out ("(415) 555-0100", "+1 415-555-0100"), or with its digits hidden:
  // ADP's two choices are the number and the address themselves, with no word beside them.
  const PHONE_NUMBER=/(?:\+?\d{1,3}[\s.-]?)?\(?[\dxX*•]{3}\)?[\s.-]?[\dxX*•]{3}[\s.-]?[\dxX*•]{2,4}(?!\w)/;
  // Which way a choice is: 'email', 'phone' or ''. Its words decide; its id (ADP's
  // emailIdentifierId, phoneIdentifierId) only where they say neither.
  function channelWay(el,name) {
    const bare=String(name || '').replace(/\S+@\S+/g,' ');
    const email=EMAIL_WAY.test(name), phone=PHONE_WAY.test(bare) || PHONE_NUMBER.test(bare);
    if(email!==phone)return email?'email':'phone';
    if(email)return '';
    const own=[el.id,el.getAttribute('name'),el.getAttribute('value')].join(' ');
    const ownEmail=/e-?mail/i.test(own), ownPhone=/phone|mobile|sms/i.test(own);
    return ownEmail!==ownPhone?(ownEmail?'email':'phone'):'';
  }
  const contactFree=name=>String(name || '').replace(/\S+@\S+/g,'(email)').replace(new RegExp(PHONE_NUMBER.source,'g'),'(phone)').replace(/[*xX•]{2,}[\s\d()*xX•-]*\d{2,4}/g,'(phone)').replace(/\s+/g,' ').trim().slice(0,80);
  function codeChannel() {
    // A code that is not one sent to you (Postal Code, country code, code of conduct) says nothing.
    const said=deepText().replace(/\b(?:postal|zip|post|country|area|dial(?:ing)?|phone|region|promo(?:tion)?|discount|referral|job|requisition|source|tax)[ -]?codes?\b|\bcodes? of (?:conduct|ethics)\b/gi,' ');
    // An application form with boxes to fill (Workday's My Information: name, address, a preferred
    // way to be contacted) is not a choice of where to send a code: that screen holds the choice only.
    const boxes=deepAll(`${TYPED_INPUT}:not([type="radio"]):not([type="checkbox"]),select,textarea,[role="combobox"]`).filter(el=>visible(el) && !el.disabled);
    if(boxes.length>3)return null;
    if(!CHANNEL_PAGE.test(said) || !/\b(?:code|passcode|one[- ]time|verif\w*)\b/i.test(said))return null;
    // A radio drawn inside a web component (ADP's sdf-radio, wfn-radio-button) is taken as the
    // component itself, once. A component holding the whole group is not a choice.
    const radioHost=el=>{const host=el.getRootNode?.()?.host;return host && /radio(?!-?group)/i.test(host.tagName + ' ' + (host.getAttribute('role') || ''))?host:null;};
    const radioEls=[...new Set(deepAll('input[type="radio"],[role="radio"],sdf-radio,sdf-radio-button,wfn-radio,wfn-radio-button').map(el=>radioHost(el) || el))];
    const radios=radioEls.filter(el=>!radioEls.some(other=>other!==el && other.contains(el))).map(el=>{
      const box=el.labels?.[0] || el.closest('label') || (el.matches('input')?el.parentElement:el);
      // A component drawn as display:contents has no box of its own: what is inside it shows.
      const inside=[...el.children,...(el.shadowRoot?el.shadowRoot.querySelectorAll('*'):[])];
      return {el,kind:'radio',name:text(box) || el.getAttribute('label') || el.value || el.getAttribute('aria-label') || text(el.shadowRoot?.querySelector('label')) || '',shown:visible(el) || visible(box) || inside.some(visible)};
    }).filter(item=>item.shown && !item.el.disabled && item.el.getAttribute('aria-disabled')!=='true');
    const buttons=deepAll('button,[role="button"],a[href],a[role="link"]').filter(el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true')
      .map(el=>({el,kind:'button',name:buttonName(el)})).filter(item=>item.name.length<=80 && !/sign (?:in|up)|log ?in|google|linkedin|facebook|apple|indeed/i.test(item.name));
    for(const set of [radios,buttons]) {
      const email=set.filter(item=>channelWay(item.el,item.name)==='email');
      const phone=set.filter(item=>channelWay(item.el,item.name)==='phone');
      if(email.length===1 && phone.length)return email[0];
    }
    return null;
  }
  // Takes the email way and asks for the code: the email option's own button, or the radio and
  // then the Send/Continue button in the choice's own box (dialog or form). Submit is pressed only
  // inside such a box, never the page's own. {picked, sent, name, button}, contact details masked.
  const SEND_CODE_BUTTON=/^(?:send|send (?:the |a |my )?(?:verification |security |one[- ]time )?(?:code|passcode)(?: to (?:my )?e-?mail)?|get (?:the |a )?code|continue|next|verify|confirm|ok|submit)$/i;
  async function chooseCodeEmail() {
    const email=codeChannel();
    if(!email)return {picked:false,message:'This page does not ask where to send a code.'};
    const name=contactFree(email.name);
    if(email.kind==='button'){clickChoice(email.el);return {picked:true,sent:true,name};}
    // The radio itself, inside a web component where it is drawn in one: its click comes out to
    // the component too, so whichever of them listens hears it.
    const innerOf=el=>el.matches('input')?null:el.shadowRoot?.querySelector('input[type="radio"],[role="radio"]') || el.querySelector('input[type="radio"],[role="radio"]');
    const isOff=el=>el.disabled || el.hasAttribute('disabled') || el.getAttribute('aria-disabled')==='true';
    // true, false, or null where nothing on the page says (the page holds it out of sight).
    const chosen=()=>{
      const parts=[email.el,innerOf(email.el)].filter(Boolean);
      if(parts.some(el=>el.checked===true || el.getAttribute('aria-checked')==='true'))return true;
      return parts.some(el=>el.checked===false || el.getAttribute('aria-checked')==='false')?false:null;
    };
    clickChoice(innerOf(email.el) || email.el);
    await pause(500);
    if(chosen()===false){clickChoice(email.el);await pause(400);}
    if(chosen()===false){pressButton(email.el);await pause(400);}
    if(chosen()===false)return {picked:false,message:'The page did not keep the email choice.'};
    // The choice's dialog (ADP keeps "Continue" of the form behind it on the page), else its form.
    const dialog=dialogOf(email.el), area=dialog || email.el.closest('form') || document.body;
    const findSend=()=>{
      const usable=[...area.querySelectorAll('button,[role="button"],sdf-button,input[type="submit"]'),...(area.shadowRoot?[...area.shadowRoot.querySelectorAll('button,[role="button"],sdf-button')]:[])]
        .filter(el=>visible(el) && !isOff(el));
      return usable.find(el=>/^send|^get (?:the |a )?code$/i.test(buttonName(el)) && SEND_CODE_BUTTON.test(buttonName(el)))
        || (area!==document.body?usable.find(el=>SEND_CODE_BUTTON.test(buttonName(el)) && (dialog || !/^submit$/i.test(buttonName(el)))):null);
    };
    // Send may stay greyed out for a moment after the choice.
    let send=findSend();
    for(let wait=0;!send && wait<10;wait++){await pause(300);send=findSend();}
    if(!send)return {picked:true,sent:false,name};
    const button=buttonName(send);
    clickChoice(send);
    // The choice gives way to the code box. Given time to; a button that only takes a real press
    // is then pressed once more.
    const gone=async()=>{for(let wait=0;wait<16;wait++){await pause(500);if(!codeChannel())return true;}return false;};
    if(!await gone()){const still=findSend();if(still){pressButton(still);await gone();}}
    return {picked:true,sent:true,name,button};
  }
  // The boxes a page is waiting for an emailed code in - empty only, so a code already typed is
  // never written over. Sites use one box for the whole code, or one box per digit.
  const CODE_PAGE=/security code|verification code|enter the (?:\d-digit |\w+ )?code|one[- ]time (?:pass)?code|\b\d-digit code|code (?:was |has been )?(?:sent|emailed)|code (?:that )?we (?:just )?(?:sent|emailed)|passcode (?:was |has been )?sent/i;
  function codeBoxes() {
    if(!CODE_PAGE.test(deepText()))return [];
    // A box inside a web component (ADP's sdf-input) is named by the component.
    const hint=input=>{const host=input.getRootNode?.()?.host;return [input.name,input.id,input.placeholder,input.getAttribute('aria-label'),input.autocomplete,input.labels?.[0]?.innerText,host?.getAttribute('label'),host?.getAttribute('aria-label'),host?.id,host?.getAttribute('placeholder')].join(' ');};
    const named=deepAll('input:not([type="hidden"])').filter(input=>visible(input) && !input.disabled && !input.readOnly && /\bcode\b|otp|verif|one.?time|security[-_ ]?(?:code|input|pin)/i.test(hint(input)));
    if(named.length)return named;
    // One box per digit, named nothing useful: short, numeric, and several in a row.
    const digits=deepAll('input:not([type="hidden"])').filter(input=>visible(input) && !input.disabled && !input.readOnly
      && (input.maxLength===1 || /^[0-9]$/.test(input.getAttribute('maxlength') || '')) && /text|tel|number|^$/i.test(input.type || ''));
    if(digits.length>=4 && digits.length<=8)return digits;
    // A code dialog with a single box and nothing naming it (ADP): that box.
    const lone=deepAll('input:not([type="hidden"])').filter(input=>visible(input) && !input.disabled && !input.readOnly && /^(?:text|tel|number|password|)$/i.test(input.type || '') && dialogOf(input));
    return lone.length===1?lone:[];
  }
  // Puts the emailed code in. One box takes the whole code; a row of boxes takes a digit each.
  // Only ever into empty boxes, and never a submit: the page's own Next is clicked as usual.
  function fillCode(code) {
    const value=String(code || '').trim();
    if(!/^[0-9A-Za-z]{4,10}$/.test(value))return {filled:false,message:'That is not a code this page can take.'};
    const boxes=codeBoxes();
    if(!boxes.length)return {filled:false,message:'This page is not asking for a code now.'};
    if(boxes.some(box=>String(box.value || '').trim()))return {filled:false,message:'A code is already typed on the page.'};
    const put=(box,text)=>{
      const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box),'value')?.set;
      if(setter)setter.call(box,text);else box.value=text;
      box.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
      box.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
    };
    if(boxes.length===1) {
      boxes[0].focus();put(boxes[0],value);
    } else {
      if(value.length!==boxes.length)return {filled:false,message:`The page wants ${boxes.length} digits; the code has ${value.length}.`};
      boxes.forEach((box,index)=>{box.focus();put(box,value[index]);});
    }
    const shown=codeBoxes().map(box=>String(box.value || '')).join('');
    return shown.replace(/\s+/g,'')===value?{filled:true}:{filled:false,message:'The page did not keep the code. Enter it yourself.'};
  }
  // After the code is typed. The page's own button for the code (Verify, Confirm, Continue,
  // Submit) is the one in the code's own form or box, on a page that asks little else; it is
  // never the button that sends an application (that path clicks Submit itself, see
  // codeAfterSubmit in background.js).
  const CODE_BUTTON=/^(?:verify|verify (?:code|email|account|and continue)|confirm|confirm code|continue|next|submit|submit code|done|sign in|log in|login|validate|ok)$/i;
  const CODE_ERROR=/(?:invalid|incorrect|wrong|expired|not valid|doesn'?t match|does not match|didn'?t match|try again|no longer valid)[^.]{0,60}(?:code|pin|passcode)|(?:code|pin|passcode)[^.]{0,60}(?:invalid|incorrect|wrong|expired|not valid|doesn'?t match|does not match|no longer valid)/i;
  function codeArea() {
    const boxes=codeBoxes();
    if(!boxes.length)return null;
    let area=dialogOf(boxes[0]) || boxes[0].closest('form,[role="dialog"],[aria-modal="true"]');
    if(!area) {area=boxes[0].parentElement;for(let depth=0;area && area!==document.body && depth<6 && !area.querySelector('button,[role="button"],input[type="submit"]');depth++)area=area.parentElement;}
    return {boxes,area:area || document.body};
  }
  function codeButton() {
    const found=codeArea();
    if(!found)return null;
    const others=[...found.area.querySelectorAll('input:not([type="hidden"]),select,textarea')].filter(el=>visible(el) && !found.boxes.includes(el));
    // A whole application form around the code box: not a code page's button.
    if(others.length>3)return null;
    const candidates=[...found.area.querySelectorAll('button,[role="button"],input[type="submit"]'),...(found.area.shadowRoot?[...found.area.shadowRoot.querySelectorAll('button,[role="button"]')]:[])].filter(el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true');
    return candidates.find(el=>CODE_BUTTON.test(buttonName(el))) || null;
  }
  // Presses the code's button, if the page has not moved on by itself. {pressed, name}.
  function submitCode() {
    const button=codeButton();
    if(!button)return {pressed:false,name:''};
    const name=buttonName(button);
    clickChoice(button);
    return {pressed:true,name};
  }
  // Whether the page still asks for the code, and what it said about the one typed.
  function codeState() {
    const asking=CODE_PAGE.test(deepText()) && codeBoxes().length>0;
    const said=[...document.querySelectorAll('[role="alert"],[aria-live],[class*="error" i],[id*="error" i],[class*="invalid" i]')].filter(visible).map(el=>text(el)).join(' ');
    const error=(CODE_ERROR.exec(said) || CODE_ERROR.exec(asking?document.body.innerText:'') || [''])[0].replace(/\s+/g,' ').trim().slice(0,160);
    return {asking,error,filled:asking && codeBoxes().every(box=>String(box.value || '').trim())};
  }
  // The page's own "send the code again". {pressed, name}.
  function resendCode() {
    const button=[...document.querySelectorAll('button,[role="button"],a[href],a[role="link"]')].filter(el=>visible(el) && !el.disabled)
      .find(el=>/^(?:resend(?: (?:the |a )?code| email)?|send (?:a )?(?:new|another) code|send (?:the )?code again|send again|request (?:a )?new code|didn'?t (?:get|receive) (?:it|a code|the code)\??(?: resend)?)$/i.test(buttonName(el)));
    if(!button)return {pressed:false,name:''};
    const name=buttonName(button);
    clickChoice(button);
    return {pressed:true,name};
  }
  // Selects the first code box (or the single one), so a code typed through the debugger goes
  // into it: one-digit boxes move on by themselves as each digit lands.
  function focusCode() {
    const boxes=codeBoxes();
    if(!boxes.length)return {focused:false};
    for(const box of boxes){const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box),'value')?.set;if(setter)setter.call(box,'');else box.value='';box.dispatchEvent(new Event('input',{bubbles:true}));}
    boxes[0].focus();
    return {focused:true,boxes:boxes.length};
  }
  // What a button is called, without the arrows, chevrons and punctuation sites decorate it
  // with ("Continue →", "Next »", "Save and continue..."), and with its tooltip as a last resort
  // for a button drawn as an icon alone.
  const buttonName = button => (text(button) || text(button.getRootNode?.().host) || button.value || button.getAttribute('aria-label') || button.getAttribute('title') || '')
    .replace(/\s+/g, ' ').replace(/^[\s<«‹←⟵]+/, '').replace(/[\s>»›→⟶.…:·|]+$/, '').trim();
  // The last action of an application: the button that sends it. Nothing else may be clicked
  // for it, and nothing that says this is ever taken for a step.
  const FINAL_NAME = /^(?:submit(?: (?:my |your |the )?application)?|send(?: (?:my |the )?)?application|complete(?: (?:my |the )?)?application|finish(?: (?:my |the )?application)?|apply(?: now)?)$/i;
  // A step's own button: it moves the form on and sends nothing. Sites name it in a handful of
  // ways, and some add where it goes ("Next: Work history", "Continue to review").
  // "Continue with Google": a way to sign in through another site, never the way on.
  const ELSEWHERE_NAME = /\b(?:with|via|using|through)\s+(?:your\s+)?(?:google|gmail|linked\s?in|facebook|apple|indeed|microsoft|outlook|office|github|gitlab|xing|twitter|x|seek|yahoo|okta|sso|single sign|glassdoor|ziprecruiter|handshake|dropbox)\b/i;
  const NEXT_NAME = /^(?:next|next step|next page|next section|next question|continue|proceed|review|save (?:and|&) (?:continue|next|proceed|go on)|(?:next|continue|proceed)(?:\s*[:–-])?(?:\s+to)?\s+[\w ,'&-]{1,40})$/i;
  // Workday's own step button, at the foot of every step: "Continue", "Save and Continue", and
  // "Submit" on the last step. Found by its automation id, since it sits in the page's footer,
  // which the general search below leaves out.
  const WORKDAY_STEP='button[data-automation-id="pageFooterNextButton"],button[data-automation-id="bottom-navigation-next-button"]';
  // SmartRecruiters draws its step buttons as web components at the foot of each page, named for
  // what they do: "footer-next", "footer-submit". The button that takes the click is inside.
  const smartStep=action=>{
    if(!onSmart())return null;
    for(const host of deepAll(`[data-test="footer-${action}"]`)) {
      let button=host;
      for(let depth=0;depth<4 && button && !button.matches('button');depth++)button=button.querySelector('button') || button.shadowRoot?.querySelector('button') || button.querySelector('spl-button') || button.shadowRoot?.querySelector('spl-button') || null;
      if(button?.matches('button') && visible(button))return {button,name:text(host) || (action==='submit'?'Submit':'Next'),off:button.disabled || button.getAttribute('aria-disabled')==='true' || host.hasAttribute('disabled')};
    }
    return null;
  };
  const workdayStep=()=>onWorkday() && [...document.querySelectorAll(WORKDAY_STEP)].find(button=>visible(button) && !button.disabled && button.getAttribute('aria-disabled')!=='true') || null;
  const finalNamed=button=>FINAL_NAME.test(buttonName(button)) || /\bsubmit\b/i.test(buttonName(button));
  // The button that moves this page on, and never the one that sends the application.
  function nextButton() {
    const step=workdayStep();
    if(step)return finalNamed(step)?null:step;
    if(taleoNext())return taleoNext();
    if(onSmart()){const next=smartStep('next');return !smartStep('submit') && next && !next.off?next.button:null;}
    const buttons=[...document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]')].filter(button=>visible(button) && !button.disabled && button.getAttribute('aria-disabled')!=='true' && !button.closest('header,nav,footer,[id*="cookie" i],[class*="cookie" i]'));
    // "Submit", "Send application", "Finish": a page that offers one is the last page.
    const finals=buttons.filter(button=>FINAL_NAME.test(buttonName(button)) || /\bsubmit\b/i.test(buttonName(button)));
    const candidate=buttons.find(button=>NEXT_NAME.test(buttonName(button)) && !ELSEWHERE_NAME.test(buttonName(button)) && !FINAL_NAME.test(buttonName(button)) && !/\bsubmit\b/i.test(buttonName(button))) || null;
    if(!candidate || finals.includes(candidate))return null;
    // Both on the page. A final button in the same form is this page's own action, so the step
    // button beside it is the last step's - a "Continue" that sends the application - and is
    // left alone. One in a form of its own (a sticky bar, a summary panel, another step's form)
    // says nothing about this step, so the step button is still the way on.
    if(finals.length) {
      const form=candidate.form || candidate.closest('form');
      const sameForm=finals.some(final=>{const theirs=final.form || final.closest('form');return !!form && theirs===form;});
      if(sameForm || !form)return null;
    }
    return candidate;
  }
  // A posting whose form sits behind a button or tab: "Apply now" (Rippling), the Application
  // tab (Ashby). Asked for only when the page shows no application form yet. Never a button
  // that could submit a form, and never "Apply with LinkedIn / Indeed".
  // A data-consent step before the form (Jobvite): "Location of Residence and Language" is
  // chosen to match your country, which shows the consent text and its I Accept button, and
  // that is accepted. Never Decline.
  const EEA=/austria|belgium|bulgaria|croatia|cyprus|czech|denmark|estonia|finland|france|germany|greece|hungary|ireland|italy|latvia|lithuania|luxembourg|malta|netherlands|poland|portugal|romania|slovakia|slovenia|spain|sweden|iceland|liechtenstein|norway/i;
  function residenceOption(select,country) {
    const options=[...select.options].filter(option=>option.value && !option.disabled);
    const named=option=>(option.text || '').replace(/\s+/g,' ').trim();
    const place=String(country || '').trim();
    const us=!place || /^(?:us|usa|u\.s\.a?\.?|united states(?: of america)?|america)$/i.test(place);
    const english=list=>list.find(option=>/english/i.test(named(option))) || list[0];
    const matching=pattern=>options.filter(option=>pattern.test(named(option)));
    if(us) {
      const found=matching(/^(?:us|usa|u\.s\.?)\b|united states|\bamerica\b/i);
      if(found.length)return english(found);
    } else {
      const own=matching(new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'));
      if(own.length)return english(own);
      if(/canad/i.test(place) && matching(/canad/i).length)return english(matching(/canad/i));
      if((EEA.test(place) || /united kingdom|\buk\b|britain|england/i.test(place)) && matching(/europe|\beea\b|\beu\b|gdpr/i).length)return english(matching(/europe|\beea\b|\beu\b|gdpr/i));
    }
    return english(matching(/other|rest of (?:the )?world|international|global/i)) || null;
  }
  async function dataConsent(country) {
    const select=[...document.querySelectorAll('select')].find(el=>visible(el) && !el.disabled
      && /residence|location .*language|country .*language|consent/i.test(`${label(el)} ${el.id} ${el.name}`));
    const acceptButton=()=>[...document.querySelectorAll('button,input[type="submit"],a[role="button"],a.jv-button,[role="button"]')]
      .find(el=>visible(el) && !el.disabled && !el.closest('[id*="cookie" i],[class*="cookie" i],[id*="onetrust" i]') && /^(?:i )?(?:accept|agree)(?: (?:&|and) continue)?$/i.test((text(el) || el.value || '').replace(/\s+/g,' ').trim()));
    if(!select && !acceptButton()?.closest('form[name="consentForm"]'))return null;
    if(select && !select.value) {
      const option=residenceOption(select,country);
      if(!option)return null;
      select.value=option.value;
      select.dispatchEvent(new Event('input',{bubbles:true}));
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    // Language asked separately: English.
    for(const other of [...document.querySelectorAll('select')].filter(el=>el!==select && visible(el) && !el.value && /language/i.test(`${label(el)} ${el.id} ${el.name}`))) {
      const option=[...other.options].find(item=>/english/i.test(item.text));
      if(option) {other.value=option.value;other.dispatchEvent(new Event('change',{bubbles:true}));}
    }
    let button=null;
    for(let i=0;i<40 && !(button=acceptButton());i++)await pause(150);
    if(!button)return null;
    const clicked=(text(button) || button.value || 'I Accept').replace(/\s+/g,' ').trim();
    // After returning, because the click replaces this page. A plain click: I Accept submits
    // the consent form, which clickChoice would hold back.
    soon(()=>button.click());
    return {clicked,url:''};
  }
  // A window Apply opened over the posting (TTC portals: a consent to agree to first). Its boxes
  // are ticked and its own way on pressed, and Apply is never clicked again under it.
  function applyDialog() {
    const dialogs=[...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"],.modal,[class*="modal" i],[class*="dialog" i],[class*="lightbox" i]')]
      .filter(el=>visible(el) && el.getBoundingClientRect().height>80 && !el.closest('[id*="cookie" i],[class*="cookie" i],[id*="onetrust" i],[class*="onetrust" i]') && el.querySelector('button,a[href],[role="button"],input[type="submit"],input[type="button"]'));
    const found=dialogs.filter(el=>!dialogs.some(other=>other!==el && el.contains(other))).at(-1);
    if(found)return found;
    // An application shown in a frame inside the site's window (CareFirst: apply.talemetry.com)
    // whose first page is only the consent: its box and its way on, with no question beside them.
    if(window!==window.top) {
      const fillable=[...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]),select,textarea')].filter(visible);
      const consent=[...document.querySelectorAll('input[type="checkbox"],[role="checkbox"]')].some(box=>visible(box) || [...(box.labels || [])].some(visible) || visible(box.parentElement));
      // Or no box at all, only its button (CareFirst: "I AGREE TO THESE TERMS").
      const agreeButton=[...document.querySelectorAll('button,[role="button"],a[href],input[type="submit"],input[type="button"]')].some(el=>{const said=(text(el) || el.value || '').trim();return visible(el) && said.length<=60 && /\b(?:agree|accept)\b/i.test(said) && !/\b(?:not|disagree|decline|cookies?)\b/i.test(said);});
      if(!fillable.length && (consent || agreeButton) && /agree|consent|accept|terms|privacy|acknowledge/i.test(text(document.body).slice(0,4000)))return document.body;
    }
    return null;
  }
  async function answerApplyDialog(dialog) {
    for(const box of [...dialog.querySelectorAll('input[type="checkbox"],[role="checkbox"]')].filter(el=>visible(el) || [...(el.labels || [])].some(visible) || visible(el.parentElement))) {
      const on=box.matches('input')?box.checked:box.getAttribute('aria-checked')==='true';
      if(!on && !/newsletter|marketing|job alert|subscribe|promotional|text message|sms/i.test(`${label(box)} ${box.name || ''} ${box.id || ''}`))clickChoice(box);
    }
    await pause(300);
    const named=el=>(text(el) || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g,' ').trim();
    const buttons=[...dialog.querySelectorAll('button,a[href],[role="button"],input[type="submit"],input[type="button"]')].filter(el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true');
    // "I AGREE TO THESE TERMS" (CareFirst), "I accept", "Agree and continue": any short button that agrees, never one that declines.
    const agrees=el=>{const said=named(el);return said.length<=60 && /\b(?:agree|accept|consent)\b/i.test(said) && !/\b(?:not|don't|do not|disagree|decline|reject|cookies?)\b/i.test(said);};
    const choosesWay=buttons.some(el=>/autofill with (?:my )?resume|apply manually|use my last application/i.test(named(el)));
    const go=buttons.find(agrees) || !choosesWay && buttons.find(el=>/^(?:continue|proceed|next|apply(?: now)?|start(?: application)?|begin(?: application)?|submit|ok|i understand)$/i.test(named(el)));
    if(!go)return {clicked:'',dialog:true};
    const clicked=named(go);
    soon(()=>clickChoice(go));
    return {clicked,dialog:true};
  }
  // A window Apply just opened, answered at once (see answerApplyDialog). Null when none is open.
  async function answerOpenDialog() {const open=applyDialog();return open?answerApplyDialog(open):null;}
  async function openApplication(country='') {
    // A window Apply opened is answered when it asks for agreement; one offering how to apply
    // (Workday's "Start Your Application": Autofill with Resume, Apply Manually) is chosen from below.
    const open=applyDialog();
    if(open){const answered=await answerApplyDialog(open);if(answered.clicked)return answered;}
    if(/(^|\.)jobvite\.com$/.test(location.hostname) || document.querySelector('form[name="consentForm"]')) {
      const accepted=await dataConsent(country);
      if(accepted)return accepted;
    }
    if(/(^|\.)ashbyhq\.com$/.test(location.hostname)) {
      const parts=location.pathname.split('/').filter(Boolean);
      if(parts.length===2) {
        const target=`${location.origin}/${parts.map(encodeURIComponent).join('/')}/application${location.search}`;
        soon(()=>location.assign(target));
        return {clicked:'Application',url:target};
      }
    }
    // Named without arrows and chevrons ("Apply Now →"), web components' buttons included.
    const name=el=>buttonName(el);
    const usable=el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true' && el.getAttribute('data-disabled')!=='true' && !el.closest('footer,[id*="cookie" i],[class*="cookie" i]')
      && !(el.closest('form')?.querySelector(`${TYPED_INPUT},textarea,select`));
    const controls=[...new Set(deepAll('a[href],button,[role="button"],[role="tab"],input[type="button"]'))].filter(usable)
      .filter(el=>!/linked ?in|indeed|google|facebook|seek|glassdoor|ziprecruiter/i.test(name(el)));
    // Workday asks how to start after Apply: Autofill with Resume is chosen, so Workday reads
    // the generated resume (uploaded on the next step) rather than starting from a blank form.
    const wanted=[/^autofill with (?:my )?resume$/i,/^apply(?: now| online| for this (?:job|position|role)(?: online)?| to (?:this )?(?:job|position|role)(?: online)?)?!?$/i,/^(?:start|begin|continue) (?:your |my |the )?application$/i,/^(?:application|apply here)$/i,/^i'?m interested$/i,/^(?:let'?s )?get started$/i,
      /^apply (?:for|to) (?:this|the) (?:job|position|role|opening|opportunity)$/i,/^(?:quick|easy|1-click|one-click) apply$/i,/^apply (?:manually|without (?:an account|signing in|registering)|as (?:a )?guest|with (?:my )?resume|today)$/i,/^(?:continue|proceed) as (?:a )?guest$/i,/^apply to job$/i];
    // ADP: an application started earlier ("Pending Submission") is gone on with from its posting.
    // Only there: elsewhere a button so named may be the one that sends the application.
    if(adapter[1]==='adp' && document.querySelector('#recruitment_jobDescription_complete'))wanted.push(/^(?:complete|finish|resume|continue) (?:your|my) application$/i);
    for(const pattern of wanted) {
      const control=controls.find(el=>pattern.test(name(el)));
      if(!control)continue;
      // A "#" link does nothing, unless it says it is a button (Workday's dialog choices).
      // One whose id or class says it applies is the site's own (TTC portals: href="#", handled by its script).
      if(control.matches('a[href]') && /^(?:javascript:|#$)/i.test(control.getAttribute('href') || '') && !control.onclick && control.getAttribute('role')!=='button' && !/apply/i.test(`${control.id} ${control.className}`))continue;
      const clicked=name(control),url=control.matches('a[href]')?control.href:'';
      // After returning, because the click can replace this page.
      soon(()=>clickChoice(control));
      return {clicked,url};
    }
    return null;
  }
  // A step button the page shows greyed out (ADP's Next until the resume is uploaded): the page is
  // not finished, which is not the same as having no Next at all (the last page).
  function disabledNext() {
    const shown=[...document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]')].filter(button=>visible(button) && !button.closest('header,nav,footer,[id*="cookie" i],[class*="cookie" i]'));
    const off=button=>button.disabled || button.getAttribute('aria-disabled')==='true';
    if(shown.some(button=>!off(button) && (FINAL_NAME.test(buttonName(button)) || /\bsubmit\b/i.test(buttonName(button)))))return null;
    return shown.find(button=>off(button) && NEXT_NAME.test(buttonName(button)) && !ELSEWHERE_NAME.test(buttonName(button)) && !FINAL_NAME.test(buttonName(button)) && !/\bsubmit\b/i.test(buttonName(button))) || null;
  }
  const nextButtonGone=()=>!nextButton() && !disabledNext() && !submitButton();
  function clickNext() {
    const button=nextButton();
    if(!button){const off=disabledNext();return off?{disabled:true,name:buttonName(off) || 'Next'}:null;}
    const name=buttonName(button) || 'Next';
    // After returning, because the click can replace this page.
    soon(()=>button.click());
    return {clicked:name};
  }
  // The form's final button, used only when "Auto-click Submit" is on. An exact final-action
  // name only; never "Apply with LinkedIn / Indeed" or a link away from the form.
  function submitButton() {
    const step=workdayStep();
    if(step && finalNamed(step))return step;
    if(onSmart()){const send=smartStep('submit');return send && !send.off?send.button:null;}
    const label=button=>(text(button) || button.value || button.getAttribute('aria-label') || '').replace(/\s+/g,' ').trim();
    const final=FINAL_NAME;
    // Navigation links are not submit buttons; a link acting as a button (role=button or #/js
    // href) is. Header, nav, footer and cookie banners never hold the form's final button.
    const usable=el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true' && !shareWidget(el)
      && !el.closest('header,nav,footer,[id*="cookie" i],[class*="cookie" i],[class*="comment" i],[class*="feedback" i],[class*="chat" i],[id*="comment" i],[id*="feedback" i]')
      && !(el.matches('a[href]') && el.getAttribute('role')!=='button' && !/^(?:#|javascript:)/i.test(el.getAttribute('href') || ''));
    const inForm=button=>button.type==='submit' && button.form?.querySelector('input:not([type="hidden"]),textarea,select');
    // A control labelled only "Apply" or "Apply now" is usually the posting's own Apply, which
    // opens the application rather than sending one. It counts as the form's final button only
    // where the page really holds an application to send: without this, clicking Apply on a
    // posting (secure6.saashr.com and other UKG careers pages) was taken as a submission, which
    // moved the job to Done and closed its windows before the form had even opened.
    const questions=[...document.querySelectorAll(FIELD_SELECTOR)].filter(el=>
      (el.type==='file' || el.type==='checkbox' || el.type==='radio' || visible(el))
      && !el.closest('header,nav,footer,[role="banner"],[role="navigation"],[role="contentinfo"],[role="search"]')
      && !/search|newsletter|subscri/i.test(`${el.name || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''}`)).length;
    const openOnly=el=>/^apply(?: now)?$/i.test(label(el)) && questions<3;
    // Per-site: a known final-button selector for this site wins (adapter[6]).
    if(adapter[6]) {
      const site=[...document.querySelectorAll(adapter[6])].filter(el=>usable(el) && !openOnly(el));
      if(site.length)return site.find(inForm) || site.find(button=>final.test(label(button))) || site[0];
    }
    // Otherwise search this site's application form first (adapter[4]), then the whole page,
    // for a control whose whole label is a final action. A submit button of a form holding
    // fields comes first, then one named Submit, then the first match.
    const form=document.querySelector(adapter[4]);
    for(const scope of [form, document].filter(Boolean)) {
      const buttons=[...scope.querySelectorAll('button,input[type="submit"],[role="button"],a[role="button"],a[href]')]
        .filter(el=>usable(el) && final.test(label(el)) && !openOnly(el));
      if(!buttons.length)continue;
      return buttons.find(inForm) || buttons.find(button=>/^submit/i.test(label(button))) || buttons[0];
    }
    return null;
  }
  // Whether this page has a final button at all, so Auto-fill can decide to submit without
  // clicking yet.
  // Auto-click Submit off: the page is left at its Submit, in view and marked, for you to press.
  function showSubmit() {
    const button=submitButton();
    if(!button)return null;
    button.scrollIntoView({block:'center'});
    button.style.outline='3px solid #f59e0b';button.style.outlineOffset='3px';
    return {shown:(text(button) || button.value || 'Submit').replace(/\s+/g,' ').trim()};
  }
  function finalButton() {
    const button=submitButton();
    if(!button)return null;
    return {clicked:(text(button) || button.value || button.getAttribute('aria-label') || 'Submit').replace(/\s+/g,' ').trim()};
  }
  // The one definition of "the application's final button": an element counts as a real submit
  // only when it is (or wraps, or sits inside) the button submitButton() picks. A stray "Submit"
  // on a side widget, an Enter-press, or an intermediate button is therefore never a submission.
  function isFinalSubmit(el) {
    if(!el || el.nodeType!==1)return false;
    const button=submitButton();
    return !!button && (el===button || el.contains(button) || button.contains(el));
  }
  // What the page shows after a submit attempt, so the background can tell a real submission
  // from a validation-blocked one, or from a step that simply came next: a new confirmation
  // message, whether the application is still open here, and the page this frame is on.
  // `before` is the confirmations seen at click time.
  // Some sites say "submitted" in a message that is gone seconds later, back on the posting (Zoho
  // Recruit). From the click on Submit the page is watched for such words, and what was said is
  // kept for submitState. Only words that were not there at the click count.
  // The boxes holding typed answers now: a form a site takes and then empties (Dover) is told
  // from one it refuses, which keeps them and marks what is wrong.
  const typedBoxes=()=>[...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="submit"]):not([type="button"]),textarea')].filter(el=>visible(el) && String(el.value || '').trim()).length;
  function catchConfirmation(before) {
    globalThis.ResumeApplySaid?.stop?.();
    const caught={at:Date.now(),said:[],stop:null,typed:typedBoxes()};let last=0;
    const look=()=>{
      if(Date.now()-last<120)return;last=Date.now();
      for(const item of confirmations())if(!before.includes(item) && !caught.said.includes(item))caught.said.push(item);
    };
    const observer=new MutationObserver(look),timer=setInterval(look,250);
    caught.stop=()=>{observer.disconnect();clearInterval(timer);};
    observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true});
    setTimeout(caught.stop,60000);
    globalThis.ResumeApplySaid=caught;
  }
  function submitState(before) {
    const kept=globalThis.ResumeApplySaid,now=[...new Set([...confirmations(),...(kept && Date.now()-kept.at<180000?kept.said:[])])];
    const fresh=now.filter(item=>!(before || []).includes(item));
    // SmartRecruiters' fields and buttons are inside web components: counted there, or its form
    // would look gone while it is still up.
    const fields=onSmart()?deepAll('input:not([type="hidden"]),textarea,select').filter(visible).length:fieldCount(document);
    // A page still being drawn has no fields yet, which is not the form going away.
    const loading=document.readyState!=='complete';
    // A step button still on the page means the application is still open, even where few
    // fields are left: a review step, an upload-only step, or a page part-way through loading.
    const name=el=>(text(el) || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g,' ').trim();
    const stepName=/^(?:next|next step|next page|continue|save (?:and|&) (?:continue|next)|back|go back|previous(?: step)?|review|review (?:your |my )?(?:application|answers)|submit|submit (?:my |your |the )?application|send(?: (?:my |the ))?application|complete(?: (?:my |the ))?application|complete|finish(?: (?:my |the )?application)?|upload|upload (?:a |your )?(?:file|resume|r[e\u00e9]sum[e\u00e9]|cv)|attach|attach (?:a |your )?(?:file|resume)|choose file|add file)$/i;
    const pending=[...document.querySelectorAll('button,input[type="submit"],input[type="button"],[role="button"],a[role="button"]')]
      .some(el=>visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true' && !el.closest('header,nav,footer,[id*="cookie" i],[class*="cookie" i]') && stepName.test(name(el))) || !!workdayStep() || !!smartStep('next') || !!smartStep('submit');
    // Zoho Recruit says nothing once it has the application: the form closes and the posting is
    // back, at the same address, with its "I'm interested" button.
    const backOnPosting=/(?:^|\.)zohorecruit\.(?:com|eu|in|com\.au|ca|jp|sa)$/.test(location.hostname) && !loading && fields<2
      && [...document.querySelectorAll('button,[role="button"],a')].some(el=>visible(el) && /^(?:i[\u2019']?m interested|apply(?: now)?)$/i.test(name(el)));
    // Every box that held an answer at the click now empty, nothing marked wrong, no complaint:
    // the site took the application and cleared its form for the next one.
    const complaint=[...document.querySelectorAll('[role="alert"],[aria-live="assertive"]')].some(node=>visible(node) && /\b(?:error|invalid|required|fix|failed|try again|could not|unable)\b/i.test(text(node)));
    const emptied=!!kept && Date.now()-kept.at<180000 && kept.typed>=3 && fields>=3 && typedBoxes()===0 && !loading && !complaint
      && ![...document.querySelectorAll('[aria-invalid="true"]')].some(visible);
    return {confirmed:fresh.length>0, confirmation:fresh[0] || '', emptied, fields, loading, pending, backOnPosting, url:location.href, // SmartRecruiters has a page of its own for an application it took: only that one counts.
      formGone:!onSmart() && !loading && !pending && fields<2};
  }
  // Returns the confirmations already shown, so only a new one counts as the site accepting it,
  // and the page clicked from, so a submission that never left it is not taken as finished.
  function clickSubmit() {
    const button=submitButton();
    if(!button)return null;
    const before=confirmations();
    catchConfirmation(before);
    // Saves this page's answers for the site, as a Submit clicked by hand does.
    reportValues();
    const clicked=(text(button) || button.value || 'Submit').replace(/\s+/g,' ').trim();
    const url=location.href;
    // After returning, because the click can replace this page.
    soon(()=>button.click());
    return {clicked,before,url};
  }
  async function settled() {
    // Still "loading" after 12 seconds with the page there: one part that never arrives.
    if (document.readyState === 'loading' || document.readyState !== 'complete' && performance.now() < 12000) throw new Error('Page is still loading. Retry after it finishes.');
    return new Promise(resolve => {
      let quiet, observer;
      const finish = () => {clearTimeout(quiet);clearTimeout(limit);observer.disconnect();resolve(true);};
      const schedule = () => {clearTimeout(quiet);quiet = setTimeout(finish,250);};
      observer = new MutationObserver(schedule);
      // Text-only changes (clocks, counters, animations) never settle and do not change the form.
      observer.observe(document.body,{childList:true,subtree:true});
      // A page that keeps changing (ads, carousels) is used after 2 seconds rather than waiting
      // for a quiet it will never have.
      const limit = setTimeout(() => {clearTimeout(quiet);observer.disconnect();resolve(false);},2000);
      schedule();
    });
  }
  // When the user submits, report the form's final values, their own
  // corrections included, so they are saved for this site. Only real clicks
  // count; the extension itself never submits.
  let lastReport=0;
  function reportValues() {
    if(!scanId || !samePage() || Date.now()-lastReport<2000)return;
    lastReport=Date.now();
    try {chrome.runtime.sendMessage({event:'page-submitting',scanId,values:[...scanned].map(([id,entry])=>({id,value:currentValue(entry)}))}).catch(()=>{});}catch(_){ /* extension reloaded */ }
  }
  globalThis.ResumeApplyReport=reportValues;
  // What a site shows once an application has gone through. "Thank you for your interest" is
  // left out: postings and forms often say it before anything is sent.
  const confirmationPattern=/thanks?(?: you)?,? (?:so much )?for (?:applying|your application|submitting(?: your application)?)|\b(?:your |the )?application (?:has been |was |is )?(?:successfully )?(?:submitted|received|sent|complete(?:d)?)\b|\bwe(?:'ve| have) (?:successfully )?received your application|\bsuccessfully (?:submitted|applied)\b|\byou(?:'ve| have) (?:successfully )?applied\b/gi;
  // The confirmation messages this page shows now, each once, in lower case.
  function confirmations() {
    const shown=String(document.body?.innerText || '').replace(/\s+/g,' ').slice(0,50000);
    const done=onSmart() && deepAll('[data-test="success-page"]').find(visible);
    return [...new Set([...(done?[[(text(deepAll('[data-test="success-page-confirmation"]').find(visible)) || 'application submitted').toLowerCase().slice(0,200)]]:[]),...shown.matchAll(confirmationPattern)].map(match=>match[0].toLowerCase().replace(/\s+/g,' ').trim()))];
  }
  // The largest box around a scanned question that holds no other question.
  function questionBoxOf(entry) {
    const controls=item=>[item.el,...(item.members || [])].filter(Boolean);
    const mine=new Set(controls(entry)),others=[...scanned.values()].filter(item=>item!==entry && item.el?.isConnected).flatMap(controls);
    let box=entry.el.parentElement;
    for(let depth=0;box && box.parentElement && box.parentElement!==document.body && depth<5;depth++) {
      const up=box.parentElement;
      if(others.some(other=>!mine.has(other) && up.contains(other)))break;
      box=up;
    }
    return box || entry.el;
  }
  // A question's markup for ChatGPT to say how to fill it: tags, roles, ids, names, labels and
  // options, with every typed value, script, style and picture taken out.
  const MARKUP_KEEP=/^(?:id|name|type|role|for|placeholder|title|tabindex|contenteditable|readonly|disabled|hidden|data-(?:automation-id|testid|qa|test|id|value)|aria-[\w-]+)$/i;
  function fieldMarkup(id) {
    const entry=scanned.get(id);
    if(!entry?.el?.isConnected)return {error:'Field changed. Rescan.'};
    const copy=questionBoxOf(entry).cloneNode(true);
    copy.querySelectorAll('script,style,svg,img,picture,video,canvas,iframe,link,meta,noscript').forEach(node=>node.remove());
    for(const el of [copy,...copy.querySelectorAll('*')]) {
      for(const attr of [...el.attributes]) {
        const keepValue=attr.name==='value' && el.matches('option,input[type="radio"],input[type="checkbox"]');
        if(attr.name==='class')el.setAttribute('class',attr.value.split(/\s+/).filter(name=>name && name.length<40 && !/\d{3,}|^css-|^sc-|^jsx-/.test(name)).slice(0,4).join(' '));
        else if(!MARKUP_KEEP.test(attr.name) && !keepValue)el.removeAttribute(attr.name);
      }
      if(el.matches('input:not([type="radio"]):not([type="checkbox"]),textarea'))el.removeAttribute('value');
      if(el.matches('textarea'))el.textContent='';
    }
    return {markup:copy.outerHTML.replace(/\s+/g,' ').replace(/> </g,'><').slice(0,6000)};
  }
  // Carries out ChatGPT's plan for one question (see methodPrompt in core.mjs): only the fixed
  // steps, only on the question's own box or a list or popup it opened, and never on a button
  // that moves the form on, submits, signs in, or a link away from the page.
  const PLAN_FORBIDDEN=/\b(?:submit|apply|next|continue|save|cancel|delete|remove|sign (?:in|up|out)|log ?(?:in|out)|register|back|previous|finish|send)\b/i;
  const POPUP='[role="listbox"],[role="menu"],[role="dialog"],[role="grid"],[role="tree"],[role="tooltip"],[class*="dropdown" i],[class*="popover" i],[class*="popup" i],[class*="menu" i],[class*="option" i],[class*="calendar" i],[class*="picker" i],.pac-container';
  async function runFillPlan(id,steps=[],expect=[]) {
    const entry=scanned.get(id);
    if(!entry?.el?.isConnected)return {error:'Field changed. Rescan.'};
    const box=questionBoxOf(entry),log=[];
    // What the question shows before and after, for widgets the scan cannot read a value from.
    const shown=()=>{const control=[...box.querySelectorAll('input:not([type="hidden"]),textarea')].map(el=>el.value).join(' ');return normalized(`${text(box)} ${control}`);};
    const wanted=[...new Set(expect.map(normalized).filter(value=>value.length>=1))];
    const before=shown();
    const allowed=el=>{
      if(!el || !visible(el))return false;
      const inBox=box.contains(el) || !!el.getRootNode?.()?.host && box.contains(el.getRootNode().host);
      if(!inBox && !el.closest(POPUP))return false;
      const clickable=el.closest('button,[role="button"],a[href],input[type="submit"],input[type="button"]');
      if(clickable && !box.contains(clickable) && PLAN_FORBIDDEN.test(buttonName(clickable)))return false;
      if(clickable && box.contains(clickable) && (clickable.type==='submit' || FINAL_NAME.test(buttonName(clickable)) || NEXT_NAME.test(buttonName(clickable))))return false;
      const link=el.closest('a[href]');
      if(link && !/^(?:#|javascript:)/i.test(link.getAttribute('href') || ''))return false;
      return true;
    };
    const find=selector=>{
      let found=[];
      try {found=[...(box.matches(selector)?[box]:[]),...box.querySelectorAll(selector),...document.querySelectorAll(selector)];}catch(_){return null;}
      return found.find(allowed) || null;
    };
    const KEYS={Enter:13,Tab:9,Escape:27,ArrowDown:40,ArrowUp:38,Space:32,Backspace:8};
    for(const step of steps.slice(0,8)) {
      if(step.do==='wait'){await pause(Math.min(2000,Number(step.ms) || 0));continue;}
      if(step.do==='press') {
        const target=document.activeElement && document.activeElement!==document.body?document.activeElement:entry.el;
        if(!allowed(target) && target!==entry.el)return {error:`The plan pressed ${step.key} outside the question.`,log};
        for(const type of ['keydown','keypress','keyup'])target.dispatchEvent(new KeyboardEvent(type,{key:step.key==='Space'?' ':step.key,code:step.key,keyCode:KEYS[step.key],which:KEYS[step.key],bubbles:true,cancelable:true}));
        log.push(`pressed ${step.key}`);await pause(150);continue;
      }
      if(step.do==='choose') {
        const want=normalized(step.option);
        // Any element of the question or of a list it opened whose own words are the option; the
        // innermost one (the option, not the list around it). <option>s of a select too.
        const options=[...new Set([...box.querySelectorAll('*'),...document.querySelectorAll(`:is(${POPUP}) *`)])].filter(node=>node.tagName==='OPTION'?allowed(node.closest('select')):allowed(node));
        const innermost=list=>list.filter(node=>!list.some(other=>other!==node && node.contains(other)));
        const option=innermost(options.filter(node=>normalized(text(node))===want))[0] || innermost(options.filter(node=>normalized(text(node)).includes(want))).sort((a,b)=>text(a).length-text(b).length)[0];
        if(!option)return {error:`The plan's option "${step.option.slice(0,60)}" is not on the page.`,log};
        if(option.tagName==='OPTION'){const select=option.closest('select');select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));}
        else clickChoice(option);
        log.push(`chose "${text(option).slice(0,40)}"`);await pause(200);continue;
      }
      const el=find(step.target);
      if(!el)return {error:`The plan's target ${step.target.slice(0,80)} is not in this question.`,log};
      if(step.do==='click'){clickChoice(el);log.push('clicked '+step.target.slice(0,60));await pause(200);continue;}
      if(step.do==='type') {
        const box_=el.matches('input,textarea,[contenteditable="true"],[contenteditable=""]')?el:el.querySelector('input,textarea,[contenteditable="true"]');
        if(!box_ || !allowed(box_))return {error:'The plan typed into something that is not a text box.',log};
        focusControl(box_);
        if(editableBox(box_)){box_.focus();document.execCommand('selectAll');document.execCommand('insertText',false,step.text);}
        else setValue(box_,step.text);
        log.push('typed into '+step.target.slice(0,60));await pause(200);continue;
      }
    }
    await pause(300);
    const after=shown();
    // Shown now and not before: the plan put it there.
    const appeared=wanted.some(value=>` ${after} `.includes(` ${value} `) && !` ${before} `.includes(` ${value} `));
    return {done:true,log,appeared};
  }
  // A page shown after the application went in: Workday's completed task, JazzHR's confirm page,
  // Lever's thanks page, Greenhouse's confirmation, or a confirmation message with no form on
  // screen. {submitted, said, byUrl}.
  function submittedPage() {
    const url=location.href;
    const byUrl=/\.myworkday(?:jobs|site)\.com\/.*\/jobTasks\/completed\//i.test(url) || /applytojob\.com\/apply\/confirm\//i.test(url)
      || /jobs\.(?:eu\.)?lever\.co\/[^/]+\/[^/]+\/thanks/i.test(url) || /greenhouse\.io\/.*\/confirmation/i.test(url);
    const said=confirmations()[0] || '';
    const formUp=(onSmart()?deepAll:selector=>[...document.querySelectorAll(selector)])('input:not([type="hidden"]):not([type="search"]),textarea,select').filter(el=>visible(el) && !el.closest('header,nav,footer')).length>=3;
    // sure: a page the site shows only for an application it took, not words that could be about another.
    const ownPage=byUrl || onSmart() && !!deepAll('[data-test="success-page"]').find(visible);
    return {submitted:(byUrl || !!said) && !formUp,said,byUrl,sure:ownPage && !formUp};
  }
  // You clicked a final Submit yourself: the background then watches this tab for a
  // confirmation that was not on the page before the click. "Apply" buttons that open a
  // form do not count, and the extension's own clicks (isTrusted false) never do.
  let lastSubmit=0;
  function reportSubmit(clicked) {
    if(Date.now()-lastSubmit<2000)return;
    lastSubmit=Date.now();
    catchConfirmation(confirmations());
    try {chrome.runtime.sendMessage({event:'submit-clicked',clicked:clicked || 'Submit',before:confirmations(),url:location.href}).catch(()=>{});}catch(_){ /* extension reloaded */ }
  }
  globalThis.ResumeApplyReportSubmit=reportSubmit;
  if(!globalThis.ResumeApplySubmitWatch) {
    globalThis.ResumeApplySubmitWatch=true;
    document.addEventListener('submit',event=>{
      if(!event.isTrusted)return;
      globalThis.ResumeApplyReport?.();
      // Only the form's own final button submitting counts; an Enter-press or an intermediate
      // submit (its submitter is not the final button) leaves the job for a manual step.
      if(isFinalSubmit(event.submitter)) {
        const label=(text(event.submitter) || event.submitter.value || 'Submit').replace(/\s+/g,' ').trim();
        globalThis.ResumeApplyReportSubmit?.(label);
      }
    },true);
    document.addEventListener('click',event=>{
      // A button inside a web component (SmartRecruiters): the click names only the component
      // around it, so the button is looked for along the click's own path.
      const control='button,input[type="submit"],[role="button"],a';
      const button=event.isTrusted && ((event.composedPath?.() || []).find(node=>node.nodeType===1 && node.matches(control)) || event.target?.closest?.(control));
      if(!button)return;
      const name=(text(button) || button.value || button.getAttribute('aria-label') || buttonName(button) || '').replace(/\s+/g,' ').trim();
      if(!name)return;
      // Save this page's answers when the user acts on a submit/apply control.
      if(/\b(?:submit|send application|finish|complete application)\b/i.test(name) || /\bapply\b/i.test(name))globalThis.ResumeApplyReport?.();
      // And when you move a step on yourself (Next, Save and Continue): what you chose for a
      // question Auto-fill could not answer is learned there (background.js learnFromFixes).
      else {
        let step=null;try {step=nextButton();} catch (_) { /* no step button */ }
        if(step && (step===button || step.contains(button) || button.contains(step)))globalThis.ResumeApplyReport?.();
      }
      // The job is reported submitted only when the clicked control is the form's own final
      // button (the same one Auto-fill would click), never a look-alike elsewhere on the page.
      if(isFinalSubmit(button))globalThis.ResumeApplyReportSubmit?.(name);
    },true);
  }
  // After Next or Submit did not go through: each question of the last scan that the page marks
  // as wrong. Marked by the page (aria-invalid), by the message tied to the box or written inside
  // the question's own box, by the browser's own check of the box (a pattern, a type, a length),
  // or simply required and still empty. {id, label, error, empty, hints}: never the value typed.
  const smartInvalid=el=>onSmart() && !!insideOf(el,'.ng-valid,.ng-invalid')?.matches('.ng-invalid.ng-touched');
  // ADP's review page ("Review your application", "Review & Submit") too: no questions, only Next or Submit.
  const adpFooter=()=>adapter[1]==='adp' && [...document.querySelectorAll('#ja_sv_cw_next_footer_btn,#submitApplication')].some(visible);
  const smartFooter=()=>!!(smartStep('next') || smartStep('submit')) || adpFooter();
  // Empties an optional link box that holds no link ("N/A"). A link you typed is never touched.
  function clearLink(id) {
    const entry=scanned.get(id);
    if(!entry || entry.field.required || !entry.el.isConnected || !/^(?:INPUT|TEXTAREA)$/.test(entry.el.tagName) || /\S\.\S/.test(entry.el.value || '') || !entry.el.value)return false;
    setValue(entry.el,'');entry.el.dispatchEvent(new FocusEvent('blur'));entry.el.dispatchEvent(new FocusEvent('focusout',{bubbles:true,composed:true}));
    return !entry.el.value;
  }
  function fieldProblems() {
    const all=[...scanned.values()].filter(entry=>entry.el?.isConnected);
    const controls=entry=>[entry.el,...(entry.members || [])].filter(Boolean);
    const everyControl=all.flatMap(controls);
    // The largest box around the question that holds no other question.
    const questionBox=entry=>{
      const mine=new Set(controls(entry));let box=entry.el.parentElement;
      for(let depth=0;box && box.parentElement && box.parentElement!==document.body && depth<5;depth++) {
        const up=box.parentElement;
        if(everyControl.some(other=>!mine.has(other) && up.contains(other)))break;
        box=up;
      }
      return box;
    };
    const clip=value=>String(value || '').replace(/\s+/g,' ').trim().slice(0,200);
    const problems=[];
    for(const entry of all) {
      const {el,field}=entry;
      if(field.manualOnly || field.type==='file')continue;
      const own=controls(entry);
      if(!own.some(control=>visible(control)) && !['radio','checkbox'].includes(field.type))continue;
      let error='';
      for(const control of own)for(const attr of ['aria-errormessage','aria-describedby'])for(const ref of (control.getAttribute?.(attr) || '').split(/\s+/).filter(Boolean)) {
        const node=(control.getRootNode?.().getElementById?.(ref)) || document.getElementById(ref);
        const said=node && visible(node)?clip(text(node)):'';
        if(said && !error && (attr==='aria-errormessage' || /error|invalid|alert/i.test(`${node.className} ${node.id} ${node.getAttribute('role') || ''}`)))error=said;
      }
      if(!error) {
        const box=questionBox(entry);
        const node=box && [...box.querySelectorAll('[role="alert"],[aria-live="assertive"],[class*="error" i],[id*="error" i],[class*="invalid" i],[data-automation-id*="error" i]')]
          .find(candidate=>visible(candidate) && !candidate.matches('input,select,textarea') && !candidate.querySelector('input,select,textarea') && clip(text(candidate)));
        if(node)error=clip(text(node));
      }
      // SmartRecruiters marks the box's own component, never the box itself.
      const flagged=own.some(control=>control.getAttribute?.('aria-invalid')==='true' || smartInvalid(control));
      const validity=el.willValidate && el.validity && !el.validity.valid?el.validity:null;
      // The browser's own check: a value in the wrong form (valueMissing is the empty case below).
      const badForm=validity && (validity.patternMismatch || validity.typeMismatch || validity.tooShort || validity.tooLong || validity.rangeUnderflow || validity.rangeOverflow || validity.stepMismatch || validity.badInput);
      if(!error && badForm)error=clip(el.validationMessage) || 'The value is not in the form the box wants.';
      const empty=!field.answered;
      if(!error && !flagged && !(field.required && empty))continue;
      const hints=Object.fromEntries(Object.entries({pattern:el.getAttribute?.('pattern'),placeholder:el.getAttribute?.('placeholder'),title:el.getAttribute?.('title'),maxLength:el.maxLength>0?el.maxLength:null,minLength:el.minLength>0?el.minLength:null,type:el.type || null}).filter(([,value])=>value!=null && value!==''));
      problems.push({id:field.id,label:clip(field.label),error:error || (empty?'Required and still empty.':'The page marks this answer as invalid.'),empty,hints});
    }
    return problems;
  }
  // For the issue log: what this page shows when a job stops on it, so the cause can be found
  // later. The site this script took the page for, its headings, the error messages it shows
  // and whether its job-description box was found. No field values.
  function pageReport() {
    const shown = el => visible(el) && !el.closest('header,nav,footer');
    const clip = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const errors = [...document.querySelectorAll('[role="alert"],[aria-live="assertive"],[data-automation-id="errorMessage"],[data-automation-id*="error" i],[class*="error" i]:not(input):not(select):not(textarea),[id*="error" i]:not(input)')]
      .filter(el => shown(el) && clip(text(el)) && !el.querySelector('input,select,textarea')).map(el => clip(text(el)));
    const invalid = [...[...document.querySelectorAll('[aria-invalid="true"]')].filter(visible).map(el => clip(label(el) || el.name || el.id)), ...[...scanned.values()].filter(entry => entry.el?.isConnected && smartInvalid(entry.el)).map(entry => clip(entry.field.label))].filter(Boolean);
    const jdBox = adapter[2] ? document.querySelector(adapter[2]) : null;
    return {
      url: location.href, title: clip(document.title), site: adapter[1] || '', frame: window !== window.top,
      readyState: document.readyState, textLength: (document.body?.innerText || '').length,
      headings: [...document.querySelectorAll('h1,h2,h3,[role="heading"],[data-automation-id="progressBarActiveStep"]')].filter(shown).map(el => clip(text(el))).filter(Boolean).slice(0, 12),
      errors: [...new Set(errors)].slice(0, 12), invalidFields: [...new Set(invalid)].slice(0, 20),
      jdSelector: adapter[2] || '', jdFound: !!jdBox, jdLength: jdBox ? (jdBox.innerText || '').length : 0,
      forms: document.querySelectorAll('form').length, iframes: [...document.querySelectorAll('iframe')].map(frame => {try {return new URL(frame.src, location.href).host;} catch (_) {return '';}}).filter(Boolean).slice(0, 8),
      version,
    };
  }
  // For the issue log: the page's own markup where a job stopped, so the cause (a new widget, a
  // renamed attribute, a box drawn again) can be seen later. Made safe first: every value typed
  // into the page is emptied, scripts, styles and pictures are dropped, links lose their query
  // strings, and only attributes that describe the page are kept. The app masks your contact
  // facts in what is left. The area around each named field, and the form (or the page) capped.
  const SNAPSHOT_PAGE = 400000, SNAPSHOT_FIELD = 12000;
  const KEEP_ATTR = /^(?:id|name|type|role|for|class|title|placeholder|alt|disabled|readonly|required|checked|selected|multiple|hidden|tabindex|contenteditable|autocomplete|accept|maxlength|aria-[\w-]+|data-[\w-]+)$/i;
  function safeMarkup(root, cap) {
    if (!root) return '';
    const copy = root.cloneNode(true);
    copy.querySelectorAll('script,style,noscript,template,link,meta,svg,canvas,video,audio,picture,img,object,embed').forEach(node => node.remove());
    for (const el of [copy, ...copy.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        if (name === 'href' || name === 'src' || name === 'action') {
          try {const url = new URL(attr.value, location.href);el.setAttribute(name, /^https?:$/.test(url.protocol) ? url.origin + url.pathname : '#');} catch (_) {el.removeAttribute(attr.name);}
        } else if (!KEEP_ATTR.test(name) || attr.value.length > 300 || /^data:/.test(attr.value)) el.removeAttribute(attr.name);
      }
      // Never a value that was typed in: inputs and text boxes are emptied.
      if (el.matches('input')) {el.removeAttribute('value');if (/^(?:checkbox|radio)$/i.test(el.getAttribute('type') || '')) {/* checked state kept */} }
      if (el.matches('textarea')) el.textContent = '';
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') el.textContent = '';
    }
    let html = copy.outerHTML.replace(/\s{2,}/g, ' ').replace(/>\s+</g, '><');
    if (html.length > cap) html = html.slice(0, cap) + '<!-- cut: the rest is longer than the snapshot keeps -->';
    return html;
  }
  // The block around a field: its own question and control, not the whole form.
  function fieldBlock(el) {
    let node = el;
    for (let depth = 0; node.parentElement && node.parentElement !== document.body && depth < 6; depth++) {
      node = node.parentElement;
      if (node.matches('[data-automation-id^="formField-"],fieldset,.form-group,.field,li,[role="group"]') || node.querySelector('label') && node.outerHTML.length > 400) break;
    }
    return node;
  }
  // A posting the site says is gone (Workday: "The page you are looking for doesn't exist",
  // Oracle: "This job is no longer available"). Its own words, so the stop says why.
  const GONE = /(?:the )?page you are looking for (?:doesn'?t|does not) exist|(?:this |the )?(?:job|position|posting|requisition|vacancy)(?: posting)? (?:is |has been )?(?:no longer (?:available|active|open|accepting applications)|(?:has )?(?:expired|closed|been filled|been removed))|(?:job|position|posting) (?:was )?not found|no longer accepting applications|this position has been filled/i;
  function postingGone() {
    const text = String(document.body?.innerText || '').replace(/\s+/g, ' ');
    // Only a short page: a long posting that mentions "expired" somewhere is not gone.
    if (text.length > 4000) return null;
    const found = GONE.exec(text);
    return found ? found[0].trim() : null;
  }
  // A posting that still shows its description but no longer takes applications: said in a
  // banner, an alert, a heading or at the very top of the page - never read from the body of
  // the description, where words like "closed" mean something else. Checked before a resume
  // is written for it.
  const CLOSED = /no longer accepting applications|(?:this |the )?(?:job|position|posting|requisition|vacancy|role|opening)(?: posting)? (?:is |has been )?(?:no longer (?:available|active|open|accepting applications)|(?:now )?closed(?! on| to)\b|expired|been filled|filled\b|been removed)|applications? (?:for this (?:job|position|role) )?(?:are|is) (?:now )?closed|(?:job|posting) has expired/i;
  function postingClosed() {
    const gone = postingGone();
    if (gone) return gone;
    const spots = [...document.querySelectorAll('[role="alert"],[role="status"],[class*="banner" i],[class*="alert" i],[class*="closed" i],[class*="expired" i],h1,h2,h3')]
      .filter(visible).slice(0, 80).map(el => text(el)).filter(said => said && said.length < 300);
    const top = String(document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 1200);
    for (const said of [...spots, top]) {const found = CLOSED.exec(said);if (found) return found[0].trim();}
    // A closing date already past ("Closed : December 16, 2026", "Application deadline: 12/01/2026").
    const ended = pastDeadline(top);
    if (ended) return ended;
    return null;
  }
  function pastDeadline(said) {
    const DEADLINE = /\b(closed|closing date|close date|closes(?: on)?|application deadline|deadline to apply|apply by|deadline|expires(?: on)?|expiration date|posting end date|end date of posting|posting closes(?: on)?)\s*[:\-]?\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/gi;
    const today = startOfDay(new Date());
    for (const found of String(said || '').matchAll(DEADLINE)) {
      const raw = found[2].replace(/(\d)(?:st|nd|rd|th)/i, '$1');
      let when = null, parts;
      if ((parts = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) when = new Date(+parts[3], +parts[1] - 1, +parts[2]);
      else if ((parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/))) when = new Date(+parts[1], +parts[2] - 1, +parts[3]);
      else if (!Number.isNaN(Date.parse(raw))) when = startOfDay(new Date(Date.parse(raw)));
      if (when && !Number.isNaN(when.getTime()) && when < today) return found[0].replace(/\s+/g, ' ').trim();
    }
    return null;
  }
  // The site knows you already applied to this job (ADP's Apply button reads "Applied"): its own
  // words, or null. A button or a notice only, never the body of the description.
  function alreadyApplied() {
    const named = el => (text(el) || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const button = deepAll('button,[role="button"],sdf-button').find(el => visible(el) && !el.closest('nav,header,footer,[role="tablist"]') && /^(?:already )?applied$/i.test(named(el)));
    if (button) return named(button);
    const found = /\byou(?:'ve|’ve| have) already (?:applied|submitted an application)\b|\balready applied (?:to|for) this (?:job|position|role|posting|requisition)\b/i.exec(String(document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 50000));
    return found ? found[0] : null;
  }
  // Scan job site (the panel's debug button): everything this frame shows the extension, read
  // without acting on the page. The page report, what the JD reader finds, any blocker or
  // sign-in screen, the buttons and links on show (where Apply was not found), any dialog, and
  // the questions a scan finds. The questions are read without replacing the scan a running
  // job fills from.
  async function debugReport() {
    const safe = async read => {try {return await read();} catch (error) {return {error:String(error?.message || error).slice(0, 300)};}};
    const clip = (value, cap = 160) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, cap);
    const named = el => clip(text(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '', 100);
    const plainUrl = href => {try {const url = new URL(href, location.href);return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : clip(href, 40);} catch (_) {return '';}};
    const controls = [...document.querySelectorAll('a[href],button,[role="button"],[role="tab"],[role="link"],input[type="button"],input[type="submit"]')]
      .filter(el => visible(el) && named(el) && !el.closest('footer,[id*="cookie" i],[class*="cookie" i]'));
    const buttons = controls.slice(0, 120).map(el => ({text:named(el), tag:el.tagName.toLowerCase(),
      ...(el.matches('a[href]') ? {href:plainUrl(el.getAttribute('href'))} : {}),
      ...(el.disabled || el.getAttribute('aria-disabled') === 'true' ? {disabled:true} : {}),
      ...(el.closest('header,nav') ? {inHeader:true} : {}), ...(el.closest('form') ? {inForm:true} : {}),
      ...(el.closest('[role="dialog"],[aria-modal="true"],.modal') ? {inDialog:true} : {})}));
    const dialogs = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],.modal.show,.modal[style*="block"]')].filter(visible).slice(0, 4)
      .map(el => ({heading:clip(text(el.querySelector('h1,h2,h3,h4,.modal-title,[role="heading"]')), 120), text:clip(text(el), 600)}));
    const found = await safe(job);
    const jd = found?.error ? found : {title:clip(found.title, 200), company:clip(found.company, 120), source:found.source, found:found.found, length:String(found.description || '').length,
      start:String(found.description || '').slice(0, 1500), end:String(found.description || '').slice(-400), fields:found.fields, postingLinks:found.postingLinks};
    // The scan a running job fills from is kept: this one is read and the old one put back.
    const kept = [scanned, scanUrl, scanId];
    let questions;
    try {questions = await safe(scan);} finally {[scanned, scanUrl, scanId] = kept;}
    const inputs = [...document.querySelectorAll('input:not([type="hidden"]),select,textarea')];
    return {
      report:pageReport(), adapter:{name:adapter[1] || '', jd:adapter[2] || '', title:adapter[3] || '', form:adapter[4] || ''},
      jd, blocker:await safe(blocker), auth:await safe(authPage), guestOnly:(() => {try {const guest = guestOnly();return guest ? named(guest) : null;} catch (_) {return null;}})(),
      captchaFrame:CAPTCHA_FRAME.test(location.hostname + location.pathname),
      inputs:{all:inputs.length, visible:inputs.filter(visible).length, password:document.querySelectorAll('input[type="password"]').length, file:document.querySelectorAll('input[type="file"]').length},
      buttons, buttonCount:controls.length, dialogs,
      questions:questions?.error ? questions : {adapter:questions.adapter, count:(questions.fields || []).length, fields:(questions.fields || []).slice(0, 80), missed:(questions.missed || []).slice(0, 30)},
      viewport:{width:innerWidth, height:innerHeight, scrollY:Math.round(scrollY), pageHeight:document.documentElement.scrollHeight},
    };
  }
  // What you do yourself after automation stopped (Full auto needed you, or you scanned the
  // site): each click, choice and page, sent to the background, which keeps them for the issue
  // log so the next build can do it alone. Only real input counts (isTrusted): the
  // extension's own clicks and fills are not recorded. What you type is never kept: a text box
  // is recorded by its question and how many characters it holds, a password box not at all.
  function traceStep(event) {
    if (!event.isTrusted || !(event.target instanceof Element) || !globalThis.ResumeApplyTraceOn || !alive()) return;
    const clip = (value, cap = 120) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, cap);
    const named = el => clip(text(el) || el.getAttribute('aria-label') || el.getAttribute('title') || el.value || '', 100);
    const where = el => ({...(el.closest('[role="dialog"],[aria-modal="true"],.modal') ? {inDialog:true} : {}), ...(el.closest('form') ? {inForm:true} : {})});
    const target = event.target;
    if (target.closest('input[type="password"]')) return;
    let step = null;
    if (event.type === 'click') {
      const el = target.closest('a[href],button,[role="button"],[role="option"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"],[role="link"],summary,label,input,select,textarea,li') || (getComputedStyle(target).cursor === 'pointer' ? target : null);
      // Plain text clicked says nothing; a box ticked or a label clicked is recorded by its change.
      if (!el || el.matches('input[type="checkbox"],input[type="radio"]') || el.matches('label') && (el.control || el.querySelector('input'))) return;
      const field = el.matches('input,select,textarea,[role="combobox"]');
      // An option chosen from a list: the question the list belongs to, where it says.
      const list = el.closest('[role="listbox"],[role="menu"]');
      const owner = list?.id ? document.querySelector(`[aria-controls="${CSS.escape(list.id)}"],[aria-owns="${CSS.escape(list.id)}"]`) : null;
      step = {type:'click', control:el.getAttribute('role') || el.tagName.toLowerCase(), ...(field ? {question:clip(label(el))} : {text:named(el)}),
        ...(owner ? {question:clip(label(owner))} : {}), ...(el.matches('a[href]') ? {href:(() => {try {const url = new URL(el.href);return url.origin + url.pathname;} catch (_) {return '';}})()} : {}),
        ...(el.getAttribute('data-automation-id') ? {automationId:el.getAttribute('data-automation-id').slice(0, 60)} : {}), ...where(el)};
      // A click into a text box says little: its change does.
      if (field && el.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="submit"]):not([type="button"]),textarea')) return;
    } else if (event.type === 'change') {
      const el = target;
      if (el.matches('select')) step = {type:'choose', question:clip(label(el)), chose:clip([...el.selectedOptions].map(option => option.text).join(', '))};
      else if (el.matches('input[type="checkbox"],input[type="radio"]')) step = {type:el.checked ? 'check' : 'uncheck', question:clip(label(el)), option:clip(el.closest('label')?.innerText || el.value || '')};
      else if (el.matches('input[type="file"]')) step = {type:'upload', question:clip(label(el)), files:[...(el.files || [])].map(file => (/\.\w+$/.exec(file.name) || [''])[0]).join(', ')};
      else if (el.matches('input,textarea')) step = {type:'type', question:clip(label(el)), characters:String(el.value || '').length, inputType:el.type || 'text'};
      if (step) Object.assign(step, where(el));
    } else if (event.type === 'submit') step = {type:'submit form', text:named(target.querySelector('[type="submit"],button') || target)};
    if (!step) return;
    step.page = location.origin + location.pathname;
    step.at = Date.now();
    if (window !== window.top) step.frame = true;
    try {chrome.runtime.sendMessage({event:'human-step', step}).catch(() => {});} catch (_) { /* the extension reloaded */ }
  }
  globalThis.ResumeApplyTrace = traceStep;
  if (!globalThis.ResumeApplyTraceListening) {
    globalThis.ResumeApplyTraceListening = true;
    for (const name of ['click', 'change', 'submit']) document.addEventListener(name, event => globalThis.ResumeApplyTrace?.(event), true);
  }
  function traceStart() {
    const first = !globalThis.ResumeApplyTraceOn;
    globalThis.ResumeApplyTraceOn = true;
    // Each page the trace reaches is a step of its own, with what it shows.
    if (first && window === window.top) try {chrome.runtime.sendMessage({event:'human-step', step:{type:'page', page:location.origin + location.pathname, title:String(document.title).slice(0, 120),
      headings:[...document.querySelectorAll('h1,h2,[role="heading"]')].filter(visible).map(el => String(text(el)).replace(/\s+/g, ' ').trim().slice(0, 100)).filter(Boolean).slice(0, 4), at:Date.now()}}).catch(() => {});} catch (_) { /* reloaded */ }
    return true;
  }
  function traceStop() {globalThis.ResumeApplyTraceOn = false;return true;}
  function snapshot(fieldIds = [], {whole = false} = {}) {
    const fields = {};
    for (const id of [].concat(fieldIds).slice(0, 12)) {
      const entry = scanned.get(id);
      if (entry?.el?.isConnected) fields[id] = safeMarkup(fieldBlock(entry.el), SNAPSHOT_FIELD);
    }
    // Lists a dropdown opens outside its own block (Workday, iCIMS) are kept too, while open.
    const lists = [...document.querySelectorAll('[role="listbox"],[role="menu"],.dropdown-container:not(.dropdown-invisible)')].filter(visible).slice(0, 4).map(list => safeMarkup(list, SNAPSHOT_FIELD));
    // The whole page where the job description could not be read: the description is not in the form.
    const area = whole ? document.body : document.querySelector(adapter[4]) || document.querySelector('form,main,[role="main"]') || document.body;
    let page = safeMarkup(area, SNAPSHOT_PAGE);
    if (page.length < 2000 && area !== document.body) page = safeMarkup(document.body, SNAPSHOT_PAGE);
    return {url:location.origin + location.pathname, title:document.title.slice(0, 200), at:new Date().toISOString(), fields, lists, page, version};
  }
  globalThis.ResumeApplyPage = {redoInvalidDates,openRequiredConsent,version,showSubmit,hasNextStep:()=>!!nextButton(),nextButtonGone,expandSections,answerOpenDialog,alive,halt,pageReport,postingGone,postingClosed,alreadyApplied,submitCode,codeState,codeChannel:()=>{const found=codeChannel();return found?{asking:true,kind:found.kind,name:contactFree(found.name)}:{asking:false};},chooseCodeEmail,acceptPolicy,fieldProblems,clearLink,smartFooter,submittedPage,fieldMarkup,runFillPlan,resendCode,focusCode,debugReport,traceStart,traceStop,snapshot,setHistoryCount,job, scan, fill, values, settled,discoverOptions,blocker,fillCode,authPage,fillAuth,switchAuth,authError,clickNext,clickSubmit,finalButton,submitState,fillPasswords,openApplication,uploadFinished,confirmations};
})();
