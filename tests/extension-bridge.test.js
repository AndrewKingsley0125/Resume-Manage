const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createExtensionBridge} = require('../src/main/extension-bridge');
const {buildPrompt} = require('../src/main/prompt');
const {renderExtensionResume} = require('../src/main/extension-render');
const Resume = require('../src/shared/resume');
const origin = 'chrome-extension://' + 'a'.repeat(32);
const profiles = [{id:'p1',firstName:'Test',applicationMode:'extension',extensionJobLinks:['https://example.com/job'],workHistory:[{company:'Employer'}],education:[],applicationDetails:{gender:'Man',answerPrompt:'Two sentences.'},ssn:'DO NOT SHARE'},
  {id:'p2',firstName:'Other',lastName:'Person',applicationMode:'extension',extensionJobLinks:['https://example.com/job'],workHistory:[{company:'Employer'}],education:[]}];
async function service(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'resume-bridge-test-'));
  const bridge = createExtensionBridge({statePath:path.join(dir,'state.json'),getProfiles:() => profiles,buildPrompt,exportResume:async (profile,response) => ({resume:Resume.parse(response,profile),files:{path:'resume.pdf',docxPath:'resume.docx',jdPath:'JD.txt'}}),...extra});
  const address = await bridge.start(0);
  t.after(async () => {await bridge.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const send = async (route, body, token, requestOrigin = origin) => {
    const result = await fetch(`http://127.0.0.1:${address.port}` + route,{method:body === undefined ? 'GET':'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token}:{})},body:body === undefined ? undefined:JSON.stringify(body)});
    return {status:result.status,body:await result.json()};
  };
  const pair = async name => (await send('/v1/pair',{code:bridge.dashboard('p1').pairingCode,name})).body;
  return {bridge,send,pair,dir};
}
test('local bridge requires extension origin, pairing code, and bearer authentication', async t => {
  const s = await service(t);
  assert.equal((await s.send('/v1/state')).status,401);
  assert.equal((await s.send('/v1/state',undefined,undefined,'https://evil.example')).status,403);
  assert.equal((await s.send('/v1/pair',{code:'wrong'})).status,403);
  const client = await s.pair('Chrome One');
  assert.ok(client.token);
  const state = await s.send('/v1/state',undefined,client.token);
  assert.equal(state.status,200);assert.equal(state.body.client.name,'Chrome One');
  assert.equal((await s.send('/v1/state',undefined,client.token,'chrome-extension://'+'b'.repeat(32))).status,401);
  assert.equal((await s.send('/v1/state',undefined,client.token,'')).status,200);
  assert.equal((await s.send('/v1/state',undefined,undefined,'')).status,401);
  assert.equal((await s.send('/v1/pair',{code:s.bridge.dashboard('p1').pairingCode},undefined,'')).status,403);
  assert.ok(!JSON.stringify(s.bridge.dashboard()).includes(client.token));
  assert.ok(!fs.readFileSync(path.join(s.dir,'state.json'),'utf8').includes(client.token));
});
test('eight-slot limit is enforced and unlinking revokes access', async t => {
  const s = await service(t);let first;
  for(let i=0;i<8;i++) {const client = await s.pair('Client '+i);if(!first)first=client;assert.ok(client.id);}
  assert.equal((await s.send('/v1/pair',{code:s.bridge.dashboard('p1').pairingCode})).status,409);
  s.bridge.unlink(first.id);
  assert.equal((await s.send('/v1/state',undefined,first.token)).status,401);
  assert.ok((await s.pair('Replacement')).token);
});
test('job ownership, JD transfer, export, and explicit completion work together', async t => {
  const s = await service(t);
  const one = await s.pair('One'), two = await s.pair('Two');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  assert.throws(() => s.bridge.assign('p1','https://elsewhere.example/job',one.id), /Save this job/);
  assert.throws(() => s.bridge.assign('p1','https://example.com/job',one.id), /already assigned/);
  assert.equal((await s.send('/v1/state',undefined,two.token)).body.jobs.length,0);
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,two.token)).status,404);
  const detail = await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',title:'Engineer',description:'Build services for caf\u00e9 customers.'},one.token);
  assert.ok(detail.body.resumePrompt.includes('caf\u00e9 customers'));
  assert.ok(!detail.body.resumePrompt.includes('[PASTE THE JOB DESCRIPTION HERE]'));
  // The company rule comes after the JD, so ChatGPT leaves a company the JD does not name blank.
  assert.ok(detail.body.resumePrompt.indexOf('HIRING COMPANY RULE') > detail.body.resumePrompt.indexOf('café customers'));
  assert.match(detail.body.resumePrompt,/return exactly "company": ""/);
  assert.ok(!JSON.stringify(detail.body.profile).includes('DO NOT SHARE'));
  const invalid = await s.send('/v1/jobs/'+job.id+'/resume',{response:'invalid'},one.token);
  assert.equal(invalid.status,400);
  const resume = Resume.seed(profiles[0]);resume.company='Acme';resume.summary='Valid summary.';
  const exported = await s.send('/v1/jobs/'+job.id+'/resume',{response:'```json\n'+JSON.stringify(resume)+'\n```'},one.token);
  assert.equal(exported.status,200);assert.equal(exported.body.files.docx,'resume.docx');  assert.equal((await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},one.token)).status,409);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/complete',{},one.token)).status,400);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/complete',{confirmed:true},one.token)).body.status,'completed');
});
test('extension exports render the same template system without a renderer window', () => {
  const profile = {...profiles[0],templateId:'classic'};
  const data = Resume.seed(profile);data.summary='Safe <script> text';
  const html = renderExtensionResume(profile,data);
  assert.ok(html.includes('<!DOCTYPE html>'));
  assert.ok(html.includes('Employer'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('assignment notifications wake a waiting extension and stay scoped to its connection', async t => {
  const s=await service(t), one=await s.pair('One'), two=await s.pair('Two');
  const waiting=s.send('/v1/events?after=',undefined,one.token);
  const job=s.bridge.assign('p1','https://example.com/job',one.id);
  const event=await waiting;assert.equal(event.status,200);assert.equal(event.body.jobs[0].id,job.id);assert.equal(event.body.cursor,job.id);
  assert.equal((await s.send('/v1/state',undefined,two.token)).body.jobs.length,0);
});

test('DOCX retrieval serves only the assigned job generated file to its linked extension',async t=>{
  let docxPath;
  const s=await service(t,{exportResume:async(profile,response)=>({resume:Resume.parse(response,profile),files:{path:'resume.pdf',docxPath,folder:path.dirname(docxPath)}})});
  const owner=await s.pair('Owner'),other=await s.pair('Other');
  const job=s.bridge.assign('p1','https://example.com/job',owner.id);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/docx',undefined,owner.token)).status,409);
  docxPath=path.join(s.dir,'resume.docx');
  const resume=Resume.seed(profiles[0]);resume.company='Acme';
  const content=require('../src/main/docx').buildDocx(profiles[0],resume,{});fs.writeFileSync(docxPath,content);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',description:'Build services'},owner.token);
  await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},owner.token);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/docx',undefined,other.token)).status,404);
  const result=await s.send('/v1/jobs/'+job.id+'/docx',undefined,owner.token);
  assert.equal(result.status,200);assert.equal(result.body.name,'resume.docx');assert.deepEqual(Buffer.from(result.body.base64,'base64'),content);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/docx?path=another-file',undefined,owner.token)).status,404);
  // It says which resume it is, and that it was written from the job description the job holds
  // now, so the right file going to the job site can be checked rather than assumed.
  assert.equal(result.body.resume.company,'Acme');
  assert.equal(result.body.fromCurrentJd,true);
  assert.ok(result.body.exportedAt>0);
  // Handing it over is recorded in the job's own history.
  assert.match((s.bridge.dashboard('p1').jobs.find(j=>j.id===job.id).events||[]).map(event=>event.text).join(' | '),/resume\.docx handed to Owner for upload: .*Acme/);
  // The job description cannot change behind the resume's back: once the files exist a new JD
  // is refused, so an uploaded resume always belongs to the description it was written from,
  // and the served file says so.
  const reread=await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',description:'Build something else entirely'},owner.token);
  assert.equal(reread.status,409);assert.match(reread.body.error,/already exported/);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/docx',undefined,owner.token)).body.fromCurrentJd,true);
  // A DOCX that is no longer the file this job exported is refused, never uploaded in its name.
  fs.writeFileSync(docxPath,Buffer.concat([content,Buffer.from('tampered')]));
  const changed=await s.send('/v1/jobs/'+job.id+'/docx',undefined,owner.token);
  assert.equal(changed.status,409);assert.match(changed.body.error,/not the file on disk/);
});

test('the PDF is served like the DOCX, and the profile says which one uploads use', async t => {
  let folder;
  const s=await service(t,{exportResume:async(profile,response)=>({resume:Resume.parse(response,profile),files:{path:path.join(folder,'resume.pdf'),docxPath:path.join(folder,'resume.docx'),folder}})});
  folder=s.dir;
  const owner=await s.pair('Owner');
  const job=s.bridge.assign('p1','https://example.com/job',owner.id);
  // Nothing exported yet: neither file is there to hand over.
  assert.equal((await s.send('/v1/jobs/'+job.id+'/pdf',undefined,owner.token)).status,409);
  const pdf=Buffer.from('%PDF-1.4 sample'), resume={...Resume.seed(profiles[0]),company:'Acme',title:'Engineer'};
  fs.writeFileSync(path.join(folder,'resume.pdf'),pdf);
  fs.writeFileSync(path.join(folder,'resume.docx'),require('../src/main/docx').buildDocx(profiles[0],resume,{}));
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',description:'Build services.'},owner.token);
  await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},owner.token);
  const served=await s.send('/v1/jobs/'+job.id+'/pdf',undefined,owner.token);
  assert.equal(served.status,200);assert.equal(served.body.name,'resume.pdf');assert.equal(served.body.type,'application/pdf');
  assert.deepEqual(Buffer.from(served.body.base64,'base64'),pdf);assert.equal(served.body.resume.company,'Acme');
  assert.match((s.bridge.dashboard('p1').jobs.find(j=>j.id===job.id).events||[]).map(event=>event.text).join(' | '),/resume\.pdf handed to Owner for upload/);
  // DOCX unless the profile chose PDF; anything else is DOCX.
  const detail=async()=>(await s.send('/v1/jobs/'+job.id,undefined,owner.token)).body;
  assert.equal((await detail()).uploadFormat,'docx');
  profiles[0].uploadFormat='pdf';t.after(()=>{delete profiles[0].uploadFormat;});
  assert.equal((await detail()).uploadFormat,'pdf');
  profiles[0].uploadFormat='exe';
  assert.equal((await detail()).uploadFormat,'docx');
  // A PDF changed on disk since it was exported is refused, as a changed DOCX is.
  fs.writeFileSync(path.join(folder,'resume.pdf'),Buffer.concat([pdf,Buffer.from('tampered')]));
  const changed=await s.send('/v1/jobs/'+job.id+'/pdf',undefined,owner.token);
  assert.equal(changed.status,409);assert.match(changed.body.error,/PDF exported for this job is not the file on disk/);
});

test('a resume exported from an unmatched reply is marked, and the DOCX served says so', async t => {
  let docxPath;
  const s=await service(t,{exportResume:async(profile,response)=>({resume:Resume.parse(response,profile),files:{path:'resume.pdf',docxPath,folder:path.dirname(docxPath)}})});
  const owner=await s.pair('Owner');
  const job=s.bridge.assign('p1','https://example.com/job',owner.id);
  docxPath=path.join(s.dir,'resume.docx');
  const resume={...Resume.seed(profiles[0]),company:'Acme',title:'Engineer',summary:'Valid summary.'};
  fs.writeFileSync(docxPath,require('../src/main/docx').buildDocx(profiles[0],resume,{}));
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',description:'Build services.'},owner.token);
  // Full auto with resume review off exports the newest reply in the job's own chat even when
  // it cannot be matched to the request it was sent for. That is recorded, not hidden.
  await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume),source:'unmatched'},owner.token);
  const served=await s.send('/v1/jobs/'+job.id+'/docx',undefined,owner.token);
  assert.equal(served.status,200);
  assert.equal(served.body.source,'unmatched');
  assert.equal(served.body.resume.title,'Engineer');
  const events=s.bridge.dashboard('p1').jobs.find(j=>j.id===job.id).events || [];
  const note=events.find(event=>/^Resume written from/.test(event.text));
  assert.ok(note,JSON.stringify(events.map(event=>event.text)));
  assert.equal(note.level,'attention');assert.match(note.text,/could not be matched/);
});

test('automatic mode runs hands-off: no resume review and Submit is clicked, whatever is saved', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const saved = {review:profiles[0].fullAutoReviewResume, submit:profiles[0].autoSubmit, autoPilot:profiles[0].autoPilot};
  t.after(() => Object.assign(profiles[0],{fullAutoReviewResume:saved.review, autoSubmit:saved.submit, autoPilot:saved.autoPilot}));
  // The profile's own switches: stop to review each resume, and never click Submit.
  Object.assign(profiles[0],{fullAutoReviewResume:true, autoSubmit:false, autoPilot:0});
  const off = await s.send('/v1/jobs/'+job.id,undefined,one.token);
  assert.equal(off.body.fullAutoReviewResume,true);assert.equal(off.body.autoSubmit,false);
  // Automatic mode on: the browser is told to carry on without review and to submit, so a job
  // it runs never waits for a person. The saved switches are untouched underneath.
  profiles[0].autoPilot = 2;
  const on = await s.send('/v1/jobs/'+job.id,undefined,one.token);
  assert.equal(on.body.fullAutoReviewResume,false);assert.equal(on.body.autoSubmit,true);
  assert.equal(profiles[0].fullAutoReviewResume,true);assert.equal(profiles[0].autoSubmit,false);
  // A nonsense limit is no limit at all.
  profiles[0].autoPilot = -3;
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.autoSubmit,false);
});

test("the browser is told whether a finished job deletes its own ChatGPT conversation", async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const saved = profiles[0].deleteChat, savedAuto = profiles[0].autoPilot;
  t.after(() => Object.assign(profiles[0],{deleteChat:saved, autoPilot:savedAuto}));
  // A profile that has never set it: the conversation goes when the job ends.
  delete profiles[0].deleteChat;
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.deleteChat,true);
  // Turned off, the conversation is kept, and automatic mode does not override that: it is
  // not one of the switches automatic mode decides.
  profiles[0].deleteChat = false;
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.deleteChat,false);
  profiles[0].autoPilot = 2;
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.deleteChat,false);
});

test('a job ended as failed keeps the reason the browser gave, on the card and in its history', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',title:'Engineer',description:'Build services.'},one.token);
  // ChatGPT would not write a resume for a job that demands a clearance: there is nothing to
  // apply with, so the browser ends it as Failed with that reason rather than waiting for a person.
  const reason = `No resume for this job: the job requires a security clearance - ChatGPT said: "I can't create a resume for this role."`;
  const ended = await s.send('/v1/jobs/'+job.id+'/complete',{confirmed:true,outcome:'failed',reason},one.token);
  assert.equal(ended.status,200);
  const after = s.bridge.dashboard('p1').jobs.find(item => item.id === job.id);
  assert.equal(after.status,'completed');assert.equal(after.outcome,'failed');
  assert.equal(after.failure.message,reason);
  assert.match((after.events || []).map(event => event.text).join(' | '),/Marked failed: No resume for this job: the job requires a security clearance/);
});

test('each browser runs one profile: its own pairing code links it, and other profiles cannot send to it', async t => {
  const s = await service(t);
  const pairWith = async (name, profileId) => (await s.send('/v1/pair',{code:s.bridge.dashboard(profileId).pairingCode,name})).body;
  // There is no app-wide code: only a profile's own code links a browser.
  assert.equal(s.bridge.dashboard().pairingCode,'');
  assert.equal((await s.send('/v1/pair',{code:'',name:'No profile'})).status,403);
  assert.notEqual(s.bridge.dashboard('p1').pairingCode, s.bridge.dashboard('p2').pairingCode);
  const tony = await pairWith('Tony Chrome','p1'), other = await pairWith('Other Chrome','p2');
  const byId = id => s.bridge.dashboard().connections.find(c => c.id === id);
  assert.equal(byId(tony.id).profileId,'p1');assert.equal(byId(other.id).profileId,'p2');
  // The extension is told which profile it runs.
  assert.equal((await s.send('/v1/state',undefined,tony.token)).body.client.profileName,'Test');
  // A profile cannot send to another profile's browser.
  assert.throws(() => s.bridge.assign('p2','https://example.com/job',tony.id), /runs Test's jobs/);
  s.bridge.assign('p1','https://example.com/job',tony.id);
  assert.equal((await s.send('/v1/state',undefined,other.token)).body.jobs.length,0);
  // A new code for one profile does not change the other's, and the old code stops working.
  const before = s.bridge.dashboard('p1').pairingCode, otherCode = s.bridge.dashboard('p2').pairingCode;
  s.bridge.rotateCode('p1');
  assert.notEqual(s.bridge.dashboard('p1').pairingCode, before);
  assert.equal(s.bridge.dashboard('p2').pairingCode, otherCode);
  assert.equal((await s.send('/v1/pair',{code:before,name:'Late'})).status,403);
});
test('browsers linked before profiles had their own codes take the profile of their last job, or are removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'resume-bridge-legacy-'));
  try {
    const statePath = path.join(dir,'state.json');
    fs.writeFileSync(statePath, JSON.stringify({connections:[{id:'used',name:'Used Chrome',tokenHash:'x'},{id:'idle',name:'Idle Chrome',tokenHash:'y'}],
      jobs:[{id:'j1',profileId:'p1',connectionId:'used',url:'https://example.com/a',status:'completed',createdAt:1},{id:'j2',profileId:'p2',connectionId:'used',url:'https://example.com/b',status:'completed',createdAt:2}]}));
    const bridge = createExtensionBridge({statePath,getProfiles:() => profiles,buildPrompt,exportResume:async () => ({})});
    const connections = bridge.dashboard('p1').connections;
    assert.deepEqual(connections.map(c => [c.id,c.profileId]),[['used','p2']]);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('a job reports what it is doing now, and the app keeps it for its status view', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const sent = await s.send('/v1/jobs/'+job.id+'/progress',{text:'Needs you: solve the CAPTCHA on the job page',level:'attention'},one.token);
  assert.equal(sent.status,200);
  const kept = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).progress;
  assert.equal(kept.text,'Needs you: solve the CAPTCHA on the job page');assert.equal(kept.level,'attention');assert.ok(kept.at);
  // An unknown level is stored as idle; another browser cannot report for this job.
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Working',level:'panic'},one.token);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).progress.level,'idle');
  const other = await s.pair('Other');
  assert.equal((await s.send('/v1/jobs/'+job.id+'/progress',{text:'x'},other.token)).status,404);
});

test('a company entered when exporting is saved on a job that has none', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  const resume = {...Resume.seed(profiles[0]),company:'',summary:'Valid summary.'};
  const typed = await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume),company:'Typed Co'},one.token);
  assert.equal(typed.status,200,JSON.stringify(typed.body));assert.equal(typed.body.company,'Typed Co');
});

// Whatever started it - you, Full auto, or automatic mode - a resume whose JSON names no
// hiring company is not exported: the company is the resume's heading and the name of the folder
// the job's files live in, so the job waits for you to type it instead of becoming "No company".
test('a resume naming no company is not exported: the job waits for you to type one', async t => {
  const exported = [];
  const s = await service(t,{exportResume:async(profile,response,job) => {
    const parsed = Resume.parse(response,profile);
    const company = String(job.company || '').trim() || String(parsed.company || '').trim();
    if(!company) return {error:'This job has no hiring company yet.', code:'COMPANY_NEEDED'};
    exported.push(company);
    return {resume:{...parsed,company}, files:{path:'resume.pdf',docxPath:'resume.docx',jdPath:'JD.txt',folder:company}};
  }});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  const resume = {...Resume.seed(profiles[0]),company:'',summary:'Valid summary.'};
  const refused = await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},one.token);
  assert.equal(refused.status,409,JSON.stringify(refused.body));
  assert.equal(refused.body.code,'COMPANY_NEEDED');
  assert.deepEqual(exported,[]);
  // It needs you, but nothing went wrong: no failure, and the reason is on the job.
  const waiting = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  assert.equal(waiting.failure,null);
  assert.equal(waiting.exported,false);
  assert.match(waiting.error,/hiring company/i);
  assert.match(waiting.events.at(-1).text,/names no hiring company/i);
  assert.equal(waiting.events.at(-1).level,'attention');
  // Typing it carries the job on by itself: Full auto is sent to its browser, with the resume
  // ChatGPT already wrote still waiting in the extension.
  s.bridge.setCompany('p1',job.id,'Typed Co');
  const started = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  assert.deepEqual(started.commands.map(c => c.action),['fullAuto']);
  assert.equal(started.error,'');
  const done = await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},one.token);
  assert.equal(done.status,200,JSON.stringify(done.body));
  assert.deepEqual(exported,['Typed Co']);
});

test('a company already taken by another application is refused as you type it', async t => {
  const s = await service(t,{companyTaken:(profile,company) => company === 'Taken Co' ? 'A folder named "Taken Co" already exists in this save folder.' : ''});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  assert.throws(() => s.bridge.setCompany('p1',job.id,'Taken Co'),/already exists/);
  // Refused means nothing was kept: the job still has no company, and you can type another.
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).company,'');
  s.bridge.setCompany('p1',job.id,'Free Co');
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).company,'Free Co');
});

// Multiple monitors: the browser opens each job's window on the screen the app is on, instead
// of wherever Chrome last had focus. The app's screen travels with every state the browser reads.
test('the screen the app is on is sent to the browser, and only as plain numbers', async t => {
  let area = {left:1920, top:0, width:2560, height:1400};
  const s = await service(t,{appArea:() => area});
  const one = await s.pair('One');
  const state = await s.send('/v1/state',undefined,one.token);
  assert.deepEqual(state.body.appArea,{left:1920,top:0,width:2560,height:1400});
  // No window yet, a screen of no size, or a reader that throws: the browser is told nothing
  // and chooses for itself, as it did before.
  area = null;
  assert.equal((await s.send('/v1/state',undefined,one.token)).body.appArea,null);
  area = {left:0, top:0, width:0, height:900};
  assert.equal((await s.send('/v1/state',undefined,one.token)).body.appArea,null);
  area = {left:'x', top:0, width:1200, height:900};
  assert.equal((await s.send('/v1/state',undefined,one.token)).body.appArea,null);
});

// The password job sites are signed in with travels on its own, only when a job asks for it at
// a sign-in page: it is never part of a job's details, and the job records that it was used.
test('sign-in details are given only when asked for, and never with the job', async t => {
  const s = await service(t,{sitePassword:profileId => profileId === 'p1' ? 'kept-secret' : ''});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  // Nothing that carries the job carries the password.
  const detail = await s.send('/v1/jobs/'+job.id,undefined,one.token);
  assert.equal(JSON.stringify(detail.body).includes('kept-secret'),false);
  assert.equal(JSON.stringify(s.bridge.dashboard('p1')).includes('kept-secret'),false);
  const asked = await s.send('/v1/jobs/'+job.id+'/credentials',undefined,one.token);
  assert.equal(asked.status,200,JSON.stringify(asked.body));
  assert.equal(asked.body.password,'kept-secret');
  assert.equal(asked.body.email,'');
  // Using it is written into the job's history, without the password itself.
  const after = s.bridge.dashboard('p1').jobs.find(item => item.id === job.id);
  assert.match(after.events.at(-1).text,/Sign-in details given to/);
  assert.equal(after.events.at(-1).text.includes('kept-secret'),false);
});

test('a profile with no saved password is told to sign in itself', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const asked = await s.send('/v1/jobs/'+job.id+'/credentials',undefined,one.token);
  assert.equal(asked.status,409);
  assert.match(asked.body.error,/No sign-in password/);
});

// Closing the app closes the windows it had a browser open. Every browser still connected is
// told, and the app waits only a moment: one that does not answer keeps its windows rather than
// holding the app open.
test('closing tells the browsers, and waits only a moment for them', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  // A browser waiting on the events channel hears it there.
  const waiting = s.send('/v1/events?after=',undefined,one.token);
  const told = s.bridge.closeBrowserWindows({within:1500});
  const heard = await waiting;
  assert.equal(heard.status,200);
  assert.equal(heard.body.closing,true,'the browser was not told the app is closing');
  // Saying so lets the app close at once, rather than waiting out its own limit.
  const started = Date.now();
  await s.send('/v1/closed',{ok:true},one.token);
  await told;
  assert.ok(Date.now()-started < 1400,'the app waited although the browser had answered');
});

test('a browser that never answers does not hold the app open', async t => {
  const s = await service(t);
  await s.pair('Silent');
  const started = Date.now();
  await s.bridge.closeBrowserWindows({within:600});
  const waited = Date.now()-started;
  assert.ok(waited >= 500 && waited < 3000, `waited ${waited}ms`);
});

test('the company you typed is the one the resume export is given', async t => {
  const seen = [];
  // As the app's exporter does: the company typed for this job wins over the resume JSON's,
  // and names the folder the resume is written to.
  const s = await service(t,{exportResume:async(profile,response,job) => {
    seen.push(job.company);
    const parsed = Resume.parse(response,profile);
    const company = String(job.company || '').trim() || String(parsed.company || '').trim();
    return {resume:{...parsed,company}, files:{path:'resume.pdf',docxPath:'resume.docx',jdPath:'JD.txt',folder:company || 'No company - Engineer'}};
  }});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  // Typed in the app (the company dialog, or the company on the card) while ChatGPT wrote the
  // resume. The export must be given it, not export under "No company - ..." instead.
  s.bridge.setCompany('p1',job.id,'Typed Co');
  const resume = {...Resume.seed(profiles[0]),company:'',summary:'Valid summary.'};
  const done = await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},one.token);
  assert.equal(done.status,200,JSON.stringify(done.body));
  assert.deepEqual(seen,['Typed Co']);
  const after = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  assert.equal(after.company,'Typed Co');
  // The exported resume itself carries that company, so the folder is named after it.
  assert.equal(done.body.resume.company,'Typed Co');
});

test('the app sends a job step to its browser, which runs it and reports back', async t => {
  const s = await service(t), one = await s.pair('One'), other = await s.pair('Other');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const before = (await s.send('/v1/state',undefined,one.token)).body.cursor;
  // A waiting browser wakes up for the command.
  const waiting = s.send('/v1/events?after='+encodeURIComponent(before),undefined,one.token);
  s.bridge.command('p1',job.id,'auto');
  const woke = await waiting;
  assert.notEqual(woke.body.cursor,before);
  const queued = woke.body.jobs[0].commands;
  assert.equal(queued.length,1);assert.equal(queued[0].action,'auto');
  // The same step cannot be queued twice; unknown steps and other profiles are refused.
  assert.throws(() => s.bridge.command('p1',job.id,'auto'), /already waiting/);
  assert.throws(() => s.bridge.command('p1',job.id,'submit'), /Unknown command/);
  assert.throws(() => s.bridge.command('p2',job.id,'auto'), /not found/);
  // Confirming a resume can carry the JSON as you edited it in the review; other steps carry nothing.
  s.bridge.command('p1',job.id,'confirmResume',{response:' {"summary":"Edited"} '});
  s.bridge.command('p1',job.id,'scan',{response:'ignored'});
  const withEdit = (await s.send('/v1/state',undefined,one.token)).body.jobs[0].commands;
  assert.equal(withEdit.find(c => c.action === 'confirmResume').response,'{"summary":"Edited"}');
  assert.ok(!('response' in withEdit.find(c => c.action === 'scan')));
  for (const c of withEdit.filter(c => c.action !== 'auto')) await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:c.id,ok:true,message:'Done.'},one.token);
  // Only the job's own browser can report the result.
  assert.equal((await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:queued[0].id,ok:true,message:'Done.'},other.token)).status,404);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:queued[0].id,ok:true,message:'Auto-fill finished.'},one.token)).status,200);
  const after = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  assert.deepEqual(after.commands,[]);
  assert.equal(after.lastCommand.action,'auto');assert.equal(after.lastCommand.ok,true);assert.equal(after.lastCommand.message,'Auto-fill finished.');
  // Marking ended still accepts its own result afterwards.
  s.bridge.command('p1',job.id,'complete');
  const done = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).commands[0];
  await s.send('/v1/jobs/'+job.id+'/complete',{confirmed:true},one.token);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:done.id,ok:true,message:'Ended.'},one.token)).status,200);
  assert.throws(() => s.bridge.command('p1',job.id,'auto'), /has ended/);
});

test('showing a job window from its card leaves no result line unless it fails', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const run = async ok => {
    s.bridge.command('p1',job.id,'focus');
    const queued = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).commands[0];
    await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:queued.id,ok,message:ok ? 'Showing this job in Chrome.' : "This job's window was closed. Click Reopen."},one.token);
    return s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).lastCommand;
  };
  assert.equal(await run(true),null);
  assert.deepEqual((({action,ok,message}) => ({action,ok,message}))(await run(false)),{action:'focus',ok:false,message:"This job's window was closed. Click Reopen."});
});

test('the resume waiting for review reaches the app, and is dropped once it no longer waits', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const kept = () => s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).pendingResume;
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Needs you: review the resume ChatGPT wrote',level:'attention',key:'confirm-resume',pendingResume:'{"title":"Engineer"}'},one.token);
  assert.equal(kept(),'{"title":"Engineer"}');
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Auto-filling page 1',level:'busy',key:'auto-filling',pendingResume:'{"ignored":true}'},one.token);
  assert.equal(kept(),'');
  // Showing details changes nothing in the job, so a success leaves no result line.
  s.bridge.command('p1',job.id,'details');
  const queued = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).commands[0];
  await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:queued.id,ok:true,message:'Showing details.'},one.token);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).lastCommand,null);
});

test('each job keeps a short history of what happened, for its card in the app', async t => {
  const s = await service(t), one = await s.pair('Work Chrome');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/status',{status:'tabs-opened'},one.token);
  s.bridge.command('p1',job.id,'auto');
  const queued = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).commands[0];
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Needs you: solve the CAPTCHA on the job page',level:'attention',key:'waiting-on-page'},one.token);
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Needs you: solve the CAPTCHA on the job page',level:'attention',key:'waiting-on-page'},one.token);
  await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:queued.id,ok:false,message:'The page could not be read.'},one.token);
  await s.send('/v1/jobs/'+job.id+'/complete',{confirmed:true,outcome:'submitted'},one.token);
  const events = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).events;
  assert.deepEqual(events.map(e => e.text),['Sent to Work Chrome','Job window opened','You started: Auto-fill','Needs you: solve the CAPTCHA on the job page','Auto-fill: The page could not be read.','Marked ended']);
  assert.deepEqual(events.map(e => e.level),['info','info','info','attention','error','info']);
  assert.ok(events.every(e => typeof e.at === 'number'));
});

test('a job whose resume failed ends as Failed with its reason; one that went through ends as Ended', async t => {
  const s = await service(t), one = await s.pair('Work Chrome');
  const failed = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+failed.id+'/progress',{text:'Needs you: ChatGPT finished, but its reply has no resume JSON (it may have refused).',level:'attention',key:'chatgpt-error'},one.token);
  assert.match(s.bridge.dashboard('p1').jobs.find(j => j.id === failed.id).failure.message,/no resume JSON/);
  await s.send('/v1/jobs/'+failed.id+'/complete',{confirmed:true},one.token);
  const ended = s.bridge.dashboard('p1').jobs.find(j => j.id === failed.id);
  assert.equal(ended.outcome,'failed');assert.match(ended.failure.message,/no resume JSON/);
  // A Full auto stop that only needs you (no company yet) is not a failure.
  const asked = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+asked.id+'/progress',{text:'Needs you: The hiring company is not named in the job description.',level:'attention',key:'full-auto-blocked',stage:'resume'},one.token);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === asked.id).failure,null);
  await s.send('/v1/jobs/'+asked.id+'/progress',{text:'Needs you: The resume could not be exported: disk full',level:'attention',key:'full-auto-blocked',stage:'resume',failed:true},one.token);
  assert.match(s.bridge.dashboard('p1').jobs.find(j => j.id === asked.id).failure.message,/disk full/);
  // The company typed in the app is kept when the JD names none, and the resume uses it.
  s.bridge.setCompany('p1',asked.id,'Acme Corp');
  await s.send('/v1/jobs/'+asked.id+'/jd',{description:'Build things. '.repeat(30),company:'',title:'Engineer'},one.token);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === asked.id).company,'Acme Corp');
  assert.throws(() => s.bridge.setCompany('p1',asked.id,'  '),/Enter the hiring company/);
  await s.send('/v1/jobs/'+asked.id+'/resume',{response:JSON.stringify({...Resume.seed(profiles[0]),company:'Acme Corp',summary:'Valid summary.'})},one.token);
  const exported = s.bridge.dashboard('p1').jobs.find(j => j.id === asked.id);
  assert.equal(exported.failure,null,'a resume exported later clears the failure: '+JSON.stringify([exported.failure,exported.error,exported.status]));
  await s.send('/v1/jobs/'+asked.id+'/complete',{confirmed:true},one.token);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === asked.id).outcome,'submitted');
});

test('Start over removes the job and tells its browser to close its tabs and forget it', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const before = (await s.send('/v1/state',undefined,one.token)).body.cursor;
  const waiting = s.send('/v1/events?after='+encodeURIComponent(before),undefined,one.token);
  assert.deepEqual(s.bridge.reset('p1',job.id),{ok:true,url:'https://example.com/job'});
  // The link is back to Not sent: no job for it any more; the same link can be sent again.
  assert.equal(s.bridge.dashboard('p1').jobs.some(j => j.id === job.id),false);
  const woke = await waiting;
  assert.deepEqual(woke.body.cleanup,[job.id]);assert.notEqual(woke.body.cursor,before);
  assert.equal((await s.send('/v1/cleanup-done',{jobId:job.id},one.token)).status,200);
  assert.deepEqual((await s.send('/v1/state',undefined,one.token)).body.cleanup,[]);
  assert.ok(s.bridge.assign('p1','https://example.com/job',one.id).id);
  assert.throws(() => s.bridge.reset('p2',job.id), /not found/);
});

test('Start over of an exported job returns its resume folder for the app to delete', async t => {
  const folder = path.join(os.tmpdir(), 'Acme');
  const s = await service(t,{exportResume:async(profile,response)=>({resume:Resume.parse(response,profile),files:{path:'resume.pdf',docxPath:'resume.docx',folder}})});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const resume = Resume.seed(profiles[0]);resume.company = 'Acme';
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',description:'Build services'},one.token);
  await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify(resume)},one.token);
  assert.deepEqual(s.bridge.reset('p1',job.id),{ok:true,url:'https://example.com/job',folder});
});

test('the hiring company comes from the resume ChatGPT wrote, and a JD without one still exports', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  // The JD is sent without a company: none is read from the job site.
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  const named = await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify({...Resume.seed(profiles[0]),company:'Named By GPT',summary:'Valid summary.'})},one.token);
  assert.equal(named.status,200,JSON.stringify(named.body));assert.equal(named.body.company,'Named By GPT');
  const s2 = await service(t), two = await s2.pair('Two');
  const blank = s2.bridge.assign('p1','https://example.com/job',two.id);
  await s2.send('/v1/jobs/'+blank.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},two.token);
  const exported = await s2.send('/v1/jobs/'+blank.id+'/resume',{response:JSON.stringify({...Resume.seed(profiles[0]),company:'',summary:'Valid summary.'})},two.token);
  assert.equal(exported.status,200,JSON.stringify(exported.body));assert.equal(exported.body.company,'');assert.ok(exported.body.files);
});

test('a submission the site confirmed ends the job as submitted, with the reason in its history', async t => {
  const s = await service(t), one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'',title:'Engineer',description:'Build services.'},one.token);
  await s.send('/v1/jobs/'+job.id+'/resume',{response:JSON.stringify({...Resume.seed(profiles[0]),company:'Acme',summary:'Valid summary.'})},one.token);
  const done = await s.send('/v1/jobs/'+job.id+'/complete',{confirmed:true,outcome:'submitted',reason:'the site confirmed it ("thank you for applying")'},one.token);
  assert.equal(done.status,200,JSON.stringify(done.body));
  const saved = s.bridge.dashboard('p1').jobs.find(item => item.id === job.id);
  assert.equal(saved.status,'completed');assert.equal(saved.outcome,'submitted');
  assert.ok(JSON.stringify(saved).includes('Submitted: the site confirmed it'));
});
test('job detail tells the extension whether to click Submit itself', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.autoSubmit,false);
  profiles[0].autoSubmit = true;
  t.after(() => {delete profiles[0].autoSubmit;});
  assert.equal((await s.send('/v1/jobs/'+job.id,undefined,one.token)).body.autoSubmit,true);
});

test('a duplicate company folder is named as such and its code reaches the browser', async t => {
  const s = await service(t,{exportResume:async () => ({error:'A folder named "Acme" already exists in this save folder. Rename it or choose a different company name.', code:'DUPLICATE_FOLDER'})});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/jd',{company:'Acme',title:'Engineer',description:'Build services.'},one.token);
  const resume = JSON.stringify({company:'Acme',title:'Engineer',summary:'Built services.',skills:[],experience:[{company:'Employer',title:'Engineer',period:'2020',overview:'Did work.',contributions:[]}],education:[]});
  const refused = await s.send('/v1/jobs/'+job.id+'/resume',{response:resume},one.token);
  // The code travels with the refusal, so the browser can end the job on it instead of retrying.
  assert.equal(refused.status,409);
  assert.equal(refused.body.code,'DUPLICATE_FOLDER');
  assert.match(refused.body.error,/already exists in this save folder/);
  // The card and the job's history say what it was, not just "export failed".
  const shown = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  assert.match(shown.failure.message,/^Duplicate company folder: /);
  assert.ok(shown.events.some(event => /^Duplicate company folder: /.test(event.text) && event.level === 'error'),JSON.stringify(shown.events.map(e => e.text)));
  // Any other export failure stays a plain failure, worth retrying.
  const other = await service(t,{exportResume:async () => ({error:'Save folder does not exist: D:\gone'})});
  const two = await other.pair('Two');
  const second = other.bridge.assign('p1','https://example.com/job',two.id);
  await other.send('/v1/jobs/'+second.id+'/jd',{company:'Acme',title:'Engineer',description:'Build services.'},two.token);
  const plain = await other.send('/v1/jobs/'+second.id+'/resume',{response:resume},two.token);
  assert.equal(plain.status,400);
  assert.equal(plain.body.code,undefined);
  assert.match(other.bridge.dashboard('p1').jobs.find(j => j.id === second.id).failure.message,/^Resume export failed: /);
});

test('Stop is a step the app can send to a running job', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  s.bridge.command('p1',job.id,'stop');
  const queued = s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).commands;
  assert.deepEqual(queued.map(c => c.action),['stop']);
  // The browser is handed it like any other step, and it is named in the job's history.
  const state = await s.send('/v1/state',undefined,one.token);
  assert.deepEqual(state.body.jobs[0].commands.map(c => c.action),['stop']);
  assert.ok(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).events.some(event => event.text === 'You started: Stop'));
  assert.throws(() => s.bridge.command('p1',job.id,'halt'),/Unknown command/);
});

test('Stop shows at once, drops the steps still waiting, and late "working" news does not undo it', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const shown = () => s.bridge.dashboard('p1').jobs.find(j => j.id === job.id);
  const progress = body => s.send('/v1/jobs/'+job.id+'/progress',body,one.token);
  const busy = {text:'Auto-filling page 2',level:'busy',key:'auto-filling'};
  await progress(busy);
  s.bridge.command('p1',job.id,'fullAuto');
  s.bridge.command('p1',job.id,'stop');
  assert.deepEqual(shown().commands.map(c => c.action),['stop']);
  assert.equal(shown().progress.level,'attention');
  assert.match(shown().progress.text,/^Stopped by you/);
  await progress(busy);
  assert.match(shown().progress.text,/^Stopped by you/);
  // Once the browser has stopped it, starting it again shows as working.
  await s.send('/v1/jobs/'+job.id+'/command-result',{commandId:shown().commands[0].id,ok:true,message:'Stopped.'},one.token);
  await progress(busy);
  assert.equal(shown().progress.level,'busy');
});

test('the board is sent only the jobs that changed since its last refresh, and only its own profile', async t => {
  const s = await service(t);
  const one = await s.pair('Chrome One');
  const job = s.bridge.assign('p1','https://example.com/job',one.client?.id || one.id);
  const first = s.bridge.dashboard('p1');
  assert.ok(first.jobs.every(item => item.profileId === 'p1'));
  const mine = first.jobs.find(item => item.id === job.id);
  assert.ok(mine.fp && mine.url, 'sent in full the first time, with its fingerprint');
  // Asked again with what it has: nothing changed, so the job comes back marked the same.
  const again = s.bridge.dashboard('p1', {[job.id]: mine.fp});
  assert.deepEqual(again.jobs.find(item => item.id === job.id), {id: job.id, fp: mine.fp, same: true});
  // A change (a step started) sends it in full again.
  s.bridge.command('p1', job.id, 'fullAuto');
  const changed = s.bridge.dashboard('p1', {[job.id]: mine.fp}).jobs.find(item => item.id === job.id);
  assert.ok(!changed.same && changed.fp !== mine.fp && changed.commands.length === 1);
});

test('the job state is saved compact, changes close together are saved together, and stop saves what is waiting', async t => {
  const s = await service(t);
  const one = await s.pair('Chrome One');
  const file = path.join(s.dir, 'state.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!fs.readFileSync(file, 'utf8').includes('\n  '), 'written without indenting');
  // Within the save gap of the pairing just saved: held back for a moment.
  const job = s.bridge.assign('p1','https://example.com/job',one.client?.id || one.id);
  assert.ok(!saved().jobs.some(item => item.id === job.id));
  await s.bridge.stop();
  assert.ok(saved().jobs.some(item => item.id === job.id), 'stop saves it');
});

test('saved answers live in the app: the browser reads and writes its profile\'s, and you can add, edit and delete them', async t => {
  const s = await service(t);
  const one = await s.pair('Chrome One');
  const token = one.token;
  // What the browser had saved before is sent once.
  assert.equal((await s.send('/v1/site-answers', undefined, token)).body.imported, false);
  await s.send('/v1/site-answers/import', {site: 'greenhouse', book: {basis: 'b', answers: {'select|gender#0': {label: 'Gender', answer: 'Man', jobs: 2, savedAt: 5}}, seen: {}}}, token);
  await s.send('/v1/site-answers/import', {done: true}, token);
  let got = (await s.send('/v1/site-answers', undefined, token)).body;
  assert.equal(got.imported, true);
  assert.equal(got.books.greenhouse.answers['select|gender#0'].answer, 'Man');
  // Added and edited in the app.
  let list = s.bridge.saveSiteAnswer('p1', {site: 'Greenhouse', label: 'How did you hear about us?', answer: 'LinkedIn'});
  assert.deepEqual(list[0].answers.map(item => [item.label, item.answer, item.manual]).sort(), [['Gender', 'Man', false], ['How did you hear about us?', 'LinkedIn', true]]);
  list = s.bridge.saveSiteAnswer('p1', {site: 'greenhouse', key: 'select|gender#0', label: 'Gender', answer: 'Prefer not to say'});
  assert.equal(list[0].answers.find(item => item.key === 'select|gender#0').manual, true);
  // The browser learns from a form with an older copy: yours are kept.
  await s.send('/v1/site-answers', {site: 'greenhouse', book: {basis: 'b', answers: {'select|gender#0': {label: 'Gender', answer: 'Man', jobs: 3, savedAt: 6}}, seen: {}}}, token);
  got = (await s.send('/v1/site-answers', undefined, token)).body.books.greenhouse.answers;
  assert.equal(got['select|gender#0'].answer, 'Prefer not to say');
  assert.equal(got['*|how did you hear about us?#0'].answer, 'LinkedIn');
  // Deleted: gone, and a stale copy from the browser does not bring it back.
  s.bridge.deleteSiteAnswer('p1', {site: 'greenhouse', key: '*|how did you hear about us?#0'});
  s.bridge.saveSiteAnswer('p1', {site: 'greenhouse', label: 'Veteran?', answer: 'No'});
  list = s.bridge.deleteSiteAnswer('p1', {site: 'greenhouse', key: '*|veteran?#0'});
  assert.ok(!list[0].answers.some(item => /hear|veteran/i.test(item.label)));
  // Only the browser's own profile, and nothing for a bad site name.
  assert.deepEqual(s.bridge.siteAnswers('p2'), []);
  assert.throws(() => s.bridge.saveSiteAnswer('p1', {site: 'not a site!', label: 'Q', answer: 'A'}), /Enter the job site/);
  assert.throws(() => s.bridge.saveSiteAnswer('p1', {site: 'lever', label: 'Q', answer: ''}), /Enter the answer/);
});
test('stops, extension issue reports and outcomes go to the issue log, with secrets masked', async t => {
  const {createIssueLog} = require('../src/main/issue-log');
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(),'resume-issues-test-'));
  t.after(() => fs.rmSync(logDir,{recursive:true,force:true}));
  const issueLog = createIssueLog({dir:logDir, appVersion:'test'});
  const s = await service(t, {issueLog, sitePassword:() => 'Hunter2!pass'});
  const one = await s.pair('One');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  await s.send('/v1/jobs/'+job.id+'/progress',{text:'Needs you: Needs attention: Degree (school 1) (No matching dropdown option appeared.).',level:'attention',key:'auto-fill'},one.token);
  const sent = await s.send('/v1/jobs/'+job.id+'/issue',{kind:'field',stage:'fill',text:'Degree: no option',fields:[{label:'Degree',options:['B.S.','M.S.'],answer:'Hunter2!pass'}],detail:{page:{errors:['Required']},code:'123456'}},one.token);
  assert.equal(sent.status,200);
  const lines = issueLog.read();
  assert.equal(lines.length,2);
  assert.equal(lines[0].category,'field-fill');
  assert.equal(lines[0].stage,'auto-fill');
  assert.equal(lines[1].kind,'field');
  assert.deepEqual(lines[1].fields[0].options,['B.S.','M.S.']);
  assert.equal(lines[1].fields[0].answer,'<masked>');
  assert.equal(lines[1].detail.code,undefined);
  assert.match(s.bridge.issueReport({appVersion:'test'}),/# Resume Manager issue report/);
});
test('learned site wording is kept with the site\'s answers, listed, and can be changed or deleted', async t => {
  const s = await service(t);
  const one = await s.pair('One');
  const aliases = {'taxwell.wd1.myworkdayjobs.com':{'combobox|degree':{'master of science':{answer:'M.S.', label:'Degree', savedAt:5}}}};
  assert.equal((await s.send('/v1/site-answers',{site:'workday',book:{basis:'', answers:{}, seen:{}, aliases}},one.token)).status,200);
  // A later save from the same browser without the wording keeps it.
  assert.equal((await s.send('/v1/site-answers',{site:'workday',book:{basis:'', answers:{}, seen:{}}},one.token)).status,200);
  let list = s.bridge.siteAnswers('p1');
  let item = list.find(entry => entry.site === 'workday').answers.find(entry => entry.wording);
  assert.equal(item.answer,'M.S.');
  assert.match(item.label,/"master of science" in Degree \(taxwell\.wd1\.myworkdayjobs\.com\)/);
  list = s.bridge.saveSiteAnswer('p1',{site:'workday', key:item.key, label:item.label, answer:'MS'});
  item = list.find(entry => entry.site === 'workday').answers.find(entry => entry.wording);
  assert.equal(item.answer,'MS');assert.equal(item.manual,true);
  const books = (await s.send('/v1/site-answers',undefined,one.token)).body.books;
  assert.equal(books.workday.aliases['taxwell.wd1.myworkdayjobs.com']['combobox|degree']['master of science'].answer,'MS');
  list = s.bridge.deleteSiteAnswer('p1',{site:'workday', key:item.key});
  assert.equal(list.find(entry => entry.site === 'workday').answers.filter(entry => entry.wording).length,0);
});

test('a job keeps what each page was filled with and its confirmation picture, for its Done card', async t => {
  const s = await service(t), one = await s.pair('Work Chrome');
  const job = s.bridge.assign('p1','https://example.com/job',one.id);
  const page = (n, fields, url = 'https://example.com/apply') => s.send('/v1/jobs/'+job.id+'/record',{page:{n, url, title:'Apply', fields}},one.token);
  assert.equal((await page(1,[{label:'First Name',value:'Test'},{label:'Skills',value:['Go','SQL']},{label:'',value:'dropped'}])).status,200);
  await page(2,[{label:'Authorized to work?',value:'Yes'}]);
  // The same page again (filled again after Next did not move): the newest stands.
  await page(2,[{label:'Authorized to work?',value:'Yes'},{label:'Sponsorship?',value:'No'}]);
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await s.send('/v1/jobs/'+job.id+'/record',{screenshot:pixel},one.token)).status,200);
  assert.equal((await s.send('/v1/jobs/'+job.id+'/record',{screenshot:'data:text/html;base64,PHNjcmlwdD4='},one.token)).status,400);
  const record = s.bridge.jobRecord(job.id);
  assert.deepEqual(record.pages.map(item => item.fields.map(field => `${field.label}=${field.value}`)), [['First Name=Test','Skills=Go, SQL'],['Authorized to work?=Yes','Sponsorship?=No']]);
  assert.equal(record.screenshot, pixel);
  assert.equal(s.bridge.dashboard('p1').jobs.find(j => j.id === job.id).record.pages, 2);
  // Only the job's own files open; anything else is refused.
  assert.ok(fs.existsSync(s.bridge.jobFile(job.id,'screenshot')));
  assert.throws(() => s.bridge.jobFile(job.id,'../../state'), /not there/);
  assert.throws(() => s.bridge.jobFile('nope','screenshot'), /not found/);
});
