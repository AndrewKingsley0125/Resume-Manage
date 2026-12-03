const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../chrome-extension/chatgpt-tools.js'),'utf8');

function editor({draft='',sendButton=false,ignoreClick=false,renderText=value=>value,storedText=value=>value,withResponse=false}={}) {
  let time=0, pasted='', commands=0, clicks=0, enters=0, user=null,interval;
  const notifications=[],checksRequested=[];
  const assistant={textContent:'Old answer Copy',innerText:'Old answer Copy',contains:()=>false,querySelector:()=>null,querySelectorAll:()=>[],getRootNode:()=>({nodeType:9}),closest(selector){return selector.startsWith('[data-message-author-role="user"]')?null:this;}};
  const copy={textContent:'Copy',closest:selector=>selector.startsWith('[data-message-author-role="user"]')?null:assistant};
  function submit(){user={textContent:composer.textContent || composer.innerText,getAttribute:()=>null,closest:()=>null,compareDocumentPosition:()=>4};composer.innerText='';composer.textContent='';}
  const button={getClientRects:()=>[{}],getAttribute:()=>null,click(){clicks++;if(!ignoreClick)submit();}};
  const form={querySelectorAll:()=>[]};
  const composer={tagName:'DIV',isContentEditable:true,innerText:renderText(draft),textContent:storedText(draft),
    getClientRects:()=>[{}],scrollIntoView(){},focus(){},closest:()=>form,
    dispatchEvent(event){if(event.type==='keydown' && event.key==='Enter'){enters++;submit();}if(event.type==='paste'){pasted=event.clipboardData.text;throw new Error('Paste would create an attachment');}}};
  const context=vm.createContext({
    location:{hostname:'chatgpt.com',pathname:'/'},crypto:{randomUUID:()=> 'test'},
    Date:{now:()=>time},setTimeout(fn,ms){time+=ms;fn();},
    setInterval(fn){interval=fn;},clearInterval(){},clearTimeout(){},
    MutationObserver:class {observe(){} disconnect(){}},Node:{DOCUMENT_POSITION_FOLLOWING:4},
    // Requests for a later check (the worker keeps background tabs checking) are not reports.
    chrome:{runtime:{id:"test",async sendMessage(message){if(message.event==='chat-check-later')checksRequested.push(message);else notifications.push(message);return {collected:true};}}},
    Event:class {constructor(type){this.type=type;}},
    KeyboardEvent:class {constructor(type,options){this.type=type;Object.assign(this,options);}},
    ClipboardEvent:class {constructor(type,options){this.type=type;Object.assign(this,options);}},
    DataTransfer:class {setData(type,text){this.text=text;}},
    window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},
    document:{querySelectorAll(selector){
      if(selector.includes('#prompt-textarea,'))return [composer];
      if(selector==='[data-message-author-role="user"],[data-turn="user"],[data-message-role="user"],[data-user-message-bubble]')return user?[user]:[];
      if(withResponse && selector==='[data-message-author-role="assistant"],[data-turn="assistant"],[data-message-role="assistant"],[data-dil-response]')return [assistant];
      if(withResponse && selector.includes(',pre,'))return selector.includes('button[aria-label*="Copy code"')?[assistant,copy]:[assistant];
      if(selector.includes('[data-testid="send-button"]'))return sendButton?[button]:[];
      return [];
    },
      createRange:()=>({selectNodeContents(){}}),
      execCommand(command,ui,body){commands++;const value=command==='delete'?'':body;composer.innerText=renderText(value);composer.textContent=storedText(value);return true;}}
  });
  vm.runInContext(source,context);
  return {send:context.ResumeApplyChat.send,watch:context.ResumeApplyChat.watchResponse,state:context.ResumeApplyChat.responseState,composer,assistant,notifications,checksRequested,
    async tick(){time+=2000;await interval();},
    get pasted(){return pasted;},get commands(){return commands;},get clicks(){return clicks;},get enters(){return enters;},get user(){return user;}};
}

test('ChatGPT inserts multiline prompts as raw text without a paste event',async()=>{
  const chat=editor();
  const receipt=await chat.send('First line\n\nSecond line');
  assert.equal(receipt.manualSend,undefined);
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.equal(chat.pasted,'');
  assert.ok(chat.user.textContent.includes('Request reference: RM-test'));
  assert.equal(chat.enters,1);
  assert.equal(chat.commands,1);
});

test('ChatGPT sends a long raw master prompt using a send control outside the form',async()=>{
  const chat=editor({sendButton:true});
  const prompt='# MASTER PROMPT\n'+ 'Instructions\n'.repeat(5000);
  const receipt=await chat.send(prompt);
  assert.equal(receipt.manualSend,undefined);
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.equal(chat.commands,1);
  assert.equal(chat.clicks,1);
  assert.equal(chat.enters,0);
  assert.equal(chat.pasted,'');
  assert.equal(chat.user.textContent,prompt+'\n\nRequest reference: RM-test. Do not include this reference in your response.');
  assert.equal(chat.composer.innerText,'');
});

test('ChatGPT automatically submits through Enter if its send button ignores the click',async()=>{
  const chat=editor({sendButton:true,ignoreClick:true});
  const receipt=await chat.send('Run this prompt');
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.equal(chat.clicks,1);
  assert.equal(chat.enters,1);
  assert.equal(chat.composer.innerText,'');
});

test('ChatGPT clears a leftover draft before sending, so only the prompt is sent',async()=>{
  const chat=editor({draft:'My unfinished message',sendButton:true});
  const receipt=await chat.send('Question prompt');
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.ok(chat.user.textContent.startsWith('Question prompt'));
  assert.ok(!chat.user.textContent.includes('My unfinished message'));
  assert.equal(chat.pasted,'');
});

test('ChatGPT verifies the complete DOM text when displayed text is truncated',async()=>{
  const chat=editor({sendButton:true,renderText:value=>value.slice(0,30)});
  const prompt='Full prompt\n'+ 'Additional instructions\n'.repeat(1000);
  const receipt=await chat.send(prompt);
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.equal(chat.clicks,1);
  assert.ok(chat.user.textContent.startsWith(prompt));
});

test('ChatGPT tolerates editor spacing and zero-width placeholders',async()=>{
  const chat=editor({sendButton:true,renderText:value=>value.replace(/\s/g,'')+'\u200b',storedText:value=>value.replace(/\s/g,'')+'\u200b'});
  // Confirmation uses the unchanged marker, even when editor spacing differs.
  assert.equal((await chat.send('Full prompt\n\nwith paragraphs')).sendUnconfirmed,undefined);
  assert.equal(chat.clicks,1);
});

test('ChatGPT recovers its exact draft after an earlier failed insertion check',async()=>{
  const draft='My prompt\n\nRequest reference: RM-recovered. Do not include this reference in your response.';
  const chat=editor({draft,sendButton:true,renderText:value=>value.slice(0,20)});
  const receipt=await chat.send('My prompt');
  assert.equal(receipt.marker,'RM-recovered');
  assert.equal(receipt.sendUnconfirmed,undefined);
  assert.equal(chat.commands,0);
  assert.equal(chat.clicks,1);
});

test('ChatGPT never sends partial prompt content even if its marker is present',async()=>{
  const chat=editor({sendButton:true,renderText:value=>value.replace('REQUIRED MIDDLE',''),storedText:value=>value.replace('REQUIRED MIDDLE','')});
  await assert.rejects(chat.send('Start REQUIRED MIDDLE end'),/full text could not be verified/);
  assert.equal(chat.clicks,0);
  assert.equal(chat.enters,0);
});

test('completion monitoring detects changed text in reused turns despite an unchanged Copy label',async()=>{
  const chat=editor({sendButton:true,withResponse:true});
  const receipt=await chat.send('New question');
  chat.user.textContent='Collapsed request preview';
  chat.assistant.textContent='New answer Copy';
  chat.assistant.innerText='New answer Copy';
  chat.watch({id:'job',kind:'answers',receipt});
  await chat.tick();
  assert.equal(chat.notifications.length,1);
  assert.equal(chat.notifications[0].event,'chat-response-ready');
  assert.equal(chat.notifications[0].marker,receipt.marker);
});

test('completion monitoring leaves an unchanged old response uncollected',async()=>{
  const chat=editor({sendButton:true,withResponse:true});
  const receipt=await chat.send('New question');
  chat.user.textContent='Collapsed request preview';
  chat.watch({id:'job',kind:'answers',receipt});
  await chat.tick();
  assert.equal(chat.notifications.length,0);
  // It keeps asking the worker to check again, so a background tab is not left waiting.
  assert.ok(chat.checksRequested.length>=1);
});

test('polling can distinguish an unsent request from a submitted request',async()=>{
  const draft='Question prompt\n\nRequest reference: RM-pending. Do not include this reference in your response.';
  const chat=editor({draft,sendButton:true});
  assert.equal(chat.state({marker:'RM-pending'}).draftPending,true);
  assert.equal(chat.state({marker:'RM-pending'}).requestMatched,false);
  const receipt=await chat.send('Question prompt');
  assert.equal(chat.state(receipt).draftPending,false);
  assert.equal(chat.state(receipt).requestMatched,true);
});

test('a reply that is only a thinking status counts as still generating',()=>{
  const chat=editor({withResponse:true});
  for(const status of ['Thinking','Thought for 12s','ChatGPT said: Searching the web']) {
    chat.assistant.innerText=chat.assistant.textContent=status;
    assert.equal(chat.state().generating,true,status);
  }
  chat.assistant.innerText=chat.assistant.textContent='Thought for 12s {"company":"Acme","title":"Engineer"}';
  assert.equal(chat.state().generating,false,'a reply with JSON has finished');
  chat.assistant.innerText=chat.assistant.textContent='Looking at this role, here is the resume.';
  assert.equal(chat.state().generating,false);
});

// ---------- Deleting the job's own conversation ----------
const CONVERSATION = '11111111-2222-3333-4444-555555555555';
function chatTab({patchStatus = 200, patchBody = {success:true}, sessionBody = {accessToken:'tok'}, sidebar = true} = {}) {
  const requests = [], clicked = [];
  const page = {menuOpen:false, dialogOpen:false, deleted:false};
  const node = (extra = {}) => ({getClientRects:() => [{}], scrollIntoView(){}, dispatchEvent(){}, click(){}, getAttribute:() => null,
    textContent:'', innerText:'', querySelectorAll:() => [], closest:() => null, ...extra});
  const confirmButton = node({innerText:'Delete', click(){clicked.push('confirm');page.deleted = true;page.dialogOpen = false;}});
  const dialog = node({querySelectorAll:() => [confirmButton]});
  const item = node({innerText:'Delete', click(){clicked.push('menuitem');page.menuOpen = false;page.dialogOpen = true;}});
  const options = node({getAttribute:name => name === 'aria-label' ? 'Open conversation options' : null,
    click(){clicked.push('options');page.menuOpen = true;}});
  const row = node({querySelectorAll:() => [options]});
  const link = node({closest:() => row});
  const context = vm.createContext({
    location:{hostname:'chatgpt.com', pathname:`/c/${CONVERSATION}`},
    setTimeout(fn){fn();}, setInterval(){}, clearInterval(){}, clearTimeout(){},
    crypto:{randomUUID:() => 'test'}, MutationObserver:class {observe(){} disconnect(){}},
    Node:{DOCUMENT_POSITION_FOLLOWING:4}, chrome:{runtime:{sendMessage:async () => ({})}},
    PointerEvent:class {constructor(type){this.type = type;}}, KeyboardEvent:class {constructor(type){this.type = type;}},
    async fetch(url, options = {}) {
      requests.push({url, method:options.method || 'GET', headers:options.headers || {}, body:options.body});
      if (url === '/api/auth/session') return {ok:!!sessionBody, status:sessionBody ? 200 : 401, json:async () => sessionBody};
      return {ok:patchStatus < 400, status:patchStatus, json:async () => patchBody};
    },
    document:{querySelectorAll(selector) {
      if (selector.startsWith('a[href="/c/')) return sidebar && !page.deleted ? [link] : [];
      if (selector === '[role="menuitem"],[role="option"],button') return page.menuOpen ? [item] : [];
      if (selector === '[role="dialog"],[role="alertdialog"]') return page.dialogOpen ? [dialog] : [];
      return [];
    }, body:{dispatchEvent(){}}}
  });
  vm.runInContext(source,context);
  return {deleteConversation:context.ResumeApplyChat.deleteConversation, requests, clicked};
}

test("the finished job's conversation is deleted with ChatGPT's own request, for that id alone",async()=>{
  const tab = chatTab();
  // The result crosses out of the page's own realm, so its fields are checked one by one.
  const result = await tab.deleteConversation(`/c/${CONVERSATION}`);
  assert.equal(result.deleted,true);assert.equal(result.how,'request');assert.equal(result.id,CONVERSATION);
  const patch = tab.requests.find(request => request.method === 'PATCH');
  assert.equal(patch.url,`/backend-api/conversation/${CONVERSATION}`);
  assert.equal(patch.headers.authorization,'Bearer tok');
  assert.deepEqual(JSON.parse(patch.body),{is_visible:false});
  // Nothing was clicked: the sidebar route is only for when the request fails.
  assert.deepEqual(tab.clicked,[]);
});

test('nothing is deleted when the job recorded no conversation of its own',async()=>{
  for (const target of ['','https://chatgpt.com/','/c/not-a-conversation',undefined]) {
    const tab = chatTab();
    await assert.rejects(tab.deleteConversation(target),/No ChatGPT conversation was recorded/);
    assert.deepEqual(tab.requests,[],String(target));
    assert.deepEqual(tab.clicked,[]);
  }
});

test("a refused request falls back to that conversation's own Delete in the sidebar",async()=>{
  const tab = chatTab({patchStatus:403});
  const result = await tab.deleteConversation(CONVERSATION);
  assert.equal(result.deleted,true);assert.equal(result.how,'sidebar');assert.equal(result.id,CONVERSATION);
  assert.deepEqual(tab.clicked,['options','menuitem','confirm']);
});

test('a conversation that neither route could delete is reported, not reported as deleted',async()=>{
  const tab = chatTab({patchStatus:500, sidebar:false});
  await assert.rejects(tab.deleteConversation(CONVERSATION),/refused to delete the conversation \(500\)/);
  assert.deepEqual(tab.clicked,[]);
});

test('a conversation is not called deleted while it is still signed out',async()=>{
  const tab = chatTab({sessionBody:null, sidebar:false});
  await assert.rejects(tab.deleteConversation(CONVERSATION),/would not confirm the signed-in account/);
});
