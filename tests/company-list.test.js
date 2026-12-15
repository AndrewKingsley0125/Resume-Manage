const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildPrompt} = require('../src/main/prompt');
const Resume = require('../src/shared/resume');
const core = import('../chrome-extension/core.mjs');

const now = new Date(2026, 11, 15);
const open = [{company:'Newest Inc.',title:'Staff Engineer',period:'Jan 2023 - Present'},{company:'Middle',title:'Engineer',period:'2020 - 2022'}];
const ended = [{...open[0],period:'Jan 2023 - Nov 2026'},open[1]];
const ask = async (companies, label, extra = {}) => (await core).resumeEmployerAnswers({companies}, [{id:'x',label,type:'text',...extra}], now)[0]?.answer;

test('current, last and previous company each get their own job from the company list', async () => {
  for (const label of ['Current company','Current Company *','Current employer (required)','Name of current employer','Present employer','What is the name of your current employer?',"What is your current employer's name?",'Where do you currently work?'])
    assert.equal(await ask(open, label),'Newest Inc.',label);
  for (const label of ['Last company','Most recent employer','Current or most recent employer','Current/Most Recent Employer','Current or previous employer','Where did you last work?'])
    for (const list of [open, ended]) assert.equal(await ask(list, label),'Newest Inc.',label);
  for (const label of ['Previous company','Name of your previous company','Former employer']) {
    assert.equal(await ask(open, label),'Middle',label);
    assert.equal(await ask(ended, label),'Newest Inc.',label);
  }
  assert.equal(await ask(open,'Current job title'),'Staff Engineer');
  assert.equal(await ask(open,'Previous job title'),'Engineer');
  assert.equal(await ask([open[0]],'Previous company'),null);
});
test('with every job ended, Current company is not given a past employer', async () => {
  assert.equal(await ask(ended,'Current company'),null);
  assert.equal(await ask(ended,'Current company',{required:true}),'Not currently employed');
  assert.equal(await ask([{...open[0],period:'Jan 2023 - Dec 2026'}],'Current company'),'Newest Inc.');
});
test('a list without the company uses its Other; other questions are not taken', async () => {
  assert.equal(await ask(open,'Current company',{type:'select',options:['Foo','Other']}),'Other');
  assert.equal(await ask(open,'Current company',{type:'select',options:['Foo']}),null);
  for (const label of ['Company','Employer','Title','Second most recent employer','List your last three employers','Have you previously worked for this company?','May we contact your current employer?'])
    assert.equal(await ask(open, label),undefined,label);
});
test('ChatGPT gets the company list for other questions about my jobs only', async () => {
  const {answersPrompt} = await core, job = {jd:'',profile:{applicationDetails:{}},companies:open};
  assert.match(answersPrompt(job,[{id:'x',label:'List your last three employers',type:'text'}]),/"companies":\[\{"company":"Newest Inc\."/);
  assert.doesNotMatch(answersPrompt(job,[{id:'x',label:'Why do you want to join?',type:'textarea'}]),/formContext\.companies/);
});
test('an employer is never saved for, or reused from, another application', async () => {
  const {learnSiteAnswers, recallSiteAnswers} = await core;
  const learn = (label, ownList) => {
    const fields=[{id:'x',label,type:'text'}];let book;
    for (const jobId of ['1','2']) book=learnSiteAnswers(book,fields,[{id:'x',value:'Emp'+jobId}],{jobId,basis:'b',ownList}).book;
    return {fields,book};
  };
  for (const label of ['Employer','Company name','Current or most recent employer','Current job title']) {
    const fresh=learn(label,true);assert.deepEqual(recallSiteAnswers(fresh.fields,fresh.book,'b').answers,[],label);
    const old=learn(label,false);assert.deepEqual(recallSiteAnswers(old.fields,old.book,'b',{ownList:true}).answers,[],label);
  }
  const hear=learn('How did you hear about us?',true);
  assert.equal(recallSiteAnswers(hear.fields,hear.book,'b',{ownList:true}).answers[0].answer,'Emp2');
});

for (const [where, file] of [['desktop','../src/main/extension-bridge'],['web','../web-version/src/main/extension-bridge']]) {
  const {createExtensionBridge} = require(file);
  const SharedResume = where === 'web' ? require('../web-version/src/shared/resume') : Resume;
  const start = async (t, profile) => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'company-list-'));
    const bridge=createExtensionBridge({statePath:path.join(dir,'state.json'),getProfiles:()=>[profile],buildPrompt,exportResume:async (p,response)=>({resume:SharedResume.parse(response,p),files:{path:'resume.pdf',docxPath:'resume.docx',jdPath:'JD.txt'}})});
    const address=await bridge.start(0);
    t.after(async()=>{await bridge.stop();fs.rmSync(dir,{recursive:true,force:true});});
    const send=async(route,body,token)=>(await fetch(`http://127.0.0.1:${address.port}${route}`,{method:body?'POST':'GET',headers:{Origin:'chrome-extension://'+'a'.repeat(32),'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body && JSON.stringify(body)})).json();
    const client=await send('/v1/pair',{code:bridge.dashboard('p1').pairingCode,name:'One'});
    const job=bridge.assign('p1','https://example.com/job',client.id);
    return {detail:()=>send('/v1/jobs/'+job.id,undefined,client.token),post:(kind,body)=>send(`/v1/jobs/${job.id}/${kind}`,body,client.token)};
  };
  const role=(company,title)=>({company,title,overview:'',sentences:[],technologies:[]});
  const profileOf=()=>({id:'p1',firstName:'Test',applicationMode:'extension',extensionJobLinks:['https://example.com/job'],education:[],
    workHistory:[{company:'Snowflake',period:'2023 - Present'},{company:'Amazon',period:'2020 - 2022'}]});

  test(`${where}: the list starts as the profile's companies and becomes the resume's`, async t => {
    const profile=profileOf(),s=await start(t,profile);
    assert.deepEqual((await s.detail()).companies.map(c=>c.company),['Snowflake','Amazon']);
    await s.post('jd',{description:'Build services.'});
    // Out of order and in the JSON's own wording: each name keeps its own job's dates.
    const resume={company:'Acme',title:'Engineer',summary:'',skills:[],education:[],experience:[role('Amazon Web Services','SDE'),role('Snowflake Inc.','Senior')]};
    const after=await s.post('resume',{response:JSON.stringify(resume)});
    const expected=[['Snowflake Inc.','Senior','2023 - Present'],['Amazon Web Services','SDE','2020 - 2022']];
    const shown=d=>d.companies.map(c=>[c.company,c.title,c.period]);
    assert.deepEqual(shown(after),expected);assert.deepEqual(after.experience,after.companies);
    // Editing the profile afterwards does not change this application.
    profile.workHistory=[{company:'Changed',period:'2000 - 2001'}];
    assert.deepEqual(shown(await s.detail()),expected);
  });
}
test('a JD-driven profile has no company list', async t => {
  const {createExtensionBridge}=require('../src/main/extension-bridge');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'company-list-')),was=Resume.features.jdDriven;
  Resume.features.jdDriven=true;
  const profile={id:'p1',firstName:'Test',applicationMode:'extension',resumePromptMode:'jd-driven',extensionJobLinks:['https://example.com/job'],education:[],workHistory:[{company:'Employer'}],jdWorkHistory:[{period:'2020 - 2022'}]};
  const bridge=createExtensionBridge({statePath:path.join(dir,'state.json'),getProfiles:()=>[profile],buildPrompt,exportResume:async()=>({})});
  const address=await bridge.start(0);
  t.after(async()=>{Resume.features.jdDriven=was;await bridge.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const send=async(route,body,token)=>(await fetch(`http://127.0.0.1:${address.port}${route}`,{method:body?'POST':'GET',headers:{Origin:'chrome-extension://'+'a'.repeat(32),'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body && JSON.stringify(body)})).json();
  const client=await send('/v1/pair',{code:bridge.dashboard('p1').pairingCode,name:'One'});
  const job=bridge.assign('p1','https://example.com/job',client.id);
  assert.equal((await send('/v1/jobs/'+job.id,undefined,client.token)).companies,null);
});
test('the open job is the current one wherever it stands, and an ended one is the previous', async () => {
  const list=[{company:'A',period:'2020 - 2021'},{company:'B',period:'2022 - Present'}];
  assert.equal(await ask(list,'Current company'),'B');assert.equal(await ask(list,'Previous company'),'A');
  const twoOpen=[{company:'A',period:'2022 - Present'},{company:'B',period:'2021 - Present'},{company:'C',period:'2019 - 2020'}];
  assert.equal(await ask(twoOpen,'Previous company'),'C');
  const undated=[{company:'A',period:''},{company:'B',period:''}];
  assert.equal(await ask(undated,'Current company'),'A');assert.equal(await ask(undated,'Previous company'),'B');
});
test('more wordings, and notes in brackets', async () => {
  for (const label of ['Current Employer (if applicable)','Current company (N/A if none)','Company you currently work for'])
    assert.equal(await ask(open,label),'Newest Inc.',label);
  assert.equal(await ask(open,'Past employer'),'Middle');
  assert.equal(await ask(open,'Last position held'),'Staff Engineer');
  assert.equal(await ask(open,'Title at current company'),'Staff Engineer');
});
test('a dropdown whose choices are not read yet is left to ChatGPT', async () => {
  assert.equal(await ask(open,'Current company',{type:'combobox',optionsStatus:'unavailable'}),undefined);
  assert.equal(await ask(open,'Current company',{type:'combobox',options:['Foo'],optionsStatus:'partial'}),undefined);
  assert.equal(await ask(ended,'Current company',{type:'combobox',fillMode:'search',required:true}),null);
});
test('periods with days, and in ISO form, read as month and year', async () => {
  const {parsePeriod}=await core,span=p=>{const {start,end,current}=parsePeriod(p);return [start?.month,start?.year,end?.month,end?.year,current];};
  for (const p of ["Jan '23 - Mar '26",'2023-01 - 2026-03','2023-01-15 - 2026-03-10','1/15/2023 - 3/10/2026','15/1/2023 - 3/10/2026']) assert.deepEqual(span(p),[1,2023,3,2026,false],p);
  assert.equal(parsePeriod('January 2023 — till date').current,true);
  assert.deepEqual(span('2016-2020'),[null,2016,null,2020,false]);
});
