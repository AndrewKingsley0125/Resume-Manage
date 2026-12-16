// Runs isolated, invisible Electron windows against local fixtures; no real accounts or job sites.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
if (!process.versions.electron) {
  const {spawnSync} = require('node:child_process');
  const env = {...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [__filename], {env, stdio:'inherit', windowsHide:true});
  process.exit(result.status || (result.error ? 1 : 0));
}
const {app,BrowserWindow,ipcMain,session} = require('electron');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'resume-extension-ui-'));
app.setPath('userData',temp);
let windows = [];
const chatFixture = `<!doctype html><html><body><div id="messages"></div><textarea id="prompt-textarea"></textarea><button data-testid="send-button">Send</button>
<script>document.querySelector('button').onclick=()=>{const input=document.querySelector('textarea');const user=document.createElement('div');user.dataset.messageAuthorRole='user';user.textContent=input.value;const assistant=document.createElement('div');assistant.dataset.messageAuthorRole='assistant';const code=document.createElement('pre');code.textContent='{"answers":[{"id":"why","answer":"Meaningful example."}]}';assistant.append(code);document.querySelector('#messages').append(user,assistant);input.value='';};</script></body></html>`;
const fixture = `<!doctype html><html><head><title>Engineer at Acme</title></head><body>
<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer","hiringOrganization":{"name":"Acme"},"description":"<p>Build reliable systems.</p>"}</script>
<main><form><label for="name">First name</label><input id="name" name="firstName"><label for="email">Email</label><input id="email" type="email">
<label for="why">Why our company?</label><textarea id="why"></textarea>
<label for="gender">Gender</label><select id="gender"><option value="">Choose</option><option value="woman">Woman</option><option value="man">Man</option></select>
<label for="custom-country">Country</label><input id="custom-country" role="combobox" aria-controls="country-options"><div id="country-options" role="listbox" hidden><div role="option">United States of America</div><div role="option">Canada</div></div>
<label for="custom-skills">Skills</label><input id="custom-skills" role="combobox" aria-controls="skill-options"><div id="skill-options" role="listbox" aria-multiselectable="true" hidden><div role="option">JavaScript</div><div role="option">Python</div></div>
<fieldset><legend>Need sponsorship?</legend><label><input type="radio" name="sponsor" value="yes">Yes</label><label><input type="radio" name="sponsor" value="no">No</label></fieldset>
<fieldset><legend>Are you subject to restrictive covenants or similar agreements?</legend><label><input type="radio" name="covenants" value="yes">Yes</label><label><input type="radio" name="covenants" value="no">No</label></fieldset>
<label><input type="checkbox" id="consent">I agree to the terms</label><label for="resume">Resume</label><input id="resume" type="file">
<button id="submit" type="submit">Submit application</button></form></main>
<script>window.submitted=false;document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();window.submitted=true;});</script>
</body></html>`;
async function windowFor(options = {}) {
  const win = new BrowserWindow({show:false,width:1200,height:900,webPreferences:{sandbox:true,contextIsolation:true,...options}});windows.push(win);return win;
}
async function wait(win, expression) {
  return win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{let count=0;const t=setInterval(()=>{if(${expression}){clearInterval(t);resolve(true);}else if(count++>100){clearInterval(t);reject(new Error('Condition timed out: '+${JSON.stringify(expression)}));}},50);})`);
}
app.whenReady().then(async () => {
  try {
    const panelJob = {id:'fixture',url:'https://jobs.example.test/job',status:'questions-scanned',company:'Acme',title:'Engineer',jd:'Build systems',profile:{applicationDetails:{gender:'Man',answerPrompt:'Two sentences.'}}};
    const panelRun = {fields:[{id:'why',frameId:0,label:'Why our company?',type:'textarea',options:[]}],answers:[{id:'why',answer:'Meaningful impact.'}]};
    const panelStub = `<script>globalThis.fixtureCommands=[];globalThis.fixtureRun=${JSON.stringify(panelRun)};globalThis.fixturePollResult=null;globalThis.panelListeners=[];globalThis.chrome={runtime:{onMessage:{addListener:listener=>panelListeners.push(listener)},sendMessage:async m=>{fixtureCommands.push(m);if(m.action==='state')return {ok:true,client:{name:'Fixture'},jobs:[${JSON.stringify(panelJob)}],runs:{}};if(m.action==='detail')return {ok:true,job:${JSON.stringify(panelJob)},run:fixtureRun};if(m.action==='pollAnswers'){if(fixturePollResult){fixtureRun=fixturePollResult;fixturePollResult=null;}return {ok:true,run:fixtureRun};}return {ok:true,message:'Step done'};}},permissions:{request:async()=>true}};</script>`;
    await session.defaultSession.protocol.handle('https', request => {
      const url = new URL(request.url);
      if(url.hostname==='extension.fixture') {
        const file = url.pathname.slice(1) || 'panel.html';
        if(!['panel.html','panel.js','panel.css','tailwind.css'].includes(file))return new Response('',{status:404});
        let content = fs.readFileSync(path.join(root,'chrome-extension',file),'utf8');
        if(file==='panel.html')content=content.replace('<head>','<head>'+panelStub);
        return new Response(content,{headers:{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'}});
      }
      return new Response(url.hostname==='chatgpt.com'?chatFixture:fixture,{headers:{'Content-Type':'text/html'}});
    });
    const page = await windowFor();await page.loadURL('https://jobs.example.test/job');
    await page.webContents.executeJavaScript(fs.readFileSync(path.join(root,'chrome-extension/page-tools.js'),'utf8'));
    const job = await page.webContents.executeJavaScript('ResumeApplyPage.job()');assert.equal(job.company,'Acme');assert.ok(job.description.includes('Build reliable'));
    const scan = await page.webContents.executeJavaScript('ResumeApplyPage.scan()');
    assert.ok(scan.fields.some(f=>f.label==='First name'));
    assert.ok(scan.fields.some(f=>f.label==='Need sponsorship?' && f.options.length===2));
    assert.equal(scan.fields.find(f=>f.label.includes('restrictive covenants')).manualOnly,false);
    const country=scan.fields.find(f=>f.label==='Country');
    assert.equal(country.manualOnly,false);assert.equal(country.type,'combobox');assert.equal(country.answerFormat,'single');
    assert.deepEqual(country.options,['United States of America','Canada']);
    const skills=scan.fields.find(f=>f.label==='Skills');
    assert.equal(skills.answerFormat,'multiple');assert.deepEqual(skills.options,['JavaScript','Python']);
    assert.ok(!scan.fields.some(f=>f.label==='Submit application'));
    assert.equal(scan.fields.find(f=>f.type==='file').resumeUpload,true);
    const first = scan.fields.find(f=>f.label==='First name');
    // An agreement is answered for you (you agree), so it is not left for the user; only a
    // CAPTCHA, a drawn signature and a password stay manual.
    const consent = scan.fields.find(f=>f.label.includes('I agree'));
    assert.equal(consent.manualOnly,false);
    const fill = await page.webContents.executeJavaScript(`ResumeApplyPage.fill(${JSON.stringify([{id:first.id,scanId:scan.scanId,answer:'Jane'},{id:consent.id,scanId:scan.scanId,answer:consent.options[0]}])})`);
    assert.equal(fill[0].filled,true);assert.equal(fill[1].filled,true);
    assert.equal(await page.webContents.executeJavaScript('document.querySelector("#name").value'),'Jane');
    assert.equal(await page.webContents.executeJavaScript('window.submitted'),false);
    await page.webContents.executeJavaScript('history.pushState({},"","/different");');
    const staleError = await page.webContents.executeJavaScript(`(async()=>{try{await ResumeApplyPage.fill(${JSON.stringify([{id:first.id,scanId:scan.scanId,answer:'Other'}])});return '';}catch(e){return e.message;}})()`);
    assert.match(staleError,/changed/);
    console.log('PASS: real DOM JD extraction, question scan, approved fill, manual-only controls, stale-page rejection, no submit.');

    const chat = await windowFor();await chat.loadURL('https://chatgpt.com/');
    await chat.webContents.executeJavaScript(fs.readFileSync(path.join(root,'chrome-extension/chatgpt-tools.js'),'utf8'));
    const receipt = await chat.webContents.executeJavaScript('ResumeApplyChat.send("Professional prompt")');
    assert.ok(receipt.marker);
    const response = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify(receipt)})`);
    assert.ok(response.includes('Meaningful example'));
    await chat.webContents.executeJavaScript(`(()=>{
      const user=document.querySelector('[data-message-author-role="user"]');
      const full=user.textContent, marker=full.match(/RM-[a-f0-9-]+/)[0];
      user.replaceChildren(document.createTextNode('Long prompt preview '));
      const collapsed=document.createElement('span');collapsed.style.display='none';collapsed.textContent=full;user.append(collapsed);
      if(user.innerText.includes(marker))throw new Error('Collapsed fixture must hide its request marker from visible text.');
    })()`);
    const collapsedResponse = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify(receipt)})`);
    assert.ok(collapsedResponse.includes('Meaningful example'));
    const remountedResponse = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify({...receipt,baseline:99,previous:response})})`);
    assert.ok(remountedResponse.includes('Meaningful example'));
    console.log('PASS: collapsed request markers and remounted message counts do not block reading the matching completed response.');
    await chat.webContents.executeJavaScript(`(()=>{const user=document.querySelector('[data-message-author-role="user"]');user.setAttribute('data-message-id','known-user');user.textContent='Collapsed preview only';})()`);
    const stable = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify({...receipt,userMessageId:'known-user'})})`);
    assert.ok(stable.includes('Meaningful example'));
    const review = await chat.webContents.executeJavaScript(`ResumeApplyChat.readForReview(${JSON.stringify(receipt)})`);
    assert.equal(review.matched,false);assert.ok(review.response.includes('Meaningful example'));
    const exactPrompt='Known complete prompt '.repeat(20);
    await chat.webContents.executeJavaScript(`document.querySelector('[data-message-author-role="user"]').textContent=${JSON.stringify(exactPrompt)}`);
    const exact = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify(receipt)},${JSON.stringify(exactPrompt)})`);
    assert.ok(exact.includes('Meaningful example'));
    console.log('PASS: stable message IDs and exact prompts match; uncertain responses require explicit review.');


    await chat.webContents.executeJavaScript('const other=document.createElement("div");other.dataset.messageAuthorRole="user";other.textContent="Different request";document.querySelector("#messages").append(other);');
    const wrong = await chat.webContents.executeJavaScript(`ResumeApplyChat.read(${JSON.stringify(receipt)}).catch(e=>e.message)`);
    assert.match(wrong,/could not be matched/);
    console.log('PASS: ChatGPT prompt insertion, Send, completed-response reading, and wrong-exchange rejection against a local fixture.');
    // A leftover draft is cleared, so it is not sent along with the prompt.
    await chat.webContents.executeJavaScript('document.querySelector("textarea").value="Leftover draft"');
    const cleared = await chat.webContents.executeJavaScript(`ResumeApplyChat.send("Another prompt").then(()=>[...document.querySelectorAll('[data-message-author-role="user"]')].at(-1).textContent).catch(e=>"ERR "+e.message)`);
    assert.ok(cleared.startsWith('Another prompt') && !cleared.includes('Leftover draft'),cleared);
    await chat.webContents.executeJavaScript(`(()=>{
      const old=document.querySelector('textarea');old.value='';old.id='hidden-legacy';old.dataset.id='root';old.style.display='none';
      const editor=document.createElement('div');editor.id='prompt-textarea';editor.contentEditable='true';editor.className='ProseMirror';editor.style.whiteSpace='pre-wrap';editor.innerHTML='<p><br></p>';
      document.body.append(editor);
      globalThis.fixtureExecCommand=document.execCommand.bind(document);document.execCommand=()=>false;
      document.querySelector('button').onclick=()=>{const user=document.createElement('div');user.dataset.messageAuthorRole='user';user.textContent=editor.innerText;document.querySelector('#messages').append(user);editor.replaceChildren();};
    })()`);
    const insertionError = await chat.webContents.executeJavaScript('ResumeApplyChat.send("Must be inserted").catch(e=>e.message)');
    assert.match(insertionError,/editor is empty after insertion/);
    await chat.webContents.executeJavaScript(`document.execCommand=fixtureExecCommand;globalThis.fixturePasteCount=0;document.querySelector('#prompt-textarea').addEventListener('paste',()=>{fixturePasteCount++;});`);
    const inserted = await chat.webContents.executeJavaScript('ResumeApplyChat.send("Raw text through editor transaction")');
    assert.ok(inserted.marker);assert.ok(!inserted.manualSend && !inserted.sendUnconfirmed);
    assert.equal(await chat.webContents.executeJavaScript('fixturePasteCount'),0);
    console.log('PASS: existing drafts preserved, hidden legacy composer skipped, failed insertion reported, raw text sent without paste attachments.');


    const jsonWindow=await windowFor();await jsonWindow.loadURL('https://chatgpt.com/');
    await jsonWindow.webContents.executeJavaScript(fs.readFileSync(path.join(root,'chrome-extension/chatgpt-tools.js'),'utf8'));
    const resumeJson=JSON.stringify({company:'Acme',title:'Engineer',summary:'Example.',skills:[],experience:[],education:[]});
    await jsonWindow.webContents.executeJavaScript(`(()=>{
      document.body.replaceChildren();
      const user=document.createElement('div');user.dataset.messageAuthorRole='user';const example=document.createElement('pre');example.textContent='DO NOT READ USER EXAMPLE';user.append(example);
      const wrapper=document.createElement('article');wrapper.textContent='Iterate 0: ATS Alignment Score 89/100';
      const editor=document.createElement('div');editor.className='cm-editor';const content=document.createElement('div');content.className='cm-content';
      for(const text of ${JSON.stringify(resumeJson)}.split(String.fromCharCode(10))){const line=document.createElement('div');line.className='cm-line';line.textContent=text;content.append(line);}
      editor.append(content);wrapper.append(editor);document.body.append(user,wrapper);
    })()`);
    const blocks=await jsonWindow.webContents.executeJavaScript('ResumeApplyChat.collectCodeBlocks()');
    assert.ok(blocks.candidates.some(text=>text===resumeJson));assert.ok(!blocks.candidates.some(text=>text.includes('DO NOT READ USER EXAMPLE')));
    console.log('PASS: JSON editor extraction works without assistant-role wrappers and excludes prompt examples and score lines.');

    const plainAnswers=JSON.stringify({answers:[{id:'why',answer:'Complete plain answer'},{id:'race',answer:['Asian']},{id:'unknown',answer:[]}]});
    for(const surface of ['plain','shadow','iframe']) {
      await jsonWindow.webContents.executeJavaScript(`(async()=>{
        document.body.replaceChildren();
        const user=document.createElement('article');user.innerHTML='<h5>You said:</h5><div class="markdown">{"answers":[{"id":"why","answer":"USER PROMPT EXAMPLE"}]}</div>';document.body.append(user);
        let root=document.body;
        if(${JSON.stringify(surface)}==='shadow'){const host=document.createElement('div');document.body.append(host);root=host.attachShadow({mode:'open'});}
        if(${JSON.stringify(surface)}==='iframe'){const frame=document.createElement('iframe');frame.srcdoc='<html><body></body></html>';document.body.append(frame);await new Promise(resolve=>frame.onload=resolve);root=frame.contentDocument.body;}
        const reply=document.createElement('article');reply.innerHTML='<h6>ChatGPT said:</h6>';
        const markdown=document.createElement('div');markdown.className='markdown';markdown.style.whiteSpace='pre-wrap';markdown.textContent=${JSON.stringify(plainAnswers)};reply.append(markdown);
        const copy=document.createElement('button');copy.setAttribute('aria-label','Copy');copy.dataset.testid='copy-turn-action-button';reply.append(copy);root.append(reply);
        const draft=document.createElement('textarea');draft.id='prompt-textarea';draft.value='{"answers":[{"id":"why","answer":"UNSENT DRAFT"}]}';document.body.append(draft);
      })()`);
      const plain=await jsonWindow.webContents.executeJavaScript('ResumeApplyChat.readCandidate()');
      const start=plain.response.indexOf('{'),end=plain.response.lastIndexOf('}')+1;
      assert.deepEqual(JSON.parse(plain.response.slice(start,end)),JSON.parse(plainAnswers));
      const fallback=await jsonWindow.webContents.executeJavaScript('ResumeApplyChat.collectCodeBlocks()');
      assert.ok(fallback.candidates.some(text=>text.includes('Complete plain answer')));
      assert.equal(fallback.copyTargets.length,1);
      assert.ok(!fallback.candidates.some(text=>/USER PROMPT EXAMPLE|UNSENT DRAFT/.test(text)));
      await jsonWindow.webContents.executeJavaScript(`(()=>{const next=document.createElement('article');next.innerHTML='<h5>You said:</h5><div class="markdown">A newer question, not answered yet</div>';document.body.append(next);})()`);
      assert.match(await jsonWindow.webContents.executeJavaScript('ResumeApplyChat.readCandidate().catch(error=>error.message)'),/No completed response/);
    }
    console.log('PASS: plain JSON without author roles is read from normal DOM, shadow roots, and frames; prompt examples, drafts, and stale replies are excluded.');

    const panel = await windowFor();await panel.loadURL('https://extension.fixture/panel.html?job=fixture');
    await wait(panel,'document.querySelectorAll(".question").length===1');
    await wait(panel,'!document.querySelector("#workflow-step").disabled');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelectorAll("[data-workflow-section]:not([hidden])").length'),1);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#workflow-step").value'),'questions');
    const commandsBeforeNavigation=await panel.webContents.executeJavaScript('fixtureCommands.length');
    await panel.webContents.executeJavaScript(`document.querySelector('#workflow-step').value='resume';document.querySelector('#workflow-step').dispatchEvent(new Event('change'));document.querySelector('#jd').value='Keep this draft JD';document.querySelector('#company').value='Draft company';document.querySelector('#workflow-back').click();document.querySelector('#workflow-next').click();`);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#jd").value'),'Keep this draft JD');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#company").value'),'Draft company');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#response-tools").open'),false);
    await panel.webContents.executeJavaScript(`document.querySelector('#connection-settings').click()`);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#workflow-back").disabled'),true);
    await panel.webContents.executeJavaScript(`document.querySelector('#workflow-step').value='questions';document.querySelector('#workflow-step').dispatchEvent(new Event('change'));`);
    assert.equal(await panel.webContents.executeJavaScript('fixtureCommands.length'),commandsBeforeNavigation);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelectorAll("[data-workflow-section]:not([hidden])").length'),1);
    console.log('PASS: only one workflow section is visible, recovery stays collapsed, and navigation preserves drafts without triggering actions.');
    assert.equal(await panel.webContents.executeJavaScript('fixtureCommands.filter(m=>m.action==="fill").length'),0);
    await panel.webContents.executeJavaScript('document.querySelector("[data-step=fill]").click()');
    await wait(panel,'fixtureCommands.some(m=>m.action==="fill")');
    const approved = await panel.webContents.executeJavaScript('fixtureCommands.find(m=>m.action==="fill")');
    assert.equal(approved.approved,true);assert.equal(approved.answers[0].answer,'Meaningful impact.');
    console.log('PASS: answers are sent to the form only when Fill form is clicked.');
    await panel.webContents.executeJavaScript(`document.querySelector('.question textarea').value='My edited answer';document.querySelector('.question textarea').dispatchEvent(new Event('input',{bubbles:true}));fixtureRun.answers=[{id:'why',answer:'Automatic GPT answer'}];fixtureRun.responseMonitor={kind:'answers',status:'ready',marker:'RM-first'};panelListeners.forEach(listener=>listener({event:'response-ready',id:'fixture',kind:'answers'}));`);
    await wait(panel,'document.querySelector("#status").textContent.includes("All answers replaced")');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector(".question textarea").value'),'Automatic GPT answer');
    await panel.webContents.executeJavaScript(`document.querySelector('.question textarea').value='My edited answer';document.querySelector('.question textarea').dispatchEvent(new Event('input',{bubbles:true}));`);
    await panel.webContents.executeJavaScript(`fixtureRun.pendingResumeResponse='{"company":"Acme"}';fixtureRun.responseMonitor={kind:'resume',status:'ready'};panelListeners.forEach(listener=>listener({event:'response-ready',id:'fixture',kind:'resume'}));`);
    await wait(panel,'!document.querySelector("#resume-response-review").hidden');
    assert.equal(await panel.webContents.executeJavaScript('fixtureCommands.filter(command=>command.action==="confirmResume").length'),0);
    console.log('PASS: automatic response events update resume review while preserving answer edits and never triggering export.');
    await panel.webContents.executeJavaScript(`fixtureRun.responseMonitor={kind:'answers',status:'waiting',lastError:'Response contains an unknown question id.'};panelListeners.forEach(listener=>listener({event:'response-collection-progress',id:'fixture'}));`);
    await wait(panel,'document.querySelector("#response-monitor-status").textContent.includes("unknown question id")');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector(".question textarea").value'),'My edited answer');
    console.log('PASS: collection errors appear in the panel without replacing answer edits.');
    await panel.webContents.executeJavaScript(`fixtureRun.fields.push({id:'gender',label:'Gender',type:'select',options:['Male','Female']},{id:'race',label:'Race',type:'multiselect',options:['Asian','White']});fixtureRun.responseMonitor={kind:'answers',status:'waiting',marker:'RM-polled'};fixturePollResult={...fixtureRun,answers:[{id:'why',answer:null},{id:'gender',answer:'Male'},{id:'race',answer:['Asian']}],responseMonitor:{kind:'answers',status:'ready',marker:'RM-polled'}};panelListeners.forEach(listener=>listener({event:'response-collection-progress',id:'fixture'}));`);
    await wait(panel,'document.querySelectorAll(".question").length===3');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector(".question textarea").value'),'');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("select[aria-label=Gender]").value'),'Male');
    assert.deepEqual(await panel.webContents.executeJavaScript('[...document.querySelectorAll("[aria-label=Race] .chip[aria-pressed=true]")].map(chip=>chip.textContent)'),['Asian']);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelectorAll(".question input[type=checkbox]").length'),0);
    assert.equal(await panel.webContents.executeJavaScript('fixtureCommands.filter(command=>command.action==="fill").length'),1);
    console.log('PASS: polling replaces the entire preview, clears null answers, and selects single/multiple options without filling the application.');
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#workflow-step").value'),'questions');
    await panel.webContents.executeJavaScript(`document.querySelector('#workflow-step').value='resume';document.querySelector('#workflow-step').dispatchEvent(new Event('change'));`);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("#jd-details").open'),false);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelectorAll("[data-workflow-section]:not([hidden])").length'),1);



    const data = [
      {id:'manual',firstName:'Manual',applicationMode:'manual',templateChosen:true,workHistory:[],education:[]},
      {id:'extension',firstName:'Extension',applicationMode:'extension',extensionJobLinks:['https://jobs.example.test/job'],workHistory:[],education:[]},
    ];
    ipcMain.handle('profiles:list',()=>data);ipcMain.handle('profiles:save',(_e,items)=>{data.splice(0,data.length,...items);return true;});
    for (const name of ['resume:get','prompt:get','jd:get']) ipcMain.handle(name,()=>null);
    ipcMain.handle('pdf:render',()=>({error:'Preview omitted in fixture'}));
    const bridgeState={running:true,connections:[],jobs:[],maxConnections:8,pairingCode:'fixture-code',error:''};
    ipcMain.handle('extension:state',()=>bridgeState);
    const commands=[];ipcMain.handle('extension:command',(_e,args)=>{commands.push(args);return {ok:true};});
    const companies=[];ipcMain.handle('extension:setCompany',(_e,args)=>{companies.push(args);return {ok:true};});
    const passwords=[];ipcMain.handle('extension:setSitePassword',(_e,args)=>{passwords.push(args);return {saved:true};});
    ipcMain.handle('extension:hasSitePassword',()=>passwords.length>0);
    // Another window of the app running this profile, as the main process reports it.
    let heldElsewhere=false;
    ipcMain.handle('extension:claim',()=>({driving:!heldElsewhere}));
    ipcMain.handle('extension:release',()=>({driving:false}));
    const manager = await windowFor({preload:path.join(root,'src/main/preload.js')});
    const errors=[];manager.webContents.on('console-message',event=>{if((event.level==='error'||event.level===3) && !event.message.includes('Preview omitted in fixture'))errors.push(event.message);});
    await manager.loadFile(path.join(root,'src/renderer/index.html'));
    await wait(manager,'document.querySelectorAll(".tile").length===2');
    await manager.webContents.executeJavaScript('location.hash="#/profile/extension"');
    await wait(manager,'document.querySelector("#extension-pairing-code").value==="fixture-code"');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#manual-workspace").hidden'),true);
    // No placeholder slots: the empty note and open pairing section show until a browser links.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".extension-card").length'),0);
    assert.equal(await manager.webContents.executeJavaScript('!document.querySelector("#extension-slots-empty").hidden && document.querySelector("#extension-pairing").open'),true);
    // No browser yet: one short line, no empty counts.
    assert.equal(await manager.webContents.executeJavaScript('getComputedStyle(document.querySelector("#extension-browser-counts")).display'),'none');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-slots-empty").textContent'),'No browser linked yet. Pair one with the code below.');
    // A linked browser gets its own card with its status and open jobs; pairing folds away.
    bridgeState.connections=[{id:'c1',name:'Work Chrome',connected:true,lastSeen:Date.now(),pairedAt:Date.now(),profileId:'extension'},{id:'c9',name:'Other Person Chrome',connected:true,lastSeen:Date.now(),pairedAt:Date.now(),profileId:'someone-else'}];
    bridgeState.jobs=[{id:'j1',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/job',company:'Acme',title:'Staff Engineer',status:'tabs-opened',progress:{text:'Needs you: solve the CAPTCHA on the job page',level:'attention',key:'waiting-on-page',at:Date.now()},events:[{at:Date.now()-60000,text:'Sent to Work Chrome',level:'info'},{at:Date.now(),text:'Needs you: solve the CAPTCHA on the job page',level:'attention'}]},{id:'j2',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/old',status:'completed'}];
    await wait(manager,'document.querySelectorAll(".extension-card.is-online").length===1');
    // The linked browser is one compact line.
    const card=await manager.webContents.executeJavaScript('document.querySelector(".extension-card").innerText');
    for (const text of ['Work Chrome','Online','Active now','1 open','1 ended']) assert.ok(card.includes(text),text);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector(".extension-card").getBoundingClientRect().height<90'),true);
    // With the browser online, the connection notice stays out of the way.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-bridge-notice").hidden'),true);
    // A board with one column per state, each with its count; no filter tabs. A job waiting
    // for you on the job page sits in Waiting on You.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".ext-tab").length'),0);
    assert.deepEqual(await manager.webContents.executeJavaScript('[...document.querySelectorAll("#extension-job-list .ext-board .ext-column-head h3")].map(h=>h.textContent)'),['To do','In Progress','Waiting on You','Done','Failed']);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-job-list [data-column=\\"waiting\\"] .job-card.job-attention .job-card-title").textContent'),'Staff Engineer');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-job-list [data-column=\\"waiting\\"] .ext-column-count").textContent'),'1');
    // A site wanting an account with no password saved: the card asks for it, and Save sends it.
    const waitingJob=bridgeState.jobs[0];
    bridgeState.jobs[0]={...waitingJob,needsPassword:true};
    await wait(manager,'!!document.querySelector("#extension-job-list .job-card .job-card-password input[type=password]")');
    await manager.webContents.executeJavaScript('const box=document.querySelector(".job-card-password input");box.value="Typed#Pass1";document.querySelector(".job-card-password button").click();true');
    for(let i=0;i<50 && !passwords.length;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual(passwords,[{profileId:'extension',password:'Typed#Pass1'}]);
    bridgeState.jobs[0]=waitingJob;
    await wait(manager,'!document.querySelector(".job-card-password")');
    console.log('PASS: a card waiting for an account asks for the password, and saving it sends it once.');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-job-list .job-card").tagName'),'ARTICLE');
    // Bringing a window to the front in Chrome is not work on the application: while Chrome has
    // that step waiting, the card stays in Waiting on You and keeps saying what it needs. A
    // click on a card sends exactly that step, and it used to send the card to In Progress until
    // Chrome had run it, and then back again.
    bridgeState.jobs[0]={...bridgeState.jobs[0],commands:[{id:'f1',action:'focus',at:Date.now()}]};
    await new Promise(resolve=>setTimeout(resolve,3500));
    assert.equal(await manager.webContents.executeJavaScript(`document.querySelector('#extension-job-list .job-card[data-url="https://jobs.example.test/job"]').closest('[data-column]').dataset.column`),'waiting','a waiting focus step does not move the card');
    assert.equal(await manager.webContents.executeJavaScript(`document.querySelector('#extension-job-list [data-column="progress"] .ext-column-count').textContent`),'0');
    bridgeState.jobs[0]={...bridgeState.jobs[0],commands:[]};
    await new Promise(resolve=>setTimeout(resolve,3500));
    // A job left 'working' from before, whose browser is now offline, shows as paused, not as working.
    const savedJob={...bridgeState.jobs[0]};
    bridgeState.connections[0]={...bridgeState.connections[0],connected:false};
    bridgeState.jobs[0]={...savedJob,progress:{text:'Auto-filling page 2',level:'busy',key:'auto-filling',at:Date.now()}};
    await wait(manager,`/^Paused: Chrome is offline/.test(document.querySelector('#extension-job-list .job-card[data-url="https://jobs.example.test/job"]')?.dataset.state||'')`);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-job-list [data-column=\\"progress\\"] .ext-column-count").textContent'),'0');
    bridgeState.connections[0]={...bridgeState.connections[0],connected:true};bridgeState.jobs[0]=savedJob;
    await wait(manager,`/^Needs you: solve the CAPTCHA/.test(document.querySelector('#extension-job-list .job-card[data-url="https://jobs.example.test/job"]')?.dataset.state||'')`);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-slots-empty").hidden && !document.querySelector("#extension-pairing").open && document.querySelector("#extension-target-field").hidden'),true);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-connected-count").textContent'),'1');
    // With one browser (or none), the Send jobs to picker is not shown at all.
    assert.equal(await manager.webContents.executeJavaScript('getComputedStyle(document.querySelector("#extension-target-field")).display'),'none');
    // Another profile's browser is not shown here.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".extension-card").length'),1);
    assert.equal(await manager.webContents.executeJavaScript('document.body.innerText.includes("Other Person Chrome")'),false);
    // Each saved job is a card: the site's icon, title and company, what it is doing now.
    const jobCard='document.querySelector(\'#extension-job-list .job-card[data-url="https://jobs.example.test/job"]\')';
    await wait(manager,`!!${jobCard} && ${jobCard}.classList.contains("job-attention")`);
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-card-title").textContent`),'Staff Engineer');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-card-company").textContent`),'Acme');
    // The card shows no description: what it is doing is in its details panel.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-card-state")`),null);
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.dataset.state`),'Needs you: solve the CAPTCHA on the job page');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-pill").textContent`),'Needs you');
    // Why it stopped, in one word, beside the lozenge: the whole reason stays in its tooltip.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-stop-reason").textContent`),'CAPTCHA');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-stop-reason").title`),'Needs you: solve the CAPTCHA on the job page');
    // The card is exactly the same size while you point at it, while it is the selected card,
    // and while it works: nothing about it moves, grows or wraps.
    const cardSize = `(()=>{const r=${jobCard}.getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height);})()`;
    const restSize = await manager.webContents.executeJavaScript(cardSize);
    const spot = await manager.webContents.executeJavaScript(`(()=>{const r=${jobCard}.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
    manager.webContents.sendInputEvent({type:'mouseMove',x:spot.x,y:spot.y});
    await new Promise(resolve=>setTimeout(resolve,400));
    assert.equal(await manager.webContents.executeJavaScript(cardSize),restSize,'pointing at a card does not change its size');
    await manager.webContents.executeJavaScript(`${jobCard}.classList.add('is-selected','is-active')`);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(await manager.webContents.executeJavaScript(cardSize),restSize,'the selected card is the same size');
    await manager.webContents.executeJavaScript(`${jobCard}.classList.remove('is-selected','is-active')`);
    manager.webContents.sendInputEvent({type:'mouseMove',x:4,y:4});
    // Working on its own: the card keeps its size, says so in one word, and offers Stop.
    bridgeState.jobs[0]={...savedJob,progress:{text:'Auto-filling page 2',level:'busy',key:'auto-filling',at:Date.now()}};
    await wait(manager,`!!${jobCard} && ${jobCard}.classList.contains("job-busy")`);
    assert.equal(await manager.webContents.executeJavaScript(cardSize),restSize,'a working card is the same size');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-stop-reason")`),null,'nothing stopped, so no reason badge');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector('.job-card-actions [data-action="stop"]').textContent`),'Stop');
    const beforeStop=commands.length;
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector('.job-card-actions [data-action="stop"]').click()`);
    for(let i=0;i<50 && commands.length===beforeStop;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual({jobId:commands.at(-1).jobId,action:commands.at(-1).action},{jobId:'j1',action:'stop'});
    // It is stopped already; the card's next place is asked after, and nothing is picked for you.
    await wait(manager,'!!document.querySelector(".app-confirm-choice")');
    assert.deepEqual(await manager.webContents.executeJavaScript('[...document.querySelectorAll(".app-confirm-choice")].map(b=>b.dataset.choice)').then(list=>list.slice(0,2)),['reset','fail']);
    await manager.webContents.executeJavaScript('[...document.querySelectorAll(".app-confirm-choice")].find(b=>b.dataset.choice==="fail").click()');
    for(let i=0;i<50 && commands.at(-1).action==='stop';i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(commands.at(-1).action,'fail','the place picked is where it goes, without asking twice');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector(".app-confirm")'),null);
    // The checks below count steps of their own: these are already accounted for.
    commands.length=0;
    // Stopped by you: the badge says so, and the card is still the same size.
    bridgeState.jobs[0]={...savedJob,progress:{text:'Stopped by you: Full auto, the wait for ChatGPT. Carry on with the steps yourself, or start it again.',level:'attention',key:'auto-finished',at:Date.now()}};
    await wait(manager,`${jobCard}?.querySelector(".job-stop-reason")?.textContent==="Stopped"`);
    assert.equal(await manager.webContents.executeJavaScript(cardSize),restSize,'a stopped card is the same size');
    bridgeState.jobs[0]=savedJob;
    await wait(manager,`${jobCard}?.querySelector(".job-stop-reason")?.textContent==="CAPTCHA"`);
    const stepButtons=`[...${jobCard}.querySelectorAll(".job-card-actions button")].map(b=>b.dataset.action).join()`;
    // Where the job stands: a slim stage bar and count on the card.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelectorAll(".job-stage.is-done").length`),1);
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-stage-count").textContent`),'1/6');
    // Clicking the card opens its details panel: the headline, the full message, the stages and
    // the history (newest first). It stays open, and up to date, across the screen's refresh.
    // An open job's details are in its menu (a click on the card shows it in Chrome).
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu-button").click();${jobCard}.querySelector('[data-action="view-details"]').click()`);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details").classList.contains("hidden")'),false);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details-title").textContent'),'Staff Engineer');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details .job-details-headline").textContent'),'Waiting for you on the job page');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details .job-card-state").textContent'),'Needs you: solve the CAPTCHA on the job page');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll("#job-details .job-step.is-done").length'),1);
    assert.match(await manager.webContents.executeJavaScript('document.querySelector("#job-details .job-step.is-current").textContent'),/^Job description/);
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.classList.contains("is-active")`),true);
    await new Promise(resolve=>setTimeout(resolve,3500));
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details").classList.contains("hidden")'),false);
    assert.deepEqual(await manager.webContents.executeJavaScript('[...document.querySelectorAll("#job-details .job-history li span")].map(n=>n.textContent)'),['Needs you: solve the CAPTCHA on the job page','Sent to Work Chrome']);
    // Escape closes it.
    await manager.webContents.executeJavaScript('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details").classList.contains("hidden")'),true);
    // Only the steps that fit where the job is: none while it waits for you on the job page,
    // with Reopen and End always in the corner.
    assert.equal(await manager.webContents.executeJavaScript(stepButtons),'');
    // Reopen, details and end sit in the card's menu, closed until asked for.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu").hidden`),true);
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu-button").click()`);
    assert.equal(await manager.webContents.executeJavaScript(`[...${jobCard}.querySelectorAll(".job-menu .job-menu-item")].map(b=>b.textContent).join()`),'View details,Show details in Chrome,Reopen windows,Start over,Complete,Failed');
    // Clicking elsewhere closes it.
    await manager.webContents.executeJavaScript('document.querySelector("#extension-job-count").click()');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu").hidden`),true);
    // Every column has the same width, empty or not, and there are no resize handles.
    const widths=await manager.webContents.executeJavaScript('[...document.querySelector(".ext-board").children].map(c=>Math.round(c.getBoundingClientRect().width))');
    assert.ok(widths.length===5 && widths.every(w=>Math.abs(w-widths[0])<=1), JSON.stringify(widths));
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".ext-column-resize").length'),0);
    // Table view: the same jobs, one row each, grouped by state; a row opens its details; the
    // choice is kept; Board brings the cards back.
    await manager.webContents.executeJavaScript('document.querySelector(".ext-view-option[data-view=\\"table\\"]").click()');
    assert.equal(await manager.webContents.executeJavaScript('!!document.querySelector("#extension-job-list .ext-jobs-table") && !document.querySelector("#extension-job-list .ext-board")'),true);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-job-list tbody[data-column=\\"waiting\\"] .job-row[data-url=\\"https://jobs.example.test/job\\"] .job-card-title").textContent'),'Staff Engineer');
    assert.equal(await manager.webContents.executeJavaScript('localStorage.getItem("boardView")+","+document.querySelector(".ext-view-option[data-view=\\"table\\"]").getAttribute("aria-checked")'),'table,true');
    await manager.webContents.executeJavaScript('(()=>{const row=document.querySelector("#extension-job-list .job-row[data-url=\\"https://jobs.example.test/job\\"]");row.querySelector(".job-menu-button").click();row.querySelector("[data-action=\\"view-details\\"]").click();})()');
    assert.equal(await manager.webContents.executeJavaScript('!document.querySelector("#job-details").classList.contains("hidden") && document.querySelector("#job-details-title").textContent'),'Staff Engineer');
    await manager.webContents.executeJavaScript('document.querySelector("#job-details-close").click()');
    await manager.webContents.executeJavaScript('document.querySelector(".ext-view-option[data-view=\\"board\\"]").click()');
    assert.equal(await manager.webContents.executeJavaScript('!!document.querySelector("#extension-job-list .ext-board")'),true);
    // Dragging a card: refused moves spring back with the reason; allowed ones ask first, and
    // run the same step as the button when confirmed.
    const dragTo = column => manager.webContents.executeJavaScript(`(async()=>{
      const card=document.querySelector('#extension-job-list .job-card[data-url="https://jobs.example.test/job"]');
      const from=card.getBoundingClientRect(),x=from.left+40,y=from.top+20;
      const target=document.querySelector('#extension-job-list [data-column="${column}"] .ext-column-cards').getBoundingClientRect();
      const tx=target.left+target.width/2,ty=target.top+30;
      card.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,button:0,bubbles:true}));
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:x+20,clientY:y+5,bubbles:true}));
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:tx,clientY:ty,bubbles:true}));
      const hint=document.querySelector('.job-drag-hint'),said=hint?hint.textContent+'|'+hint.dataset.tone:'';
      const drop=document.querySelector('[data-column="${column}"]').dataset.drop;
      window.dispatchEvent(new PointerEvent('pointerup',{clientX:tx,clientY:ty,bubbles:true}));
      await new Promise(r=>setTimeout(r,50));
      return {said,drop};
    })()`);
    const refused=await dragTo('progress');
    assert.equal(refused.drop,'no');
    assert.match(refused.said,/^Do what it is waiting for.*\|no$/);
    assert.equal(commands.length,0);
    const cancelled=await dragTo('done');
    assert.equal(cancelled.drop,'ok');assert.equal(cancelled.said,'Drop to Complete|ok');
    await wait(manager,'!!document.querySelector(".app-confirm")');
    await manager.webContents.executeJavaScript('document.querySelector(".app-confirm-cancel").click()');
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(commands.length,0,'cancelling the question sends nothing');
    await dragTo('failed');
    await wait(manager,'!!document.querySelector(".app-confirm")');
    await manager.webContents.executeJavaScript('document.querySelector(".app-confirm-ok").click()');
    for(let i=0;i<30 && !commands.length;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual(commands,[{profileId:'extension',jobId:'j1',action:'fail'}]);
    commands.length=0;
    await new Promise(resolve=>setTimeout(resolve,700));
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".job-drag-ghost, .job-card.is-drag-source").length'),0);
    // To do has the priority button at its top right; one click switches between easiest site
    // first and the order added, and the choice is kept. No other column has one.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll(".ext-sort").length'),1);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("[data-column=\\"todo\\"] .ext-column-head .ext-sort").dataset.sort'),'site');
    await manager.webContents.executeJavaScript('document.querySelector(".ext-sort").click()');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector(".ext-sort").dataset.sort+","+localStorage.getItem("boardSort")'),'added,added');
    await manager.webContents.executeJavaScript('document.querySelector(".ext-sort").click()');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector(".ext-sort").dataset.sort'),'site');
    const tinyPng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    bridgeState.jobs[0]={...bridgeState.jobs[0],page:{title:'Acme - Staff Engineer',icon:tinyPng},progress:{text:'',level:'idle',key:'',at:Date.now()}};
    await wait(manager,`${stepButtons}==="fullAuto,prepare"`);
    // Nothing needs it any more, so it leaves Waiting on You for In Progress. A card that
    // changed column is followed across the board: a copy flies over it (the card itself is
    // clipped by its column), the column it arrives in lights up, and a label on the card names
    // where it went.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.closest("[data-column]").dataset.column`),'progress');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-moved-tag")?.textContent || ""`),'→ In Progress');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.closest("[data-column]").classList.contains("is-receiving")`),true);
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-avatar img").src.startsWith("data:image/png")`),true);
    bridgeState.jobs[0]={...bridgeState.jobs[0],status:'resume-exported'};
    await wait(manager,`${stepButtons}==="auto,scan"`);
    // Out of Waiting on You, it is In Progress; reaching a further stage makes it glow once.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.closest("[data-column]").dataset.column`),'progress');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.classList.contains("is-arrived")`),true);
    // On the next refresh it stays put, without glowing again.
    await new Promise(resolve=>setTimeout(resolve,3500));
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.classList.contains("is-arrived")`),false);
    assert.equal(await manager.webContents.executeJavaScript(`!${jobCard}.querySelector(".job-moved-tag") && !${jobCard}.closest("[data-column]").classList.contains("is-receiving") && !document.querySelector(".job-move-ghost")`),true);
    // Refreshes that change nothing leave the card itself alone: rebuilding it would drop the
    // hover of a card you are pointing at for an instant, so the card looked like it sparked on
    // every refresh while automatic mode ran. The clock on the card ("just now", "1 min ago") is
    // the other thing that redraws it, so the job is given a fresh time and a moment to settle,
    // then the card is marked and left for three refreshes.
    bridgeState.jobs[0]={...bridgeState.jobs[0],events:[{at:Date.now(),text:'Resume exported',level:'info'}]};
    await new Promise(resolve=>setTimeout(resolve,3500));
    await manager.webContents.executeJavaScript(`${jobCard}.dataset.kept="yes"`);
    await new Promise(resolve=>setTimeout(resolve,3500));
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.dataset.kept||""`),'yes','an unchanged card is not drawn again');
    // A step you start turns a circle on its own button, so which step is running is clear.
    assert.equal(await manager.webContents.executeJavaScript(`(()=>{const button=${jobCard}.querySelector('[data-action="auto"]');button.click();return !!button.querySelector(".job-spinner");})()`),true);
    await wait(manager,'/Auto-fill sent to/.test(document.querySelector("#extension-dispatch-status").textContent)');
    assert.deepEqual(commands,[{profileId:'extension',jobId:'j1',action:'auto'}]);
    // Selecting a row must not change its size.
    const sizeBefore=await manager.webContents.executeJavaScript(`(()=>{const r=${jobCard}.getBoundingClientRect();return [Math.round(r.top+scrollY),Math.round(r.width),Math.round(r.height)].join()})()`);
    // A click on the card brings that job's window to the front in Chrome.
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-card-title").click()`);
    await wait(manager,'/^Showing .* in Chrome\.$/.test(document.querySelector("#extension-dispatch-status").textContent)');
    assert.deepEqual(commands.map(c=>c.action),['auto','focus']);
    assert.equal(await manager.webContents.executeJavaScript(`(()=>{const r=${jobCard}.getBoundingClientRect();return [Math.round(r.top+scrollY),Math.round(r.width),Math.round(r.height)].join()})()`),sizeBefore,'the selected row keeps its size');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details").classList.contains("hidden")'),true,'a card click does not open the panel');
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu-button").click();${jobCard}.querySelector('[data-action="view-details"]').click()`);
    // The clicked card is highlighted, and stays so after the screen refreshes.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.classList.contains("is-selected") && ${jobCard}.querySelector(".job-card-selected").textContent`),'In front');
    await new Promise(resolve=>setTimeout(resolve,3500));
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.classList.contains("is-selected")`),true);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelectorAll("#extension-job-list .job-card.is-selected").length'),1);
    // A waiting resume offers only Confirm resume; the last step's outcome shows on the card.
    bridgeState.jobs[0]={...bridgeState.jobs[0],progress:{text:"Needs you: confirm the resume in the job's Resume Apply window",level:'attention',key:'confirm-resume',at:Date.now()},lastCommand:{action:'prepare',ok:false,message:'Job description is empty.',at:Date.now()}};
    // Answers ChatGPT wrote that are not on the form yet offer Fill form.
    bridgeState.jobs[0]={...bridgeState.jobs[0],status:'questions-scanned',progress:{text:'3 answers ready. Fill the form, or check them first with Show details.',level:'idle',key:'answers-ready',at:Date.now()}};
    await wait(manager,`${stepButtons}==="fill,ask"`);
    // A card whose job did move on is drawn again, mark and all.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.dataset.kept||""`),'','a card that changed is drawn again');
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector('[data-action="fill"]').click()`);
    for(let i=0;i<50 && commands.at(-1).action!=='fill';i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(commands.at(-1).action,'fill');
    bridgeState.jobs[0]={...bridgeState.jobs[0],progress:{text:"Needs you: review the resume ChatGPT wrote",level:'attention',key:'confirm-resume',at:Date.now()}};
    await wait(manager,`${stepButtons}==="review"`);
    // A resume waiting for your confirmation is Waiting on You too, marked Review.
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.closest("[data-column]").dataset.column`),'waiting');
    assert.equal(await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-pill").textContent`),'Review');
    // The last step's result is in the details panel, kept up to date while it is open.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details .job-last-command.is-error").textContent'),'Detect JD & write resume: Job description is empty.');
    await manager.webContents.executeJavaScript('document.querySelector("#job-details-close").click()');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#job-details").classList.contains("hidden")'),true);
    // Review resume shows what ChatGPT wrote in the app; Confirm & export sends the confirm step.
    bridgeState.jobs[0]={...bridgeState.jobs[0],pendingResume:JSON.stringify({company:'Acme',title:'Staff Platform Engineer',summary:'Built **reliable** systems at scale.',skills:[{Languages:['Go','Python']}],experience:[],education:[]})};
    await new Promise(resolve=>setTimeout(resolve,3500));
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector('[data-action="review"]').click()`);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review").classList.contains("hidden")'),false);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review-body .review-headline").textContent'),'Staff Platform Engineer');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review-body .review-summary strong").textContent'),'reliable');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review-body .review-skills dd").textContent'),'Go · Python');
    // Edit JSON: change part of it, preview the change, and Confirm & export sends your version.
    await manager.webContents.executeJavaScript('document.querySelector("#resume-review-edit").click()');
    await manager.webContents.executeJavaScript(`(()=>{const area=document.querySelector("#resume-review-json");area.value=area.value.replace("Staff Platform Engineer","Principal Platform Engineer");area.dispatchEvent(new Event("input"));})()`);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review-undo").hidden'),false);
    await manager.webContents.executeJavaScript('document.querySelector("#resume-review-edit").click()');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#resume-review-body .review-headline").textContent'),'Principal Platform Engineer');
    await manager.webContents.executeJavaScript('document.querySelector("#resume-review-confirm").click()');
    await wait(manager,'document.querySelector("#resume-review").classList.contains("hidden")');
    assert.equal(commands.at(-1).action,'confirmResume');
    assert.equal(JSON.parse(commands.at(-1).response).title,'Principal Platform Engineer');
    // No company on the job and "company": "" in the resume: the "Company name needed" dialog
    // asks for it, saves it on the job, then exports.
    bridgeState.jobs[0]={...bridgeState.jobs[0],company:'',pendingResume:JSON.stringify({company:'',title:'Staff Platform Engineer',summary:'Built systems.',skills:[],experience:[],education:[]})};
    await new Promise(resolve=>setTimeout(resolve,3500));
    const confirmsBefore=commands.filter(command=>command.action==='confirmResume').length;
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector('[data-action="review"]').click()`);
    await manager.webContents.executeJavaScript('document.querySelector("#resume-review-confirm").click()');
    await wait(manager,'!document.querySelector("#company-modal").classList.contains("hidden")');
    assert.equal(commands.filter(command=>command.action==='confirmResume').length,confirmsBefore,'nothing is exported before the company is entered');
    await manager.webContents.executeJavaScript('document.querySelector("#company-input").value="Typed Co";document.querySelector("#company-confirm").click()');
    await wait(manager,'document.querySelector("#resume-review").classList.contains("hidden")');
    assert.equal(companies.at(-1).company,'Typed Co');
    assert.equal(commands.at(-1).action,'confirmResume');
    console.log('PASS: with no company on the job or in the resume, the company dialog asks for it before export.');
    // Show details in Chrome from the card menu.
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector(".job-menu-button").click()`);
    await manager.webContents.executeJavaScript(`${jobCard}.querySelector('.job-menu [data-action="details"]').click()`);
    for(let i=0;i<50 && commands.at(-1).action!=='details';i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(commands.at(-1).action,'details');
    // "Review resume in Full auto" starts off and is saved on the profile when switched on.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-review-resume").checked'),false);
    await manager.webContents.executeJavaScript('document.querySelector("#extension-review-resume").click()');
    for(let i=0;i<30 && data[1].fullAutoReviewResume!==true;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(data[1].fullAutoReviewResume,true);
    console.log('PASS: the Full auto resume review switch is saved on the profile.');
    // "Delete ChatGPT chat when done" starts on, since a profile that has never set it keeps no
    // conversations, and turning it off is saved on the profile.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-delete-chat").checked'),true);
    await manager.webContents.executeJavaScript('document.querySelector("#extension-delete-chat").click()');
    for(let i=0;i<30 && data[1].deleteChat!==false;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(data[1].deleteChat,false);
    console.log("PASS: the switch for deleting an ended job's own ChatGPT conversation is saved on the profile.");
    // Every column but To do puts the card sent first at its top, so each column is worked
    // through in the order its jobs were pushed, whatever order their links sit in.
    bridgeState.jobs=[bridgeState.jobs[0],
      {id:'j3',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/second',title:'Second sent',status:'completed',createdAt:Date.now()-20000,events:[]},
      {id:'j4',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/first',title:'First sent',status:'completed',createdAt:Date.now()-90000,events:[]}];
    // The later-sent job's link is added first, so only the order they were sent can put the
    // first-sent card on top.
    await manager.webContents.executeJavaScript(`(()=>{document.querySelector('#extension-links-edit').click();const box=document.querySelector('#extension-job-links');box.value=['https://jobs.example.test/job','https://jobs.example.test/second','https://jobs.example.test/first'].join(String.fromCharCode(10));box.dispatchEvent(new Event('input'));document.querySelector('#extension-save-links').click();})()`);
    const doneCards = '#extension-job-list [data-column=\"done\"] .job-card';
    await wait(manager,`document.querySelectorAll('${doneCards}').length===2`);
    assert.deepEqual(await manager.webContents.executeJavaScript(`[...document.querySelectorAll('${doneCards} .job-card-title')].map(node=>node.textContent)`),['First sent','Second sent']);
    console.log('PASS: the board puts the card sent first at the top of every column but To do.');
    // Automatic mode: the board sends and runs applications by itself, as many at a time as the
    // number beside its switch, and starts the next one when a running job finishes or comes
    // back to you. Both of the hands-off switches are decided for you while it is on.
    const assigns=[];
    ipcMain.handle('extension:assign',(_e,args)=>{assigns.push(args);return {ok:true};});
    const held=async (check,what)=>{for(let i=0;i<150 && !check();i++)await new Promise(resolve=>setTimeout(resolve,100));assert.ok(check(),what);};
    const todoCards="#extension-job-list [data-column='todo'] .job-card";
    const waitingCard="#extension-job-list [data-column='waiting'] .job-card";
    bridgeState.jobs=[];
    await manager.webContents.executeJavaScript(`(()=>{const box=document.querySelector('#extension-job-links');box.value=['https://jobs.example.test/a','https://jobs.example.test/b'].join(String.fromCharCode(10));box.dispatchEvent(new Event('input'));document.querySelector('#extension-save-links').click();})()`);
    await wait(manager,`document.querySelectorAll("${todoCards}").length===2`);
    // On, one at a time. The review switch (on from the check above) and Auto-click Submit are
    // forced and locked while automatic mode runs.
    await manager.webContents.executeJavaScript(`(()=>{document.querySelector('#extension-autopilot-count').value='1';document.querySelector('#extension-autopilot').click();})()`);
    await held(()=>data[1].autoPilot===1,'automatic mode is saved on the profile');
    const switches='(()=>{const r=document.querySelector("#extension-review-resume"),s=document.querySelector("#extension-auto-submit");return [r.checked,r.disabled,s.checked,s.disabled].join()})()';
    await wait(manager,`${switches}==="false,true,true,true"`);
    assert.equal(await manager.webContents.executeJavaScript(switches),'false,true,true,true');
    // It sends the first To do card by itself.
    await held(()=>assigns.length===1,'automatic mode sends the first card');
    assert.equal(assigns[0].url,'https://jobs.example.test/a');
    assert.equal(assigns[0].profileId,'extension');
    // That job holds the only slot while it is in progress: nothing else is sent.
    const sentAt=Date.now();
    bridgeState.jobs=[{id:'a1',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/a',title:'Role A',status:'assigned',createdAt:sentAt,events:[{at:sentAt,text:'Sent to Work Chrome',level:'info'}]}];
    await new Promise(resolve=>setTimeout(resolve,4000));
    assert.equal(assigns.length,1,'automatic mode keeps to its limit');
    // Its pages are open and have been still for a moment: Full auto is started on it.
    bridgeState.jobs=[{...bridgeState.jobs[0],status:'tabs-ready',events:[{at:Date.now()-20000,text:'Tabs open',level:'info'}]}];
    await held(()=>commands.some(command=>command.jobId==='a1' && command.action==='fullAuto'),'Full auto is started by itself');
    // The browser has taken that step, and then the job comes back to you. Waiting on You counts
    // as finished, so the slot frees and the next card is sent.
    bridgeState.jobs=[{...bridgeState.jobs[0],commands:[{id:'q1',action:'fullAuto',at:Date.now()}]}];
    bridgeState.jobs=[{...bridgeState.jobs[0],commands:[],progress:{text:'Needs you: solve the CAPTCHA on the job page',level:'attention',key:'waiting-on-page',at:Date.now()}}];
    await wait(manager,`document.querySelector("${waitingCard}")!==null`);
    await held(()=>assigns.length===2,'the next card is sent once a slot frees');
    assert.equal(assigns[1].url,'https://jobs.example.test/b');
    // Off again: the switches it decided for you go back to what you had saved.
    await manager.webContents.executeJavaScript('document.querySelector("#extension-autopilot").click()');
    await held(()=>data[1].autoPilot===0,'automatic mode is saved off');
    // The saved value is recorded before the screen redraws the switches: wait for them.
    await wait(manager,`${switches}==="true,false,false,false"`);
    assert.equal(await manager.webContents.executeJavaScript(switches),'true,false,false,false');
    const settledAssigns=assigns.length;
    await new Promise(resolve=>setTimeout(resolve,4000));
    assert.equal(assigns.length,settledAssigns,'nothing is sent once automatic mode is off');
    console.log('PASS: automatic mode sends and runs applications by itself, to its limit, and frees a slot when a job comes back to you.');
    // A job that moves to Waiting on You raises a notification, and automatic mode sends nothing
    // new while Waiting on You holds as many jobs as the limit beside its switch.
    const notes=[];ipcMain.handle('app:notify',(_e,info)=>{notes.push(info);return true;});
    const keptJobs=bridgeState.jobs;
    await manager.webContents.executeJavaScript(`(()=>{const box=document.querySelector('#extension-job-links');box.value=['https://jobs.example.test/a','https://jobs.example.test/b','https://jobs.example.test/c'].join(String.fromCharCode(10));box.dispatchEvent(new Event('input'));document.querySelector('#extension-save-links').click();})()`);
    await held(()=>(data[1].extensionJobLinks||[]).length===3,'the third link is saved');
    await manager.webContents.executeJavaScript(`(()=>{const box=document.querySelector('#extension-wait-limit');box.value='1';box.dispatchEvent(new Event('change'));})()`);
    await held(()=>data[1].autoWaitLimit===1,'the Waiting on You limit is saved on the profile');
    const running={id:'b1',profileId:'extension',connectionId:'c1',url:'https://jobs.example.test/b',title:'Role B',status:'tabs-ready',createdAt:Date.now(),progress:{text:'Full auto is running',level:'busy',key:'full-auto',at:Date.now()}};
    bridgeState.jobs=[keptJobs[0],running];
    await manager.webContents.executeJavaScript(`(()=>{document.querySelector('#extension-autopilot-count').value='1';document.querySelector('#extension-autopilot').click();})()`);
    await held(()=>data[1].autoPilot===1,'automatic mode is on again');
    const sentBefore=assigns.length;
    bridgeState.jobs=[keptJobs[0],{...running,progress:{text:'Needs you: sign in to the job site',level:'attention',key:'waiting-on-page',at:Date.now()}}];
    await held(()=>notes.some(note=>note.jobId==='b1'),'a job that moves to Waiting on You raises a notification');
    const note=notes.find(item=>item.jobId==='b1');
    assert.match(note.title,/Waiting on you/);assert.match(note.body,/sign in/);assert.equal(note.profileId,'extension');
    assert.equal(notes.filter(item=>item.jobId===keptJobs[0].id).length,0,'a job already waiting when the board opened is not announced');
    // Two waiting, limit one: nothing is sent, although no job is running.
    await new Promise(resolve=>setTimeout(resolve,4000));
    assert.equal(assigns.length,sentBefore,'automatic mode sends nothing new while Waiting on You is full');
    assert.match(await manager.webContents.executeJavaScript('document.querySelector("#extension-dispatch-status").textContent'),/paused/i);
    // Clicking the notification selects its card and brings the job's Chrome window forward,
    // exactly as a click on the card does.
    manager.webContents.send('app:open-job',{profileId:'extension',jobId:'b1'});
    await held(()=>commands.some(command=>command.jobId==='b1' && command.action==='focus'),"the notification's job is shown in Chrome");
    await wait(manager,`document.querySelector('#extension-job-list [data-job="b1"].is-selected')!==null`);
    // Both dealt with: room again, and the next card goes out.
    bridgeState.jobs=[{...keptJobs[0],status:'completed',completedAt:Date.now(),progress:null},{...running,status:'completed',completedAt:Date.now(),progress:null}];
    await held(()=>assigns.length===sentBefore+1,'automatic mode carries on once Waiting on You has room');
    assert.equal(assigns.at(-1).url,'https://jobs.example.test/c');
    await manager.webContents.executeJavaScript('document.querySelector("#extension-autopilot").click()');
    await held(()=>data[1].autoPilot===0,'automatic mode is off again');
    await manager.webContents.executeJavaScript(`(()=>{const box=document.querySelector('#extension-wait-limit');box.value='';box.dispatchEvent(new Event('change'));})()`);
    await held(()=>data[1].autoWaitLimit===0,'an empty limit is no limit');
    await manager.webContents.executeJavaScript(`(()=>{const box=document.querySelector('#extension-job-links');box.value=['https://jobs.example.test/a','https://jobs.example.test/b'].join(String.fromCharCode(10));box.dispatchEvent(new Event('input'));document.querySelector('#extension-save-links').click();})()`);
    await held(()=>(data[1].extensionJobLinks||[]).length===2,'the links are back as they were');
    bridgeState.jobs=keptJobs;
    console.log('PASS: a job moving to Waiting on You raises a notification, and automatic mode pauses while Waiting on You is at its limit.');
    // Two windows, two people's applications at once: the profile's board belongs to one window
    // at a time, so the same job is never sent twice. The other window says who has it and keeps
    // every step pressable by hand.
    heldElsewhere=true;
    await wait(manager,'!document.querySelector("#extension-driving-note").hidden');
    assert.match(await manager.webContents.executeJavaScript('document.querySelector("#extension-driving-note").textContent'),/Another window/);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-autopilot").disabled && document.querySelector("#extension-autopilot-count").disabled'),true);
    // It cannot even be switched on here, so this window cannot start sending behind the other.
    await manager.webContents.executeJavaScript('document.querySelector("#extension-autopilot").click()');
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#extension-autopilot").checked'),false,'automatic mode started in a window that does not hold the profile');
    heldElsewhere=false;
    await wait(manager,'document.querySelector("#extension-driving-note").hidden && !document.querySelector("#extension-autopilot").disabled');
    console.log('PASS: a profile runs by itself in one window only, and is handed back when that window lets it go.');
    bridgeState.connections=[];bridgeState.jobs=[];
    // One bar for both modes: the profile, Manual or Auto, and its template and settings.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#ws-mode-auto").getAttribute("aria-checked")+","+document.querySelector("#ws-mode-manual").getAttribute("aria-checked")'),'true,false');
    assert.equal(await manager.webContents.executeJavaScript('getComputedStyle(document.querySelector("#ws-template-btn")).display!=="none" && getComputedStyle(document.querySelector("#subtitle").parentElement).display'),'none');
    await manager.webContents.executeJavaScript('document.querySelector("#ws-edit-profile").click()');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#profile-extension-mode").checked'),true);
    // The employer-name switch starts off for a profile that never set it, and saves when turned on.
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#use-json-employer-names").checked'),false);
    await manager.webContents.executeJavaScript('document.querySelector("#use-json-employer-names").click()');
    await manager.webContents.executeJavaScript('document.querySelector("#profile-manual-mode").click();document.querySelector("#save-profile").click()');
    await wait(manager,'!document.querySelector("#manual-workspace").hidden && document.querySelector("#extension-workspace").hidden');
    assert.equal(data.find(p=>p.id==='extension').applicationMode,'manual');
    assert.equal(data.find(p=>p.id==='extension').useJsonEmployerNames,true);
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#ws-mode-manual").getAttribute("aria-checked")'),'true');
    // The bar's Auto switch goes back to the board and saves the mode on the profile.
    await manager.webContents.executeJavaScript('document.querySelector("#ws-mode-auto").click()');
    await wait(manager,'document.querySelector("#manual-workspace").hidden && !document.querySelector("#extension-workspace").hidden');
    assert.equal(data.find(p=>p.id==='extension').applicationMode,'extension');
    // Template, from the bar, in Auto mode too: the picker, and Back returns to the profile.
    await manager.webContents.executeJavaScript('document.querySelector("#ws-template-btn").click()');
    await wait(manager,'document.body.dataset.view==="picker"');
    assert.equal(await manager.webContents.executeJavaScript('document.querySelector("#picker-back-btn").textContent'),'← Back');
    await manager.webContents.executeJavaScript('document.querySelector("#picker-back-btn").click()');
    await wait(manager,'document.body.dataset.view==="workspace" && !document.querySelector("#extension-workspace").hidden');
    // And Manual again, for the rest of this check.
    await manager.webContents.executeJavaScript('document.querySelector("#ws-mode-manual").click()');
    await wait(manager,'!document.querySelector("#manual-workspace").hidden && document.querySelector("#extension-workspace").hidden');
    assert.equal(data.find(p=>p.id==='extension').applicationMode,'manual');
    const promptFocus = await manager.webContents.executeJavaScript('document.querySelector("#application-answer-prompt").focus();getComputedStyle(document.querySelector("#application-answer-prompt")).borderColor');
    assert.ok(promptFocus);
    assert.deepEqual(errors,[]);
    console.log('PASS: app startup, live dashboard, a card per linked browser, profile mode editing, and manual workspace routing.');
    const {renderExtensionResume} = require('../src/main/extension-render');
    const {buildDocx} = require('../src/main/docx');
    const Resume = require('../src/shared/resume');
    const profile = {id:'export',firstName:'Test',workHistory:[{company:'Employer'}],education:[]};
    const resume = Resume.seed(profile);resume.company='Acme';resume.summary='Built reliable systems.';
    const html = renderExtensionResume(profile,resume);
    const pdfWin = await windowFor();await pdfWin.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
    const pdf = await pdfWin.webContents.printToPDF({printBackground:true,pageSize:'A4'});
    const docx = buildDocx(profile,resume,{});
    assert.equal(pdf.subarray(0,4).toString(),'%PDF');assert.equal(docx.subarray(0,2).toString(),'PK');
    console.log('PASS: native Chromium PDF rendering and Word DOCX generation from extension resume data.');
  } finally {
    for(const win of windows) if(!win.isDestroyed())win.destroy();
  }
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
app.on('will-quit',()=>{
  // Only remove the unique temporary directory created by this test.
  if(path.dirname(temp)===path.resolve(os.tmpdir()) && path.basename(temp).startsWith('resume-extension-ui-')) {
    try{fs.rmSync(temp,{recursive:true,force:true});}catch(_){}
  }
});
