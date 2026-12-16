(() => {
  const version = 35;
  // A copy left in this tab by the extension before it reloaded can no longer reach it, so it is
  // replaced, as an older version is.
  const alive = () => {try {return !!chrome.runtime?.id;} catch (_) {return false;}};
  if (globalThis.ResumeApplyChat && globalThis.ResumeApplyChat.version === version && globalThis.ResumeApplyChat.alive?.()) return;
  globalThis.ResumeApplyChat?.stopResponseWatch?.();
  const visible = el => !!el && el.getClientRects().length > 0;
  // Collapsed long prompts can omit their marker from innerText while retaining it in textContent.
  const requestText = el => el ? el.textContent || el.innerText || '' : '';
  // Walking every element for shadow roots is the costliest read on ChatGPT's large page, and a
  // reply check asks for them a dozen times: several jobs' ChatGPT tabs share one Chrome
  // process, and these walks froze them all. The roots are kept for 2 seconds (ChatGPT adds
  // none while it writes), less any that left the page.
  let rootsCache = null, rootsAt = 0;
  const rootLive = root => root === document || (root.host ? root.host.isConnected : !!root.defaultView?.frameElement?.isConnected);
  function pageRoots() {
    if (rootsCache && Date.now() - rootsAt < 2000) return rootsCache.filter(rootLive);
    rootsCache = walkRoots();rootsAt = Date.now();
    return rootsCache;
  }
  function walkRoots() {
    const roots=[document],seen=new Set(roots);
    for(let index=0;index<roots.length && index<100;index++)for(const node of roots[index].querySelectorAll('*')) {
      let nested=node.shadowRoot;
      if(!nested && node.tagName==='IFRAME')try{nested=node.contentDocument;}catch(_){}
      if(nested && !seen.has(nested)){seen.add(nested);roots.push(nested);}
    }
    return roots;
  }
  const queryAll = selector => [...new Set(pageRoots().flatMap(root=>[...root.querySelectorAll(selector)]))];
  function follows(first,last) {
    if(!first)return true;
    const order=first.compareDocumentPosition(last);
    if(!(order&Node.DOCUMENT_POSITION_DISCONNECTED))return !!(order&Node.DOCUMENT_POSITION_FOLLOWING);
    // DOM positions across a shadow root or iframe are disconnected. Compare
    // their hosts at the nearest shared root instead of trusting arbitrary bits.
    const anchors=new Map();
    const parentRoot=node=>{
      const root=node.getRootNode();
      if(root.host)return root.host;
      try{return root.defaultView?.frameElement || null;}catch(_){return null;}
    };
    for(let node=first;node;node=parentRoot(node))anchors.set(node.getRootNode(),node);
    for(let node=last;node;node=parentRoot(node)) {
      const anchor=anchors.get(node.getRootNode());
      if(anchor)return anchor!==node && !!(anchor.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING);
    }
    return false;
  }
  const turnSelector = 'article,[role="article"],[data-testid^="conversation-turn"],[data-message-id],[data-message-role]';
  function userContent(node) {
    for(let current=node;current;) {
      if(current.closest('[data-message-author-role="user"],[data-turn="user"],[data-message-role="user"],[data-user-message-bubble],#prompt-textarea,[contenteditable="true"],textarea,form'))return true;
      const turn=current.closest(turnSelector);
      const heading=turn?.querySelector('h5,h6,[data-message-author]')?.textContent || '';
      if(/^\s*(you said|you wrote|user)\s*:/i.test(heading))return true;
      const root=current.getRootNode();
      current=root.host || null;
      if(!current && root.nodeType===9 && root!==document)try{current=root.defaultView?.frameElement;}catch(_){}
    }
    return false;
  }
  // One check reads the messages many times over (the reply, the request, whether ChatGPT is
  // still writing): they are found once per run of code and reused until it yields.
  let messageMemo = null;
  const messageNodes = role => {
    if (messageMemo?.has(role)) return [...messageMemo.get(role)];
    const nodes = findMessageNodes(role);
    if (!messageMemo) {messageMemo = new Map();Promise.resolve().then(() => {messageMemo = null;});}
    messageMemo.set(role, nodes);
    return [...nodes];
  };
  const findMessageNodes = role => {
    let nodes = queryAll(`[data-message-author-role="${role}"],[data-turn="${role}"],[data-message-role="${role}"],${role==='user'?'[data-user-message-bubble]':'[data-dil-response]'}`);
    // Prefer the inner author message when both it and its turn have a role.
    nodes=nodes.filter(node=>!nodes.some(other=>other!==node && node.contains(other)));
    if(role==='user') {
      const fallback=queryAll(turnSelector).filter(node=>{
        if(nodes.some(message=>message===node || message.contains(node) || node.contains(message)))return false;
        return /^\s*(you said|you wrote|user)\s*:/i.test(node.querySelector('h5,h6')?.textContent || '');
      });
      nodes=[...nodes,...fallback.filter(node=>!fallback.some(other=>other!==node && other.contains(node)))];
    }
    if(role==='assistant') {
      // Plain replies do not always carry author attributes. Restrict fallback
      // text to response markdown or turns with assistant headings/actions;
      // never scrape the entire page, which also contains the user's prompt.
      const fallback=queryAll('.markdown,.prose,[class*="markdown"],article,[role="article"],[data-testid^="conversation-turn"]')
        .filter(node=>{
          if(nodes.some(message=>message===node || message.contains(node) || node.contains(message)))return false;
          if(userContent(node) || node.querySelector('[data-message-author-role="user"],[data-turn="user"],[data-message-role="user"],[data-user-message-bubble]'))return false;
          if(node.matches('.markdown,.prose,[class*="markdown"]'))return true;
          const heading=node.querySelector('h5,h6')?.textContent || '';
          return /^\s*(chatgpt|assistant)\s*(said|wrote)?\s*:/i.test(heading) || !!node.querySelector('.markdown,.prose,[class*="markdown"],[data-testid="copy-turn-action-button"],button[aria-label="Copy" i],button[aria-label*="Copy response" i],button[aria-label="Good response" i],button[aria-label="Bad response" i]');
        });
      // Keep a complete fallback turn rather than just its final markdown child.
      nodes=[...nodes,...fallback.filter(node=>!fallback.some(other=>other!==node && other.contains(node)))].filter(node=>!userContent(node));
    }
    nodes.sort((a,b)=>follows(a,b)?-1:follows(b,a)?1:0);
    return nodes;
  };
  const assistantMessages = () => messageNodes('assistant');
  const userMessages = () => messageNodes('user');
  // ChatGPT is still at work while it shows a Stop control, or while its newest reply is only a
  // thinking or searching status ("Thinking", "Thought for 12s", "Searching the web").
  const STOP_CONTROLS = '[data-testid="stop-button"],[data-testid*="stop-button" i],#composer-submit-button[aria-label*="stop" i],button[aria-label*="Stop generating" i],button[aria-label*="Stop streaming" i],button[aria-label*="Stop answering" i],button[aria-label*="Stop thinking" i],button[aria-label*="Stop response" i]';
  const WORKING_TEXT = /^(?:chatgpt said:?\s*)?(?:thinking|reasoning|thought for\b|searching|analy[sz]ing|reading documents)\b/i;
  const pendingReply = () => {
    const user = userMessages().at(-1);
    const reply = assistantMessages().filter(node => !user || follows(user,node)).at(-1);
    if (!reply) return false;
    if (reply.querySelector('.result-streaming,[data-is-streaming="true"],[class*="streaming-animation"]')) return true;
    // innerText lays the page out: only for a short reply, never for one being written at length.
    if ((reply.textContent || '').replace(/\s+/g,' ').trim().length > 2000) return false;
    const text = (reply.innerText || reply.textContent || '').replace(/\s+/g,' ').trim();
    return !!text && text.length < 200 && WORKING_TEXT.test(text) && !/[{}]/.test(text);
  };
  const generating = () => [...document.querySelectorAll(STOP_CONTROLS)].some(visible) || pendingReply();
  const messageText = el => {
    if (!el) return '';
    const code = [...el.querySelectorAll('pre code')].map(x => x.textContent || x.innerText).filter(Boolean);
    return code.length === 1 ? code[0] : el.innerText || el.textContent || '';
  };
  function responseSnapshot() {
    const replies=assistantMessages();
    const nodes=replies.length ? replies : queryAll('pre,.cm-editor,[data-testid*="code-block"],[class*="code-block"]').filter(node=>!userContent(node));
    const last=nodes.at(-1);
    // Hash response content, never the trailing Copy button's static label.
    // Reused/virtualized turns can keep the same node count between replies.
    const text=last && (last.textContent || last.innerText) || '';
    let hash=2166136261;
    for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
    const user=userMessages().at(-1);
    return {signature:`${nodes.length}:${text.length}:${hash>>>0}`,present:!!last && !!text.trim(),afterUser:!!user && !!last && follows(user,last)};
  }
  // Stop raises haltCount: whatever was waiting here ends instead of going on (a prompt that was
  // about to be sent is not sent).
  let haltCount = 0;
  const pause = ms => {const at = haltCount;return new Promise((resolve,reject) => setTimeout(() => at === haltCount ? resolve() : reject(new Error('Stopped by you.')),ms));};
  // `stopReply`: a reply is being written (or its prompt just left), so ChatGPT's own Stop is
  // pressed, looked for over a few seconds as it appears a moment after the prompt goes.
  function halt(stopReply = false) {
    haltCount++;
    stopResponseWatch();
    if (!stopReply) return;
    const until = Date.now() + 2500;
    const press = () => {
      const button = pageRoots().flatMap(root => [...root.querySelectorAll(STOP_CONTROLS)]).find(el => visible(el) && !el.disabled);
      if (button) button.click();
      else if (Date.now() < until) setTimeout(press,250);
    };
    press();
  }
  const normalizeText = value => String(value || '').replace(/\s+/g,' ').trim();
  const composerValues = el => el.tagName === 'TEXTAREA' ? [el.value] : [el.innerText,el.textContent];
  const composerText = el => composerValues(el).find(value => editorCharacters(value)) || '';
  // Layout text can omit offscreen content or add line breaks. Compare the full
  // character sequence from both DOM representations, ignoring editor spacing
  // and zero-width placeholders, never just a prefix or the request marker.
  const editorCharacters = value => String(value || '').replace(/[\s\u200b\ufeff]+/g,'');
  const composerMatches = (el,body) => composerValues(el).some(value => editorCharacters(value) === editorCharacters(body));
  function findComposer(body) {
    const candidates = [...document.querySelectorAll('#prompt-textarea,textarea[data-id="root"],textarea[placeholder*="Message" i],[contenteditable="true"][role="textbox"],.ProseMirror[contenteditable="true"]')];
    const editors = candidates.map(el => el.tagName === 'TEXTAREA' || el.isContentEditable ? el : el.querySelector('[contenteditable="true"],textarea')).filter(el => visible(el) && !el.disabled && !el.readOnly);
    return (body && editors.find(el => composerMatches(el,body))) || editors[0];
  }
  function findSend(composer) {
    const root = composer.closest('form') || document;
    const selector = '#composer-submit-button,[data-testid="send-button"],[data-testid="composer-send-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i],button[aria-label="Send" i]';
    // The send control can sit outside the editor's form in the expanded composer.
    const candidates = [...root.querySelectorAll(selector),...(root === document ? [] : document.querySelectorAll(selector)),...root.querySelectorAll('button[type="submit"]')];
    return candidates.find(button => visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
  }
  const conversationPath = () => /^\/u?c\//.test(location.pathname) ? location.pathname : '';
  const nodeId = el => el && (el.getAttribute('data-message-id') || el.closest('[data-message-id]')?.getAttribute('data-message-id') || el.closest('[data-message-role]')?.id || el.closest('[data-accepted-prompt-id]')?.getAttribute('data-accepted-prompt-id') || el.closest('[data-dil-message-id]')?.getAttribute('data-dil-message-id')) || '';
  function rememberRequest(receipt, user) {
    return {...receipt,userMessageId:nodeId(user),conversationPath:conversationPath()};
  }
  // For typing a prompt without the window having the focus (see typePrompt in background.js):
  // the message box is emptied, focused inside the page and selected, so the text the extension
  // then types into this tab alone replaces it. Nothing is sent here.
  async function prepareInsert() {
    if (location.hostname !== 'chatgpt.com') throw new Error('The assigned ChatGPT tab is no longer on chatgpt.com.');
    if (generating()) throw new Error('ChatGPT is still responding. Wait before sending another prompt.');
    const composer = findComposer();
    if (!composer) throw new Error('ChatGPT composer not found: the ChatGPT page has not drawn its message box yet (busy or still loading).');
    composer.scrollIntoView({block:'center'});
    composer.focus();
    if (composer.tagName === 'TEXTAREA') composer.select();
    else {
      const selection = window.getSelection(), range = document.createRange();
      range.selectNodeContents(composer);selection.removeAllRanges();selection.addRange(range);
    }
    return {ready:true};
  }
  // options.confirm false: returns right after the click, without waiting for the page to show
  // the sent message. The background confirms it by ChatGPT's own request leaving the tab (a page
  // behind other windows draws nothing, so its sent message can take a long time to appear), and
  // asks confirmSend only when that request is not seen.
  async function send(prompt, previousReceipt, options = {}) {
    if (location.hostname !== 'chatgpt.com') throw new Error('Open and sign into ChatGPT first.');
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('The app returned an empty prompt. Check the collected JD and try again.');
    if (generating()) throw new Error('ChatGPT is still responding. Wait before sending another prompt.');
    // How long each part took, so a slow send shows where its time went.
    const began = Date.now(), phases = {};
    let composer;
    // With several jobs at once ChatGPT can take a while to draw its message box: it is given
    // 30 seconds. Only a page that shows ChatGPT's own Log in is called signed out.
    const readyUntil = Date.now() + 30000;
    do {composer = findComposer();if (composer) break;await pause(250);} while (Date.now() < readyUntil);
    phases.messageBox = Date.now() - began;
    if (!composer) {
      const signedOut = [...document.querySelectorAll('[data-testid="login-button"],[data-testid="signup-button"],a[href*="/auth/login"],button')]
        .some(el => visible(el) && (el.matches('[data-testid="login-button"],[data-testid="signup-button"],a[href*="/auth/login"]') || /^(?:log in|sign up for free|sign up)$/i.test((el.textContent || '').trim())));
      throw new Error(signedOut ? 'ChatGPT composer not found: ChatGPT is signed out. Sign in to ChatGPT, then retry.'
        : 'ChatGPT composer not found: the ChatGPT page has not drawn its message box yet (busy or still loading).');
    }
    let existing = editorCharacters(composerText(composer));
    const requestBody = marker => prompt + '\n\nRequest reference: ' + marker + '. Do not include this reference in your response.';
    // A failed insertion check used to lose the receipt. Recover only our exact
    // complete prompt so retrying can submit it without replacing another draft.
    const recoveredMarker = composerValues(composer).map(value => String(value || '').match(/Request reference: (RM-[\w-]+)\. Do not include this reference in your response\.\s*$/)?.[1]).find(Boolean);
    const marker = previousReceipt && composerMatches(composer,requestBody(previousReceipt.marker)) ? previousReceipt.marker : recoveredMarker;
    if (existing && (!marker || !composerMatches(composer,requestBody(marker)))) {
      // A leftover draft (ChatGPT restores one per conversation) would be sent along with the
      // prompt: clear it first.
      composer.focus();
      if (composer.tagName === 'TEXTAREA') {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(composer,'');
        composer.dispatchEvent(new Event('input',{bubbles:true}));
      } else {
        const selection = window.getSelection(), range = document.createRange();
        range.selectNodeContents(composer);selection.removeAllRanges();selection.addRange(range);
        document.execCommand('delete',false);
      }
      await pause(250);
      composer = findComposer() || composer;
      if (editorCharacters(composerText(composer))) throw new Error('ChatGPT has an unsent draft that could not be cleared. Clear it in the ChatGPT tab, then retry.');
      existing = 0;
    }
    const receipt = existing && previousReceipt?.marker === marker ? previousReceipt : {baseline:assistantMessages().length, previous:messageText(assistantMessages().at(-1)), marker:existing ? marker : 'RM-' + crypto.randomUUID(),sentAt:Date.now(),responseBaseline:responseSnapshot().signature};
    const body = prompt + '\n\nRequest reference: ' + receipt.marker + '. Do not include this reference in your response.';
    if (!existing) {
      composer.scrollIntoView({block:'center'});
      composer.focus();
      if (composer.tagName === 'TEXTAREA') {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(composer,body);
        composer.dispatchEvent(new Event('input',{bubbles:true}));
      } else {
        // Written at once, one paragraph per line: ChatGPT's editor reads it back as a single
        // change. Inserted as typed text, it took each line of a resume prompt as its own edit and
        // redrew after each, blocking the ChatGPT tab for about 30 seconds (12-10, every send:
        // "insert 29.4 s"). Taken only when ChatGPT enables its Send button for it - proof that its
        // editor holds the text, not only the page - otherwise the box is emptied and the prompt
        // typed in as before. Never pasted: ChatGPT turns long pastes into file attachments.
        const written = Date.now();
        const escape = text => text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        composer.innerHTML = body.split('\n').map(line => `<p>${line ? escape(line) : '<br>'}</p>`).join('');
        composer.dispatchEvent(new Event('input',{bubbles:true}));
        let taken = false;
        const takenUntil = Date.now() + 1500;
        do {
          await pause(50);
          composer = findComposer(body) || composer;
          taken = composerMatches(composer,body) && !!findSend(composer);
        } while (!taken && Date.now() < takenUntil);
        phases.method = taken ? 'written at once' : 'typed';
        phases.written = Date.now() - written;
        if (!taken) {
          // Everything in the box is selected and replaced by the prompt typed in: a native editing
          // command keeps the whole prompt inline and emits the editor's normal input transaction.
          composer = findComposer() || composer;
          composer.focus();
          const selection = window.getSelection(), range = document.createRange();
          range.selectNodeContents(composer);selection.removeAllRanges();selection.addRange(range);
          document.execCommand('insertText',false,body);
        }
      }
      const insertedUntil = Date.now() + 3000;
      do {
        await pause(100);
        composer = findComposer(body) || composer;
        if (composerMatches(composer,body)) break;
      } while (Date.now() < insertedUntil);
      if (!composerMatches(composer,body)) {
        if (normalizeText(composerText(composer))) throw new Error('ChatGPT contains a draft, but its full text could not be verified. Nothing was sent. Review the draft before retrying.');
        throw new Error('ChatGPT editor is empty after insertion. Finish any sign-in or verification, then retry.');
      }
    }
    phases.insert = Date.now() - began - phases.messageBox;
    let button;
    const sendUntil = Date.now() + 10000;
    do {button = findSend(composer);if (button) break;await pause(100);} while (Date.now() < sendUntil);
    if (button) button.click();
    else {
      composer.focus();
      composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));
    }
    phases.sendButton = Date.now() - began - phases.messageBox - phases.insert;
    if (options.confirm === false) return {...receipt,pendingConfirm:true,clickedSend:!!button,phases};
    return confirmSend(prompt,receipt,{fallbackAttempted:!button});
  }
  // Waits for the page to show the sent prompt (or ChatGPT at work on it), pressing Enter once if
  // the draft is still there unsent.
  async function confirmSend(prompt, given, {fallbackAttempted = false, waitMs = 15000, fallbackMs = 3000} = {}) {
    const {pendingConfirm, clickedSend, ...receipt} = given || {};
    const body = prompt + '\n\nRequest reference: ' + receipt.marker + '. Do not include this reference in your response.';
    const confirmUntil = Date.now() + waitMs;
    const fallbackAt = Date.now() + fallbackMs;
    do {
      // The extension saw the prompt's request leave this tab: nothing more to check or press.
      if (globalThis.ResumeApplyChat?.confirmedMarker === receipt.marker) return receipt;
      const user = userMessages().at(-1);
      if (requestText(user).includes(receipt.marker)) return rememberRequest(receipt,user);
      const current = findComposer(body);
      if (generating() && current && !normalizeText(composerText(current))) return rememberRequest(receipt,user);
      // Some composer versions ignore a programmatic button click while their
      // editor state settles. Submit through the editor's Enter handler once,
      // only while our complete draft is still present and generation is idle.
      if (!fallbackAttempted && Date.now() >= fallbackAt && !generating() && current && composerMatches(current,body)) {
        fallbackAttempted = true;
        current.focus();
        current.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));
      }
      await pause(100);
    } while (Date.now() < confirmUntil);
    return {...receipt,sendUnconfirmed:true};
  }
  function matchingRequest(receipt, expectedPrompt) {
    if (!receipt) return null;
    if (receipt.conversationPath && conversationPath() && receipt.conversationPath !== conversationPath()) return null;
    const user = userMessages().at(-1);
    if (!user) return null;
    if (receipt.userMessageId && nodeId(user) === receipt.userMessageId) return user;
    const raw = requestText(user);
    if (receipt.marker && raw.includes(receipt.marker)) return user;
    // Some ChatGPT renderers omit the appended reference. Match the complete known prompt, never a generic prefix.
    if (typeof expectedPrompt === 'string' && expectedPrompt.length >= 200) {
      const end = receipt.marker ? '\n\nRequest reference: '+receipt.marker+'. Do not include this reference in your response.' : '';
      const full = normalizeText(raw);
      if (full === normalizeText(expectedPrompt) || end && full === normalizeText(expectedPrompt+end)) return user;
    }
    return null;
  }
  function candidateResponse() {
    const user = userMessages().at(-1);
    const assistant = assistantMessages().filter(el => follows(user,el)).at(-1);
    const response = messageText(assistant);
    if (!assistant || !response.trim()) throw new Error('No completed response found in the assigned ChatGPT tab. Open its finished conversation and retry.');
    return response;
  }
  function responseState(receipt) {
    const composer=findComposer();
    return {...responseSnapshot(),generating:generating(),requestMatched:!!matchingRequest(receipt),
      draftPending:!!receipt?.marker && !!composer && composerValues(composer).some(value=>String(value || '').includes(receipt.marker))};
  }
  // ChatGPT's own failure in place of a reply ("Something went wrong while generating the
  // response", "Network error"), and the Retry button it offers with it.
  const ERROR_TEXT = /something went wrong|error (?:occurred|generating|while generating)|network error|request (?:timed out|failed)|conversation not found|unable to load|too many requests|hit your limit|reached (?:your|the) (?:limit|usage cap)/i;
  function chatError() {
    const user = userMessages().at(-1);
    if (!user) return null;
    const after = node => follows(user,node) && !userContent(node) && visible(node);
    const roots = pageRoots();
    const message = roots.flatMap(root => [...root.querySelectorAll('[class*="text-red" i],[class*="error" i],[role="alert"],[data-testid*="error" i]')])
      .filter(after).map(node => (node.innerText || '').replace(/\s+/g,' ').trim()).find(value => value && value.length < 400 && ERROR_TEXT.test(value));
    if (!message) return null;
    const retry = roots.flatMap(root => [...root.querySelectorAll('button,[role="button"]')]).filter(after)
      .find(button => !button.disabled && /^(?:retry|try again|regenerate)$/i.test((button.innerText || button.getAttribute('aria-label') || '').trim()));
    return {message, retry};
  }
  async function readCandidate() {
    if (generating()) throw new Error('ChatGPT is still generating. Wait, then read again.');
    const failed = chatError();
    if (failed) throw new Error(`ChatGPT showed an error instead of a reply: ${failed.message}`);
    const response = candidateResponse();
    await pause(350);
    if (generating() || candidateResponse() !== response) throw new Error('Response is still changing. Wait and read again.');
    return {response,url:location.href};
  }
  async function read(receipt, expectedPrompt) {
    if (!matchingRequest(receipt,expectedPrompt)) throw new Error('The response could not be matched automatically. Review it in the extension before exporting.');
    return (await readCandidate()).response;
  }
  // Why the reply on the page could not be tied to the job's own request, for the issue log.
  // Only facts about the page; never the request's or reply's text.
  function unmatchedReason(receipt, expectedPrompt) {
    if (!receipt) return 'no record of the request being sent';
    if (receipt.conversationPath && conversationPath() && receipt.conversationPath !== conversationPath()) return 'the tab shows a different conversation than the one the request was sent in';
    const user = userMessages().at(-1);
    if (!user) return 'no message of yours is shown on the page';
    const raw = requestText(user);
    const facts = [
      receipt.userMessageId ? `sent message id ${nodeId(user) ? 'differs from the one recorded at sending' : 'is not shown on the page'}` : 'no message id was recorded at sending',
      receipt.marker ? 'the request reference is not in the newest message shown' : 'no request reference was sent',
      `the newest message shown is ${raw.length} characters${typeof expectedPrompt === 'string' ? ` (the request was ${expectedPrompt.length})` : ''}`,
    ];
    return facts.join('; ');
  }
  async function readForReview(receipt, expectedPrompt) {
    const result = await readCandidate();
    const matched = !!matchingRequest(receipt,expectedPrompt);
    return {...result,matched,...(matched ? {} : {unmatchedReason:unmatchedReason(receipt,expectedPrompt)})};
  }
  function collectCodeBlocks() {
    if (generating()) throw new Error('ChatGPT is still generating. Wait, then read again.');
    const roots=pageRoots();
    const candidates=[],copyTargets=[],seen=new Set(),seenButtons=new Set();
    const selector='pre code,pre,.cm-editor,.cm-content,[data-language="json"],[data-lang="json"],[class*="language-json"],[data-testid*="code-block"],[class*="code-block"]';
    const user=userMessages().at(-1);
    const latestReply=assistantMessages().filter(node=>follows(user,node)).at(-1);
    if(latestReply) {
      for(const raw of [messageText(latestReply),latestReply.innerText,latestReply.textContent]) {
        const value=(raw || '').trim();
        if(value && value.length<=500000 && !seen.has(value)){seen.add(value);candidates.push(value);}
      }
      // The whole-message Copy action works for plain JSON too, without a code
      // fence or a "JSON" header. Keep it scoped to the latest reply's turn.
      const turn=latestReply.closest(turnSelector) || latestReply.closest('[data-message-author-role="assistant"],[data-turn="assistant"],[data-message-role="assistant"],[data-dil-response]') || latestReply;
      for(const button of turn.querySelectorAll('[data-testid="copy-turn-action-button"],button[aria-label="Copy" i],button[aria-label*="Copy response" i]'))if(!button.disabled && !userContent(button)) {
        seenButtons.add(button);const token=crypto.randomUUID();button.setAttribute('data-rm-copy-token',token);copyTargets.push(token);
      }
    }
    const blocks=roots.flatMap(root=>[...root.querySelectorAll(selector)]).filter(block=>!userContent(block) && follows(user,block));
    const codeRoot=block=>block.closest('[data-testid*="code-block"],[class*="code-block"]') || block.closest('.cm-editor') || block.closest('pre') || block;
    const newestRoot=blocks.length ? codeRoot(blocks.at(-1)) : null;
    // Do not silently fall back to an older resume when the newest editor is virtualized.
    for(const block of blocks.filter(block=>codeRoot(block)===newestRoot)) {
      const lines=[...block.querySelectorAll('.cm-line')];
      for(const raw of [lines.length ? lines.map(line=>line.textContent).join('\n') : '',block.innerText,block.textContent]) {
        const value=(raw || '').trim();
        if(value && value.length<=500000 && !seen.has(value)){seen.add(value);candidates.push(value);}
      }
      let container=block;
      for(let depth=0;container && depth<7;depth++,container=container.parentElement) {
        if(container===document.body || container===document.documentElement)break;
        const buttons=[...container.querySelectorAll('button,[role="button"]')].filter(button=>{
          const name=[button.getAttribute('aria-label'),button.getAttribute('title'),button.getAttribute('data-testid'),button.textContent].filter(Boolean).join(' ');
          return /copy|clipboard/i.test(name) || button.querySelector('svg.lucide-copy,svg.icon-copy,[data-icon="copy"]');
        });
        if(!buttons.length)continue;
        for(const button of buttons)if(!seenButtons.has(button) && !button.disabled){
          seenButtons.add(button);const token=crypto.randomUUID();button.setAttribute('data-rm-copy-token',token);copyTargets.push(token);
        }
        break;
      }
    }
    // Some editors live in an iframe; their parent JSON header and Copy control remain accessible.
    for(const root of roots)for(const button of root.querySelectorAll('button,[role="button"]')) {
      if(userContent(button) || !follows(user,button) || seenButtons.has(button) || button.disabled)continue;
      const name=[button.getAttribute('aria-label'),button.getAttribute('title'),button.getAttribute('data-testid'),button.textContent].filter(Boolean).join(' ');
      if(!/copy|clipboard/i.test(name))continue;
      let container=button.parentElement, isJson=/copy.*code/i.test(name);
      for(let depth=0;container && depth<3;depth++,container=container.parentElement)if(/\bjson\b/i.test(container.textContent || ''))isJson=true;
      if(isJson && (!newestRoot || button.closest('[data-testid*="code-block"],[class*="code-block"]')?.contains(newestRoot) || newestRoot.contains(button))){seenButtons.add(button);const token=crypto.randomUUID();button.setAttribute('data-rm-copy-token',token);copyTargets.push(token);}
    }
    return {candidates:candidates.slice(-20).reverse(),copyTargets:copyTargets.reverse().slice(0,5),url:location.href,title:document.title,replyCount:assistantMessages().length};
  }
  let responseWatch=null;
  // How long the reply must stay unchanged, after ChatGPT stops generating, before it is read.
  const QUIET_MS=400;
  // While a reply is awaited, the extension's worker (never slowed) asks for a check this often.
  // The extension is told when ChatGPT finishes a reply (its stream closes: see chatStreamEnded in
  // background.js) and checks then. These checks are only the fallback, should that signal not come.
  const POLL_MS=10000;
  function checkResponse() {
    if(responseWatch)responseWatch.check();
    return {watching:!!responseWatch};
  }
  function stopResponseWatch() {
    if(!responseWatch)return;
    responseWatch.observer.disconnect();clearTimeout(responseWatch.pending);clearInterval(responseWatch.interval);clearTimeout(responseWatch.timeout);responseWatch=null;
  }
  function watchResponse({id,kind,receipt}) {
    if(responseWatch?.receipt.marker===receipt.marker)return {watching:true};
    stopResponseWatch();
    const initial=responseSnapshot();
    const watch={id,kind,receipt,signature:initial.signature,changedAt:Date.now(),startedAt:Date.now(),notifying:false,laterAt:0};
    // The ChatGPT tab is usually a background tab, where Chrome slows its timers to as little as
    // once a minute. The extension's worker is not slowed, so it is asked to check again.
    function later(ms) {
      const at=Date.now()+ms;
      if(watch.laterAt>Date.now() && watch.laterAt<=at)return;
      watch.laterAt=at;
      chrome.runtime.sendMessage({event:'chat-check-later',delay:ms}).catch(()=>{});
    }
    async function check() {
      if(responseWatch!==watch || watch.notifying)return;
      // Three things ask for checks (page changes, a timer, the extension's worker): at most
      // one runs each 400 ms, and one asked for sooner is put off to then.
      const since=Date.now()-(watch.ranAt || 0);
      if(since<400){later(450-since);return;}
      watch.ranAt=Date.now();
      // The extension reloaded (an update, or its reload button): this copy can no longer reach
      // it, and sending would only throw "Extension context invalidated". It stops; the
      // extension's heartbeat starts a new watch in a fresh copy.
      if(!alive()){stopResponseWatch();return;}
      // Keep the worker's checks coming until the reply is collected: in a background tab this
      // page's own timer can fire as rarely as once a minute.
      later(POLL_MS);
      const snapshot=responseSnapshot();
      if(snapshot.signature!==watch.signature){watch.signature=snapshot.signature;watch.changedAt=Date.now();}
      if(generating() || !snapshot.present){fromConversation();return;}
      const quietFor=Date.now()-watch.changedAt;
      // ChatGPT's own error: press its Retry, twice at most, then hand the job back.
      const failed=chatError();
      if(failed) {
        if(quietFor<QUIET_MS)return later(QUIET_MS-quietFor+50);
        if(failed.retry && (watch.retries || 0)<2){watch.retries=(watch.retries || 0)+1;failed.retry.click();watch.changedAt=Date.now();return;}
        watch.notifying=true;
        chrome.runtime.sendMessage({event:'chat-response-error',id,kind,marker:receipt.marker,text:failed.message.slice(0,300)}).catch(()=>{});
        stopResponseWatch();return;
      }
      if(!snapshot.present)return;
      if(quietFor<QUIET_MS)return later(QUIET_MS-quietFor+50);
      if(!snapshot.afterUser && (!receipt.responseBaseline || snapshot.signature===receipt.responseBaseline))return;
      if(!matchingRequest(receipt) && (!receipt.responseBaseline || snapshot.signature===receipt.responseBaseline))return;
      watch.notifying=true;
      try {
        const result=await chrome.runtime.sendMessage({event:'chat-response-ready',id,kind,marker:receipt.marker});
        if(responseWatch===watch && (result?.collected || result?.stop))stopResponseWatch();
        else if(responseWatch===watch){watch.notifying=false;later(1000);}
      }catch(_){}finally{if(responseWatch===watch)watch.notifying=false;}
    }
    // The page shows no finished reply: ask the conversation itself, every few seconds, since a
    // window that is not shown may never draw it. A finished reply there is collected as usual.
    async function fromConversation() {
      if(watch.asking || Date.now()-watch.startedAt<8000 || Date.now()-(watch.askedAt || 0)<4000)return;
      watch.asking=true;watch.askedAt=Date.now();
      try {
        const reply=await conversationReply(receipt.marker);
        if(responseWatch!==watch || reply.state!=='finished' || !reply.matched || watch.notifying)return;
        watch.notifying=true;
        try {
          const result=await chrome.runtime.sendMessage({event:'chat-response-ready',id,kind,marker:receipt.marker});
          if(responseWatch===watch && (result?.collected || result?.stop))stopResponseWatch();
        }finally{if(responseWatch===watch)watch.notifying=false;}
      }catch(_){}finally{watch.asking=false;}
    }
    watch.check=check;
    // Attributes too: the Stop button turning back into Send is often only an attribute change.
    // While ChatGPT writes, the page changes with every word: hundreds of times a second. Each
    // check reads the whole reply, so changes are gathered and checked at most every 250 ms.
    // No watching of every change on the page while ChatGPT writes: that kept several ChatGPT tabs
    // busy. The finished reply is signalled instead (chatStreamEnded), with a slow check behind it.
    watch.observer={disconnect(){}};
    watch.interval=setInterval(check,POLL_MS);
    later(POLL_MS);
    watch.timeout=setTimeout(()=>{if(responseWatch===watch){chrome.runtime.sendMessage({event:'chat-response-timeout',id,kind,marker:receipt.marker}).catch(()=>{});stopResponseWatch();}},20*60*1000);
    responseWatch=watch;return {watching:true};
  }
  // ---------- Deleting the job's own conversation ----------
  // ChatGPT ids a conversation with a UUID, in the tab's /c/<id> path. Accepts that path, a
  // full conversation URL, or the bare id, and nothing else: anything unrecognised deletes
  // nothing rather than guessing.
  const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function conversationId(value) {
    const raw = String(value || '').trim();
    const found = (raw.match(/\/u?c\/([^/?#]+)/) || raw.match(/^([^/?#]+)$/) || [])[1] || '';
    return CONVERSATION_ID.test(found) ? found.toLowerCase() : '';
  }
  async function accessToken() {
    const res = await fetch('/api/auth/session', {credentials:'include', headers:{accept:'application/json'}});
    if (!res.ok) throw new Error(`ChatGPT would not confirm the signed-in account (${res.status}).`);
    const token = (await res.json().catch(() => null))?.accessToken;
    if (!token) throw new Error('No signed-in ChatGPT account in this tab.');
    return token;
  }
  // The same request ChatGPT's own Delete button sends: the conversation leaves the account's
  // history. It is not an archive and cannot be undone from the app.
  async function apiDelete(id) {
    const res = await fetch(`/backend-api/conversation/${id}`, {method:'PATCH', credentials:'include',
      headers:{'Content-Type':'application/json', authorization:`Bearer ${await accessToken()}`},
      body:JSON.stringify({is_visible:false})});
    if (!res.ok) throw new Error(`ChatGPT refused to delete the conversation (${res.status}).`);
    if ((await res.json().catch(() => ({})))?.success === false) throw new Error('ChatGPT refused to delete the conversation.');
  }
  // ChatGPT's newest reply read from the conversation itself rather than from the page. ChatGPT
  // does not draw a conversation in a window that is minimized or never shown: the page can
  // hold no messages at all while the reply is long finished, and a job waited there until
  // someone opened its window. The same signed-in request ChatGPT's own page makes to load a
  // conversation. Only a reply to the job's own request (its reference in the message) counts.
  let tokenCache = null;
  async function bearer() {
    if (!tokenCache || Date.now() - tokenCache.at > 5 * 60 * 1000) tokenCache = {token:await accessToken(), at:Date.now()};
    return tokenCache.token;
  }
  async function conversationReply(marker) {
    if (location.hostname !== 'chatgpt.com') throw new Error('The assigned ChatGPT tab is no longer on chatgpt.com.');
    const id = conversationId(location.pathname);
    if (!id) return {state:'none'};
    let res = await fetch(`/backend-api/conversation/${id}`, {credentials:'include', headers:{accept:'application/json', authorization:`Bearer ${await bearer()}`}});
    if (res.status === 401 || res.status === 403) {tokenCache = null;res = await fetch(`/backend-api/conversation/${id}`, {credentials:'include', headers:{accept:'application/json', authorization:`Bearer ${await bearer()}`}});}
    if (!res.ok) throw new Error(`ChatGPT would not return the conversation (${res.status}).`);
    const data = await res.json();
    const chain = [];
    for (let node = data?.current_node, guard = 0; node && data.mapping?.[node] && guard < 10000; node = data.mapping[node].parent, guard++) if (data.mapping[node].message) chain.unshift(data.mapping[node].message);
    const textOf = message => (message?.content?.parts || []).filter(part => typeof part === 'string').join('\n').trim();
    let userAt = -1;
    for (let index = chain.length - 1; index >= 0; index--) if (chain[index].author?.role === 'user') {userAt = index;break;}
    if (userAt < 0) return {state:'none'};
    const matched = !!marker && textOf(chain[userAt]).includes(marker);
    const replies = chain.slice(userAt + 1).filter(message => message.author?.role === 'assistant' && message.content?.content_type === 'text' && (message.recipient || 'all') === 'all' && textOf(message));
    const reply = replies.at(-1);
    if (!reply) return {state:'pending', matched};
    const finished = chain.at(-1) === reply && reply.status === 'finished_successfully' && reply.end_turn !== false;
    return {state:finished ? 'finished' : 'pending', matched, text:textOf(reply), url:location.href};
  }
  const press = node => {
    node.scrollIntoView({block:'center'});
    for (const type of ['pointerover','pointerdown','pointerup']) node.dispatchEvent(new PointerEvent(type,{bubbles:true}));
    node.click();
  };
  const labelOf = node => [node.getAttribute('aria-label'),node.getAttribute('title'),node.getAttribute('data-testid'),node.textContent].filter(Boolean).join(' ');
  const sidebarLink = id => [...document.querySelectorAll(`a[href="/c/${id}"],a[href$="/c/${id}"]`)].find(visible);
  // The sidebar route, for when the request above is blocked. Every step starts from this one
  // conversation's own row, so another chat is never the one deleted.
  async function menuDelete(id) {
    const link = sidebarLink(id);
    if (!link) return false;
    const row = link.closest('li,[data-testid^="history-item"]') || link.parentElement;
    const options = [...row.querySelectorAll('button,[role="button"]')].find(button => /option|more|menu|ellips/i.test(labelOf(button)));
    if (!options) return false;
    press(options);
    let item;
    for (let attempt = 0; attempt < 20 && !item; attempt++) {
      await pause(100);
      item = queryAll('[role="menuitem"],[role="option"],button').filter(visible)
        .find(node => /^delete(\s+(chat|conversation))?$/i.test((node.innerText || node.textContent || '').trim()));
    }
    if (!item) {document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return false;}
    press(item);
    // The confirmation dialog, whose own Delete finishes it.
    for (let attempt = 0; attempt < 20; attempt++) {
      await pause(100);
      const dialog = queryAll('[role="dialog"],[role="alertdialog"]').filter(visible).at(-1);
      const confirm = dialog && [...dialog.querySelectorAll('button,[role="button"]')].filter(visible)
        .find(button => /^delete(\s+(chat|conversation))?$/i.test((button.innerText || button.textContent || '').trim()));
      if (confirm) {press(confirm);break;}
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      await pause(100);
      if (!sidebarLink(id)) return true;
    }
    return false;
  }
  async function deleteConversation(target) {
    if (location.hostname !== 'chatgpt.com') throw new Error('The assigned ChatGPT tab is no longer on chatgpt.com.');
    const id = conversationId(target);
    if (!id) throw new Error('No ChatGPT conversation was recorded for this job, so nothing was deleted.');
    try {
      await apiDelete(id);
      return {deleted:true,how:'request',id};
    } catch (error) {
      if (await menuDelete(id).catch(() => false)) return {deleted:true,how:'sidebar',id};
      throw error;
    }
  }
  // ChatGPT's newest reply as plain text, read on its own: found by the plainest markers there
  // are and never from your own messages (the resume prompt quotes example error lines). Used to
  // notice a refusal even when the reply watch above does not report it, and to say on the card
  // what is on screen when a reply sits uncollected.
  function lastReply() {
    const mine = node => !!node.closest('[data-message-author-role="user"],[data-turn="user"],[data-message-role="user"],[data-user-message-bubble],#prompt-textarea,[contenteditable="true"],textarea,form');
    const users = [...document.querySelectorAll('[data-message-author-role="user"],[data-turn="user"],[data-message-role="user"],[data-user-message-bubble]')];
    const user = users.at(-1);
    const after = node => !user || !!(user.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    const newest = selector => [...document.querySelectorAll(selector)].filter(node => !mine(node) && after(node)).at(-1);
    const node = newest('[data-message-author-role="assistant"]') || newest('[data-turn="assistant"]') || newest('[data-message-role="assistant"]') || newest('[data-dil-response]') || newest('.markdown,[class*="markdown"]');
    const text = node ? (node.innerText || node.textContent || '').trim() : '';
    // What makes the page look busy, named on the card when a reply sits uncollected.
    const busy = [...document.querySelectorAll(STOP_CONTROLS)].filter(visible).map(el => `stop control ${el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.id || el.tagName}`);
    const reply = assistantMessages().at(-1);
    const marker = reply?.querySelector('.result-streaming,[data-is-streaming="true"],[class*="streaming-animation"]');
    if (marker) busy.push(`streaming marker ${String(marker.className || marker.getAttribute('data-is-streaming') || '').slice(0,60)}`);
    return {generating:generating(), busy:busy.join(', '), visibility:document.visibilityState, text:text.slice(0, 20000), length:text.length, users:users.length,
      found:node ? (node.matches('[data-message-author-role="assistant"]') ? 'author' : node.matches('[data-turn="assistant"]') ? 'turn' : node.matches('[data-message-role="assistant"]') ? 'role' : node.matches('[data-dil-response]') ? 'response' : 'markdown') : '', url:location.pathname};
  }
  globalThis.ResumeApplyChat = {version,alive,halt,send,confirmSend,prepareInsert,read,readForReview,readCandidate,collectCodeBlocks,watchResponse,stopResponseWatch,checkResponse,responseState,deleteConversation,lastReply,conversationReply};
})();
