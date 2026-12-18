// Runs the real question scanner against common form layouts in an invisible
// Electron window. Cases marked `pending` document gaps that are not fixed yet:
// they never fail the run, and they report when a fix makes them pass.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
if(!process.versions.electron) {
  const {spawnSync}=require('node:child_process');
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const result=spawnSync(require('electron'),[__filename],{env,stdio:'inherit',windowsHide:true});
  process.exit(result.status || (result.error?1:0));
}
const {app,BrowserWindow,session}=require('electron');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'resume-question-scan-')));
const tools=fs.readFileSync(path.join(__dirname,'../chrome-extension/page-tools.js'),'utf8');

const radios=name=>`<label><input type="radio" name="${name}" value="y">Yes</label><label><input type="radio" name="${name}" value="n">No</label>`;
const labels=fields=>fields.map(field=>field.label);
const shadow=`<form><x-field id="host"></x-field></form>`;

const cases=[
  {name:'radios under a plain question take the question text',
    html:`<form><div><p>Are you legally authorized to work here?</p>${radios('auth')}</div></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Are you legally authorized to work here?'])},
  // Agreements and consents are answered for you (you agree: see core.mjs), so they keep their
  // question text and are not left for you. Only a CAPTCHA, a drawn signature and a password are.
  {name:'a consent question without a fieldset is answered for you, with its question kept',
    html:`<form><div><p>Do you consent to a background check?</p>${radios('consent')}</div></form>`,
    check:fields=>{assert.deepEqual(labels(fields),['Do you consent to a background check?']);assert.equal(fields[0].manualOnly,false);}},
  {name:'questions sharing a section fieldset keep their own text',
    html:`<form><fieldset><legend>Voluntary Self-Identification</legend><div><p>Veteran?</p>${radios('v')}</div><div><p>Disability?</p>${radios('d')}</div></fieldset></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Veteran?','Disability?'])},
  {name:'a fieldset owned by one question uses its legend',
    html:`<form><fieldset><legend>Need sponsorship?</legend>${radios('s')}</fieldset></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Need sponsorship?'])},
  {name:'a question label inside the group is not mistaken for an option',
    html:`<form><div class="application-question"><label class="application-label">Willing to relocate?</label>${radios('r')}</div></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Willing to relocate?'])},
  {name:'an application outside any form is not hidden by a newsletter form',
    html:`<form><label>Newsletter email<input name="n"></label></form><div><label>First name<input name="fn"></label><label>Why us?<textarea name="w"></textarea></label></div>`,
    check:fields=>assert.deepEqual(labels(fields),['First name','Why us?'])},
  {name:'a search form beside the application form is ignored',
    html:`<form><label>Search jobs<input name="q"></label></form><form><label>Email<input name="e"></label><label>Phone<input name="p"></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email','Phone'])},
  {name:'controls in the site header are ignored',
    html:`<header><input aria-label="Find jobs" name="find"></header><form><label>Email<input name="e"></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email'])},
  {name:'the largest form wins when it holds most questions',
    html:`<form><label>Promo code<input name="promo"></label></form><form><label>Email<input name="e"></label><label>Phone<input name="p"></label><label>City<input name="c"></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email','Phone','City'])},
  {name:'site-specific roots split across containers are all scanned',
    host:'acme.recruiterflow.com',
    html:`<div class="basic-info-inputs-container"><label>Email<input name="e"></label><label>Phone<input name="p"></label></div><div class="additional-info-inputs-container"><label>City<input name="c"></label></div>`,
    check:fields=>assert.deepEqual(labels(fields),['Email','Phone','City'])},
  {name:'a label in a sibling element names the field',
    html:`<form><div><div>Years of Python experience</div><input name="q_8842"></div></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Years of Python experience'])},
  {name:'sibling text does not cross into the previous question',
    html:`<form><div>Portfolio URL</div><input name="url"><input name="q_2" placeholder="Other link"></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Portfolio URL','Other link'])},
  {name:'a section heading is not used as a field label',
    html:`<form><h2>Apply now</h2><input name="e" placeholder="Email"></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email'])},
  {name:'a nested select does not add its options to the label',
    html:`<form><label>Country<select name="c"><option value="u">Uruguay</option><option value="c">Canada</option></select></label></form>`,
    check:fields=>{assert.deepEqual(labels(fields),['Country']);assert.deepEqual(fields[0].options,['Uruguay','Canada']);}},
  {name:'Ashby button choices keep the question, and a consent among them is answered for you',
    html:`<form><div class="ashby-application-form-field-entry"><div class="ashby-application-form-question-title">Do you consent to a background check?</div><button type="button" data-option="y">Yes</button><button type="button" data-option="n">No</button></div></form>`,
    check:fields=>{assert.deepEqual(labels(fields),['Do you consent to a background check?']);assert.equal(fields[0].manualOnly,false);}},

  {name:"Ashby's Yes / No buttons (no type attribute, hidden checkbox) are one question and are clicked without submitting",
    html:`<form id="f"><div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title" for="q1">Will you now or in the future require sponsorship?</label><div class="ashby-application-form-input-yesno"><button class="ashby-application-form-input-yesno-option" aria-pressed="false" data-option="yes">Yes</button><button class="ashby-application-form-input-yesno-option" aria-pressed="false" data-option="no">No</button><input type="checkbox" tabindex="-1" name="q1"></div></div><button class="ashby-application-form-submit-button">Submit Application</button></form>`,
    setup:`window.submits=0;document.getElementById('f').addEventListener('submit',e=>{e.preventDefault();submits++;});
      for(const button of document.querySelectorAll('[data-option]'))button.addEventListener('click',()=>{for(const other of document.querySelectorAll('[data-option]'))other.setAttribute('aria-pressed',String(other===button));document.querySelector('[name=q1]').checked=button.dataset.option==='yes';});`,
    fill:`fields=>[{...fields[0],answer:'No'}]`,
    after:`()=>({no:document.querySelector('[data-option=no]').getAttribute('aria-pressed'),yes:document.querySelector('[data-option=yes]').getAttribute('aria-pressed'),submits})`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.label,field.type,field.options]),[['Will you now or in the future require sponsorship?','radio',['Yes','No']]]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.deepEqual(after,{no:'true',yes:'false',submits:0});
    }},
  {name:'Gem: radios without a name are one question, labelled by the text above their box',
    html:`<form><div><div><span>Will you require sponsorship?<span> *</span></span></div><div><div><div><div><div><input id="r1" type="radio"><label for="r1"><span></span><div>Yes</div></label></div><div><input id="r2" type="radio"><label for="r2"><span></span><div>No</div></label></div></div></div></div></div></div>
      <div><div><span>Willing to work onsite?</span></div><div><div><div><div><div><input id="r3" type="radio"><label for="r3"><div>Yes</div></label></div><div><input id="r4" type="radio"><label for="r4"><div>No</div></label></div></div></div></div></div></div></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>[field.type,field.label,field.options,field.required]),[['radio','Will you require sponsorship?',['Yes','No'],true],['radio','Willing to work onsite?',['Yes','No'],false]])},
  {name:"Gem: a 'Please select' button is a dropdown whose menu items are its choices, and it fills",
    html:`<form><div><div>Gender</div><button type="button" id="g"><div>Please select<i></i></div></button></div></form>`,
    setup:`document.getElementById('g').addEventListener('click',()=>{const portal=document.createElement('div');portal.innerHTML='<menu><li role="menuitem">Male</li><li role="menuitem">Female</li><li role="menuitem">Decline to self-identify</li></menu>';document.body.append(portal);
      for(const item of portal.querySelectorAll('li'))item.addEventListener('click',()=>{document.querySelector('#g div').firstChild.textContent=item.textContent;portal.remove();});});`,
    fill:`fields=>[{...fields[0],answer:'Female'}]`,
    after:`()=>({shown:document.getElementById('g').innerText.trim(),values:ResumeApplyPage.values().values.map(item=>item.value)})`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.controlKind,field.label,field.answered]),[['combobox','button-menu','Gender',false]]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.deepEqual(after,{shown:'Female',values:['Female']});
    }},
  {name:'Breezy: the heading right above a field is its question; a section title is not',
    html:`<form><div><h2>Personal Details</h2><h3><span>Full Name</span><span>*</span></h3><input name="cName" type="text"></div><ul><li><div><h3><span>Will you require an H-1B visa sponsorship?</span></h3><ul><li><label><input type="radio" value="No" name="q2"><span>No</span></label></li><li><label><input type="radio" value="Yes" name="q2"><span>Yes</span></label></li></ul></div></li>
      <li><div><h3><span>Please drop your LinkedIn URL</span></h3><textarea name="section_1_question_0"></textarea></div></li></ul></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Full Name','Will you require an H-1B visa sponsorship?','Please drop your LinkedIn URL'])},
  {name:"Rippling: a drop zone takes the field's linked name, so the résumé box is the resume upload",
    html:`<form><div data-testid="field"><div><span id="l8">Résumé</span><span>*</span></div><div><div id="t10" hidden>Total 0 file selected</div><label data-testid="resume" aria-labelledby="t10 l8"><input accept=".doc,.docx,.pdf" data-testid="input-resume" type="file"><button type="button"><span>Drop or select (.doc / .docx / .pdf)</span></button></label></div></div>
      <div data-testid="field"><div><span id="l9">Cover letter</span></div><div><label data-testid="cover_letter" aria-labelledby="l9"><input type="file"><button type="button"><span>Drop or select (.doc / .docx / .pdf)</span></button></label></div></div><label>First name<input name="f"></label></form>`,
    check:fields=>assert.deepEqual(fields.filter(field=>field.type==='file').map(field=>[field.label,!!field.resumeUpload,field.manualOnly]),[['Résumé',true,false],['Cover letter',false,true]])},
  {name:'a question with consent fine print after its question mark is still answered',
    html:`<form><fieldset><legend>Are you, or your close relative, currently employed by Deloitte? By answering Yes, I consent to receive text messages about my job application.</legend>${radios('d')}</fieldset>
      <fieldset><legend>Do you consent to complete identity verification?</legend>${radios('c')}</fieldset><label><input type="checkbox" name="smsConsent">Send me texts</label></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>field.manualOnly),[false,false,false])},
  // React forms: a button marked on the click whose value is set on the release, one that shows
  // its choice by styling only, and a toggle. The page refused them all, so each is chosen again.
  {name:'a choice that only looks made is made again when the page refused it, and a toggle stays on',
    html:`<form><div role="radiogroup" aria-label="Remote?"><button type="button" role="radio" aria-checked="true" id="ry">Yes</button><button type="button" role="radio" aria-checked="false">No</button></div>
      <div role="radiogroup" aria-label="Travel?"><button type="button" role="radio" id="ty">Yes</button><button type="button" role="radio">No</button></div>
      <fieldset><legend>Skills</legend><div role="checkbox" aria-checked="true" tabindex="0" id="sk">Go</div><div role="checkbox" aria-checked="false" tabindex="0">Rust</div></fieldset>
      <fieldset><legend>Adult?</legend><label><input type="radio" name="adult" value="y" id="ay">Yes</label><label><input type="radio" name="adult" value="n">No</label></fieldset></form>`,
    setup:`window.held={};window.skill=0;document.getElementById('ry').addEventListener('mouseup',()=>{held.remote='Yes';});document.getElementById('ty').addEventListener('mouseup',()=>{held.travel='Yes';});
      const sk=document.getElementById('sk');sk.addEventListener('click',()=>{skill++;sk.setAttribute('aria-checked',String(sk.getAttribute('aria-checked')!=='true'));held.skill=sk.getAttribute('aria-checked');});
      const ay=document.getElementById('ay');ay.checked=true;ay.addEventListener('change',()=>{held.adult=ay.value;});`,
    fill:`fields=>fields.map(field=>({...field,reselect:true,answer:field.type==='checkbox'?['Go']:'Yes'}))`,
    after:`()=>({held,skill,adult:document.getElementById('ay').checked})`,
    check:({filled,after})=>{
      assert.ok(filled.length===4 && filled.every(item=>!item.error),JSON.stringify(filled));
      assert.deepEqual(after,{held:{remote:'Yes',travel:'Yes',skill:'true',adult:'y'},skill:2,adult:true});
    }},
  {name:'a React choice the site never registers is reported, not called filled',
    html:`<form><label><input type="checkbox" id="terms">I agree to the terms</label></form>`,
    setup:`document.addEventListener('resume-apply-react-value',event=>{if(event.target.id==='terms')event.target.setAttribute('data-resume-apply-react','{"checked":false}');},true);`,
    fill:`fields=>fields.map(field=>({...field,answer:[field.options[0]]}))`,
    after:`()=>null`,
    check:({filled})=>assert.match(filled[0].error || '',/did not register/)},
  {name:'a posting with no form opens its application from the Apply button, never from a search form',
    html:`<form role="search"><input name="q"><button>Apply</button></form><main><h1>Engineer</h1><button type="button" data-testid="Apply now" id="apply">Apply now</button></main>`,
    setup:`window.opened=0;document.getElementById('apply').addEventListener('click',()=>{opened++;});`,
    fill:`()=>[]`,
    after:`async()=>{const result=await ResumeApplyPage.openApplication();return new Promise(resolve=>setTimeout(()=>resolve({result,opened}),150));}`,
    check:({after})=>assert.deepEqual(after,{result:{clicked:'Apply now',url:''},opened:1})},

  {name:"Phone Device Type answered Landline where the list offers Home and Mobile: Home is chosen",
    html:`<form><div data-automation-id="formField-phoneType"><label for="pt">Phone Device Type<abbr>*</abbr></label><div><button type="button" id="pt" aria-haspopup="listbox" aria-controls="list-pt" name="phoneType" value="">Select One</button><input type="text" aria-hidden="true" tabindex="-1" value=""></div></div></form>`,
    setup:`document.getElementById('pt').addEventListener('click',()=>{if(document.getElementById('list-pt'))return;const list=document.createElement('ul');list.id='list-pt';list.setAttribute('role','listbox');list.innerHTML='<li><div>Home</div></li><li><div>Mobile</div></li><li><div>Work</div></li>';document.body.append(list);
      for(const li of list.querySelectorAll('li'))li.addEventListener('click',()=>{document.getElementById('pt').textContent=li.textContent;list.remove();});});`,
    fill:`fields=>[{...fields[0],answer:'Landline'}]`,
    after:`()=>document.getElementById('pt').textContent`,
    check:({filled,after})=>{assert.ok(!filled[0]?.error,JSON.stringify(filled));assert.equal(after,'Home');}},
  {name:"Workday: a 'Select One' button beside its hidden validation box is a dropdown, and it fills",
    html:`<form><div data-automation-id="formField-sponsorship"><label for="input-7">Will you now or in the future require sponsorship?<abbr>*</abbr></label><div><button type="button" id="input-7" aria-haspopup="listbox" aria-controls="list-7" name="sponsorship" value="">Select One</button><input type="text" aria-hidden="true" tabindex="-1" value=""></div></div>
      <div data-automation-id="formField-first"><label for="first">First Name</label><input id="first" type="text"></div></form>`,
    setup:`document.getElementById('input-7').addEventListener('click',()=>{if(document.getElementById('list-7'))return;const list=document.createElement('ul');list.id='list-7';list.setAttribute('role','listbox');list.innerHTML='<li id="o1"><div>Yes</div></li><li id="o2"><div>No</div></li>';document.body.append(list);
      for(const li of list.querySelectorAll('li'))li.addEventListener('click',()=>{document.getElementById('input-7').textContent=li.textContent;list.remove();});});`,
    fill:`fields=>[{...fields.find(field=>field.controlKind==='button-menu'),answer:'No'}]`,
    after:`()=>({shown:document.getElementById('input-7').textContent})`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.controlKind || '',field.label]),[['combobox','button-menu','Will you now or in the future require sponsorship?'],['text','','First Name']]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.equal(after.shown,'No');
    }},
  {name:'BambooHR: a menu button over a hidden empty select is the dropdown, and a "file-input" box under "Resume" is the resume upload',
    html:`<form><div class="fab-FormField"><label for="sel-g">Gender</label><div class="fab-Select"><div style="display:inline-block"><div class="fab-SelectToggle__container"><button id="btn-g" type="button" aria-haspopup="true" aria-expanded="false" aria-label="Gender –Select–"><div class="fab-SelectToggle__placeholder">–Select–</div></button></div></div><select id="sel-g" aria-hidden="true" tabindex="-1" style="position:absolute;width:0;height:0;opacity:0;border:none"><option value=""></option></select></div></div>
      <div><p>Resume*</p><div data-fabric-component="FileUpload"><div><div><button type="button">Choose File*</button><div><p>No file selected</p></div></div><input type="file" aria-label="file-input" tabindex="-1" required></div><input name="resumeFileId" type="hidden" value=""></div></div></form>`,
    setup:`const button=document.getElementById('btn-g');button.addEventListener('click',()=>{if(document.getElementById('menu-g'))return;const list=document.createElement('div');list.id='menu-g';list.setAttribute('role','menu');
      list.innerHTML='<div role="menuitem">Decline to answer</div><div role="menuitem">Male</div><div role="menuitem">Female</div>';document.body.append(list);
      for(const item of list.children)item.addEventListener('click',()=>{button.firstElementChild.textContent=item.textContent;button.setAttribute('aria-label','Gender '+item.textContent);document.getElementById('sel-g').innerHTML='<option value="3">'+item.textContent+'</option>';list.remove();});});`,
    fill:`fields=>[{...fields.find(field=>field.controlKind==='button-menu'),answer:'Female'}]`,
    after:`()=>({shown:document.getElementById('btn-g').textContent})`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.controlKind || '',field.label,!!field.answered,!!field.resumeUpload]),[['combobox','button-menu','Gender',false,false],['file','','Resume',false,true]]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.equal(after.shown,'Female');
    }},
  {name:'Workday: a searchable prompt is answered by searching and picking the matching result',
    html:`<form><div data-automation-id="formField-source"><label for="src">How Did You Hear About Us?</label><div data-automation-id="multiselectInputContainer"><input id="src" type="text" placeholder="Search" data-uxi-widget-type="selectinput" data-uxi-multiselect-id="m1"></div><div id="chosen"></div></div></form>`,
    setup:`const input=document.getElementById('src');
      input.addEventListener('keydown',event=>{if(event.key!=='Enter')return;document.getElementById('results')?.remove();const box=document.createElement('div');box.id='results';
        const all=['LinkedIn','LinkedIn Learning','Indeed','Company Website'].filter(name=>name.toLowerCase().includes(input.value.toLowerCase()));
        box.innerHTML=all.map(name=>'<div data-uxi-widget-type="multiselectlistitem" data-uxi-multiselect-id="m1"><div data-automation-id="promptOption">'+name+'</div></div>').join('');document.body.append(box);
        for(const option of box.querySelectorAll('[data-automation-id="promptOption"]'))option.addEventListener('click',()=>{document.getElementById('chosen').innerHTML='<div data-automation-id="selectedItem">'+option.textContent+'</div>';input.value='';box.remove();});});`,
    fill:`fields=>[{...fields[0],answer:'LinkedIn'}]`,
    after:`()=>({chosen:document.getElementById('chosen').innerText.trim(),values:ResumeApplyPage.values().values.map(item=>item.value)})`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.controlKind,field.label,field.answerFormat,field.fillMode,field.answered]),[['combobox','workday-prompt','How Did You Hear About Us?','text','search',false]]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.deepEqual(after,{chosen:'LinkedIn',values:['LinkedIn']});
    }},

  {name:"Workday: a dropdown is found even when its validation box is not marked hidden",
    html:`<form><div data-automation-id="formField-country"><label for="c1">Country<abbr>*</abbr></label><div><button type="button" id="c1" aria-haspopup="listbox" name="country" value="">Select One</button><input type="text" class="css-77hcv" value=""></div></div></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>[field.type,field.controlKind,field.label,field.required]),[['combobox','button-menu','Country',true]])},
  {name:'Workday: a dropdown is named by its label, not by the choice its button shows',
    html:`<form><div data-automation-id="formField-degree"><label for="d1">Degree<abbr>*</abbr></label><div><button type="button" id="d1" aria-haspopup="listbox" aria-label="Degree Bachelor of Science (B.S) Required">Bachelor of Science (B.S)</button><input type="text" value="x"></div></div>
      <div data-automation-id="formField-country"><label>Country<abbr>*</abbr></label><div><button type="button" aria-haspopup="listbox" aria-label="Country Select One Required">Select One</button></div></div></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>[field.label,field.required,field.answered]),[['Degree',true,true],['Country',true,false]])},
  {name:'Workday: role="checkbox" choices and a date in parts are found under their question',
    html:`<form><div data-automation-id="formField-disability"><fieldset><legend>Please check one of the boxes below</legend><div role="checkbox" aria-checked="false" tabindex="0">Yes, I have a disability</div><div role="checkbox" aria-checked="false" tabindex="0">No, I do not have a disability</div></fieldset></div>
      <div data-automation-id="formField-dateSignedOn"><label>Date<abbr>*</abbr></label><div data-automation-id="dateInputWrapper"><input type="text" role="spinbutton" aria-label="Month"><input type="text" role="spinbutton" aria-label="Day"><input type="text" role="spinbutton" aria-label="Year"></div></div></form>`,
    setup:`for(const box of document.querySelectorAll('[role="checkbox"]'))box.addEventListener('click',()=>box.setAttribute('aria-checked',box.getAttribute('aria-checked')==='true'?'false':'true'));`,
    fill:`fields=>[{...fields[0],answer:['No, I do not have a disability']}]`,
    after:`()=>[...document.querySelectorAll('[role="checkbox"]')].map(box=>box.getAttribute('aria-checked'))`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.label]),[['checkbox','Please check one of the boxes below'],['text','Date - Month'],['text','Date - Day'],['text','Date - Year']]);
      assert.equal(fields[1].required,true);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.deepEqual(after,['false','true']);
    }},
  {name:'a contenteditable answer box is filled',
    html:`<form><div data-automation-id="formField-why"><label id="w">Why do you want this role?</label><div contenteditable="true" aria-labelledby="w"><p><br></p></div></div></form>`,
    fill:`fields=>[{...fields[0],answer:'I build AI tools.'}]`,
    after:`()=>ResumeApplyPage.values().values.map(item=>item.value)`,
    check:({fields,filled,after})=>{
      assert.deepEqual(fields.map(field=>[field.type,field.label]),[['textarea','Why do you want this role?']]);
      assert.ok(!filled[0]?.error,JSON.stringify(filled));
      assert.deepEqual(after,['I build AI tools.']);
    }},
  {name:'Greenhouse: "select all that apply" boxes with their own names are one question',
    html:`<form><fieldset><legend>How do you identify your sexual orientation? Please select all that apply.</legend><div><input type="checkbox" id="a1" name="a1"><label for="a1">Bisexual</label></div><div><input type="checkbox" id="a2" name="a2"><label for="a2">Gay</label></div><div><input type="checkbox" id="a3" name="a3"><label for="a3">I prefer not to answer</label></div></fieldset>
      <fieldset><legend>Preferences</legend><label><input type="checkbox" name="sms">Text me updates</label><label>Email<input name="email"></label></fieldset></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>[field.type,field.label,field.options.length]),[['checkbox','How do you identify your sexual orientation? Please select all that apply.',3],['checkbox','Text me updates',1],['text','Email',0]])},
  {name:'custom-styled radios with display:none inputs are found',
    html:`<form><fieldset><legend>Need sponsorship?</legend><label><input style="display:none" type="radio" name="s" value="y"><span>Yes</span></label><label><input style="display:none" type="radio" name="s" value="n"><span>No</span></label></fieldset></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Need sponsorship?'])},
  {name:'off-screen honeypot inputs are excluded',
    html:`<form><label>Name<input name="fn"></label><label>Leave blank<input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px"></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Name'])},
  {name:'an Oracle-style honeypot in a zero-height row is excluded',
    html:`<form><label>Email<input name="e"></label><div style="position:relative;height:0;overflow:hidden"><div style="position:absolute"><label for="t">Extra</label><input id="t" name="extra" aria-hidden="true" tabindex="-1"></div></div></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email'])},
  {name:'visually hidden choices and focusable fields are not treated as traps',
    html:`<form><label>Portfolio<input name="p" tabindex="-1"></label><label><input type="checkbox" name="c" style="position:absolute;opacity:0;width:0;height:0">Open to relocation</label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Portfolio','Open to relocation'])},
  {name:'a required asterisk marks the field required',
    html:`<form><label>Phone *<input name="p"></label></form>`,
    check:fields=>assert.equal(fields[0].required,true)},
  {name:'fields labelled for robots are excluded',
    html:`<form><label>Email<input name="e"></label><label>Please leave this field blank<input name="contact_me"></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Email'])},
  {name:'boxes sharing a label are told apart by placeholder',
    html:`<form><fieldset><legend>Address</legend><div class="form-group"><label>Address</label><input name="a1" placeholder="Street"></div><div class="form-group"><label>Address</label><input name="a2" placeholder="City"></div></fieldset></form>`,
    check:fields=>assert.deepEqual(labels(fields),['Address - Street','Address - City'])},
  {name:'non-native controls are scanned',
    html:`<form><button type="button" aria-haspopup="listbox" aria-label="Notice period">Select</button><div role="checkbox" aria-checked="false" aria-label="Open to relocation" tabindex="0"></div><div role="textbox" contenteditable="true" aria-label="Cover note"></div></form>`,
    check:fields=>assert.equal(fields.length,3)},
  {name:'inputs inside shadow DOM are scanned',pending:'shadow DOM',
    html:shadow,
    check:fields=>assert.deepEqual(labels(fields),['Inside shadow'])},
  {name:'repeated blocks can be told apart',pending:'section context',
    html:`<form><section><h3>Job 1</h3><label>Company<input name="c1"></label></section><section><h3>Job 2</h3><label>Company<input name="c2"></label></section></form>`,
    check:fields=>assert.notEqual(fields[0].label+(fields[0].section || ''),fields[1].label+(fields[1].section || ''))},
  {name:'type-to-search dropdowns ask for text to search',discover:true,
    html:`<form><label for="sc">School</label><input id="sc" role="combobox" aria-controls="sl"><div id="sl" role="listbox"></div></form>`,
    check:fields=>{assert.equal(fields[0].answerFormat,'text');assert.equal(fields[0].fillMode,'search');}},
  {name:'dropdowns that open only on mouse-down have their options read',discover:true,
    html:`<form><label for="m">Country</label><input id="m" role="combobox" readonly aria-controls="ml"><div id="ml" role="listbox" hidden><div role="option">Canada</div></div></form>`,
    setup:`document.querySelector('#m').addEventListener('mousedown',()=>{document.querySelector('#ml').hidden=false;});`,
    check:fields=>assert.deepEqual(fields[0].options,['Canada'])},
  {name:'dropdowns that open only on an arrow key have their options read',discover:true,
    html:`<form><label for="k">Country</label><input id="k" role="combobox" readonly aria-controls="kl"><div id="kl" role="listbox" hidden><div role="option">Canada</div></div></form>`,
    setup:`document.querySelector('#k').addEventListener('keydown',e=>{if(e.key==='ArrowDown')document.querySelector('#kl').hidden=false;});`,
    check:fields=>assert.deepEqual(fields[0].options,['Canada'])},
  {name:'"select all that apply" dropdowns allow several answers',
    html:`<form><label for="r">Race (select all that apply):</label><input id="r" role="combobox"></form>`,
    check:fields=>assert.equal(fields[0].answerFormat,'multiple')},
  {name:'a privacy notice dropdown is acknowledged for you',
    html:`<form><label for="p">Applicant Privacy Notice</label><input id="p" role="combobox"></form>`,
    check:fields=>assert.equal(fields[0].manualOnly,false)},
  // The box a site offers to read your resume and fill the form from it is the one the resume
  // belongs in. Its wording differs per site, so it is found by the words around the upload.
  {name:'an autofill card whose heading sits above the dropzone is the resume upload',
    html:`<form data-ui="application-form"><div data-ui="application-section">
      <h3>Autofill application</h3>
      <div data-ui="dropzone"><label>Upload a file<input type="file" accept=".pdf,.docx"></label></div>
      <div><label>Résumé<input type="file" data-testid="input-resume" accept=".pdf,.docx"></label></div>
      </div><label>First name<input name="f"></label></form>`,
    check:fields=>{
      const files=fields.filter(field=>field.type==='file');
      assert.deepEqual(files.map(field=>[field.label,!!field.autofill,!!field.resumeUpload,!!field.manualOnly]),
        [['Autofill application with resume',true,true,false],['Résumé',false,true,false]]);
    }},
  {name:'a step whose heading says Autofill with Resume marks its one upload',
    html:`<h2>Autofill with Resume</h2><form><div data-automation-id="fileUpload"><p>Upload a file or drag and drop here</p><input type="file"></div></form>`,
    check:fields=>assert.deepEqual(fields.filter(field=>field.type==='file').map(field=>[field.label,!!field.autofill,!!field.resumeUpload]),[['Autofill application with resume',true,true]])},
  {name:'a box offering to fill the form from a resume is found without the word autofill',
    html:`<form><div class="parse-box"><p>Upload your resume and we'll fill in the form for you.</p><input type="file"></div>
      <label>Resume<input type="file" data-testid="input-resume"></label><label>First name<input name="f"></label></form>`,
    check:fields=>assert.deepEqual(fields.filter(field=>field.type==='file').map(field=>[field.label,!!field.autofill,!!field.resumeUpload]),
      [['Autofill application with resume',true,true],['Resume',false,true]])},
  // Workable's autofill card has no upload on the page: its "Import resume from" button opens a
  // menu (your device, Dropbox, Google Drive) and only the device choice makes a file box. The
  // button is this card's resume upload, and filling it opens the menu and fills that box.
  {name:'an autofill card whose upload is behind an Import resume from button is the resume upload',
    html:`<section class="autofill"><h3>Autofill application</h3><p>Save time by importing your resume in one of the following formats: .pdf, .doc, .docx, .odt, or .rtf.</p><button id="import" type="button" aria-haspopup="menu">Import resume from</button><div id="menu" role="menu" hidden><button role="menuitem" data-from="device">Your device</button><button role="menuitem" data-from="dropbox">Dropbox</button><button role="menuitem" data-from="drive">Google Drive</button></div></section><form><label>First name<input name="f"></label></form>`,
    setup:`document.getElementById('import').onclick=()=>{document.getElementById('menu').hidden=false;};document.querySelector('[data-from=\"device\"]').onclick=()=>{const box=document.createElement('input');box.type='file';box.accept='.pdf,.doc,.docx,.odt,.rtf';document.getElementById('menu').append(box);};`,
    check:fields=>assert.deepEqual(fields.filter(field=>field.type==='file').map(field=>[field.label,!!field.autofill,!!field.resumeUpload,!!field.opensPicker,!!field.manualOnly]),
      [['Autofill application with resume',true,true,true,false]])},
  {name:'filling that card opens the menu, takes the device choice, and puts resume.docx in the box it reveals',
    html:`<section class="autofill"><h3>Autofill application</h3><p>Save time by importing your resume in one of the following formats: .pdf, .doc, .docx, .odt, or .rtf.</p><button id="import" type="button" aria-haspopup="menu">Import resume from</button><div id="menu" role="menu" hidden><button role="menuitem" data-from="device">Your device</button><button role="menuitem" data-from="dropbox">Dropbox</button><button role="menuitem" data-from="drive">Google Drive</button></div></section><form><label>First name<input name="f"></label></form>`,
    setup:`document.getElementById('import').onclick=()=>{document.getElementById('menu').hidden=false;};document.querySelector('[data-from=\"device\"]').onclick=()=>{const box=document.createElement('input');box.type='file';box.accept='.pdf,.doc,.docx,.odt,.rtf';document.getElementById('menu').append(box);};`,
    fill:`fields=>[{...fields.find(field=>field.type==='file'),file:{name:'resume.docx',base64:btoa('fixture docx')}}]`,
    after:`()=>({name:document.querySelector('#menu input[type=file]')?.files?.[0]?.name || '',opened:!document.getElementById('menu').hidden})`,
    check:result=>{
      assert.deepEqual(result.filled.map(item=>item.error || 'filled'),['filled']);
      assert.equal(result.after.opened,true);
      assert.equal(result.after.name,'resume.docx');
    }},
  // A menu that offers nowhere to take a file from (a site's own picker) is closed again and
  // says so, instead of leaving the page with a menu hanging open.
  {name:'an import menu with no device choice reports that the picker cannot be used',
    html:`<section class="autofill"><h3>Autofill application</h3><p>Save time by importing your resume in one of the following formats: .pdf, .doc, .docx, .odt, or .rtf.</p><button id="import" type="button" aria-haspopup="menu">Import resume from</button><div id="menu" role="menu" hidden><button role="menuitem" data-from="device">Your device</button><button role="menuitem" data-from="dropbox">Dropbox</button><button role="menuitem" data-from="drive">Google Drive</button></div></section><form><label>First name<input name="f"></label></form>`,
    setup:`document.getElementById('import').onclick=()=>{document.getElementById('menu').hidden=false;};
      document.querySelector('[data-from="device"]').textContent='Dropbox Business';`,
    fill:`fields=>[{...fields.find(field=>field.type==='file'),file:{name:'resume.docx',base64:btoa('fixture docx')}}]`,
    after:`()=>document.querySelectorAll('input[type=file]').length`,
    check:result=>{
      assert.match(result.filled[0].error,/file picker/i);
      assert.equal(result.after,0);
    }},
  {name:'plain resume and cover-letter uploads are not taken for an autofill box',
    html:`<form><p>Attach your resume and cover letter below.</p><label>Resume<input type="file"></label>
      <label>Cover letter<input type="file"></label><label>First name<input name="f"></label></form>`,
    check:fields=>assert.deepEqual(fields.filter(field=>field.type==='file').map(field=>[field.label,!!field.autofill,!!field.resumeUpload]),
      [['Resume',false,true],['Cover letter',false,false]])},
  // A question this scanner cannot read is reported rather than dropped in silence: nothing can
  // fill it, so the step that scanned says which box stayed empty and why.
  {name:'a control the scanner does not read is reported as a missed question',
    html:`<form><label>First name<input name="f"></label>
      <div><span>Pick a start date</span><div role="slider" aria-label="Start date" tabindex="0"></div></div>
      <label>Notice period<input role="spinbutton" aria-label="Notice period" name="n"></label></form>`,
    missed:true,
    check:result=>{
      assert.deepEqual(result.fields.map(field=>field.label),['First name','Notice period']);
      assert.deepEqual(result.missed,[]);
    }},
  {name:'a question inside a web component says so, instead of the form looking empty',
    html:`<form><label>First name<input name="f"></label><x-question id="question-host"></x-question></form>`,
    setup:`document.getElementById('question-host').attachShadow({mode:'open'}).innerHTML='<label>Why this company?<textarea name="why"></textarea></label>';`,
    missed:true,
    check:result=>{
      assert.deepEqual(result.fields.map(field=>field.label),['First name']);
      assert.deepEqual(result.missed.map(item=>[item.label,item.reason]),[['Why this company?','inside a web component (shadow DOM)']]);
    }},
  {name:'site search boxes and boxes the page has not shown yet are not reported as missed',
    html:`<header><form role="search"><input name="q" aria-label="Search"></form></header>
      <form><label>First name<input name="f"></label><div style="display:none"><label>Later step<input name="l"></label></div></form>`,
    missed:true,
    check:result=>{
      assert.deepEqual(result.fields.map(field=>field.label),['First name']);
      assert.deepEqual(result.missed,[]);
    }},
  // A site that emails a code and waits for it: the page says so, and the box it waits in is
  // found whether it takes the whole code or one digit each. Filling it never touches a box
  // that already holds something, and never submits.
  {name:'a page waiting for an emailed code takes the code in its one box',
    html:`<form><p>We sent a verification code to your email.</p><label>Code<input id="code" name="otp"></label><button type="submit">Continue</button></form>`,
    fill:`()=>[]`,
    after:`()=>({blocked:ResumeApplyPage.blocker()?.kind||'',put:ResumeApplyPage.fillCode('483920'),value:document.querySelector('#code').value})`,
    check:result=>{
      assert.equal(result.after.blocked,'verification-code');
      assert.equal(result.after.put.filled,true);
      assert.equal(result.after.value,'483920');
    }},
  {name:'a row of one-digit boxes takes a digit each',
    html:`<form><p>Enter the code we sent you.</p><div><input maxlength="1"><input maxlength="1"><input maxlength="1"><input maxlength="1"><input maxlength="1"><input maxlength="1"></div></form>`,
    fill:`()=>[]`,
    after:`()=>({put:ResumeApplyPage.fillCode('135790'),typed:[...document.querySelectorAll('input')].map(input=>input.value).join('')})`,
    check:result=>{assert.equal(result.after.put.filled,true);assert.equal(result.after.typed,'135790');}},
  {name:'a code already typed is left alone, and a page not asking for one takes nothing',
    html:`<form><p>We sent a verification code to your email.</p><label>Code<input id="code" name="otp" value="111111"></label></form>`,
    fill:`()=>[]`,
    after:`()=>({put:ResumeApplyPage.fillCode('483920'),value:document.querySelector('#code').value})`,
    check:result=>{assert.equal(result.after.put.filled,false);assert.equal(result.after.value,'111111');}},
  {name:'a plain form is not mistaken for a code page',
    html:`<form><label>First name<input name="f"></label><label>Postal code<input name="zip"></label></form>`,
    fill:`()=>[]`,
    after:`()=>({blocked:ResumeApplyPage.blocker()?.kind||'',put:ResumeApplyPage.fillCode('483920')})`,
    check:result=>{assert.equal(result.after.blocked,'');assert.equal(result.after.put.filled,false);}},
  // ADP Workforce Now's drawer over "Tell us about yourself" (markup from a saved page): the number
  // and the address alone, in wfn-radio-button components, and a Send greyed out until one is chosen.
  ...['shadow','light'].map(drawn=>({name:`ADP's drawer: email is chosen, the code sent and typed, and Verify pressed (${drawn} radios)`,
    host:'workforcenow.adp.com',
    html:`<div aria-hidden="true"><label>First Name<input id="guestFirstName"></label><label>Email<input id="guestEmail" name="Email"></label><sdf-button id="behind" role="button">Continue</sdf-button></div>
      <sdf-focus-pane id="login_view_identifier_dialog" data-sdf-modal=""><div><label class="otpInstructionText">Where would you like to receive a verification code?</label></div>
      <div><wfn-radio-button id="phoneIdentifierId">(415) 555-0100</wfn-radio-button><wfn-radio-button id="emailIdentifierId">jane.doe@example.com</wfn-radio-button>
      <div><sdf-button id="recruitment_login_guestLogin" role="button" aria-label="Send" aria-disabled="true">Send</sdf-button></div></div></sdf-focus-pane>`,
    setup:`window.log=[];const pane=document.querySelector('sdf-focus-pane'), send=document.getElementById('recruitment_login_guestLogin');
document.getElementById('behind').onclick=()=>log.push('behind');
for(const radio of document.querySelectorAll('wfn-radio-button')) {
  if('${drawn}'==='shadow'){radio.attachShadow({mode:'open'}).innerHTML='<label><input type="radio"><slot></slot></label>';radio.shadowRoot.querySelector('input').addEventListener('change',()=>pick(radio));}
  else radio.addEventListener('click',()=>pick(radio));
}
function pick(radio){log.push(radio.id);setTimeout(()=>send.removeAttribute('aria-disabled'),400);}
send.onclick=()=>{if(send.hasAttribute('aria-disabled'))return;log.push('send');setTimeout(()=>{
  pane.innerHTML='<label>Verification Code sent to your email address</label><sdf-alert role="alert">If you don\\'t see the code in your inbox, please check your other folders like Spam, Social, Promotions, etc.</sdf-alert><div><input id="oneTimePassWord" aria-label="Enter the Verification Code" maxlength="6" type="text"></div><div><button id="verify" type="button" disabled>Verify</button></div><div><button type="button">Resend Code</button></div>';
  const verify=document.getElementById('verify');document.getElementById('oneTimePassWord').oninput=event=>{verify.disabled=event.target.value.length!==6;};verify.onclick=()=>log.push('verify');
},700);};`,
    fill:`()=>[]`,
    after:`async()=>{const first=ResumeApplyPage.blocker()?.kind, chosen=await ResumeApplyPage.chooseCodeEmail(), then=ResumeApplyPage.blocker()?.kind;
      const put=ResumeApplyPage.fillCode('093644'), state=ResumeApplyPage.codeState(), pressed=ResumeApplyPage.submitCode();return {first,chosen,then,put,state,pressed,log};}`,
    check:({after})=>{
      assert.equal(after.first,'code-channel');
      assert.deepEqual(after.chosen,{picked:true,sent:true,name:'(email)',button:'Send'});
      assert.equal(after.then,'verification-code');
      assert.equal(after.put.filled,true);
      assert.equal(after.state.error,'');
      assert.equal(after.pressed.name,'Verify');
      assert.deepEqual(after.log,['emailIdentifierId','send','verify']);
    }})),
  // ADP's State / Territory (its pane's markup from the live site): read as a question, and filled
  // by name, by code, or where one name holds another, whether its rows are drawn before it opens.
  ...[['shadow','California','CA - California',true],['light','VA','VA - Virginia',true],['shadow','Virginia','VA - Virginia',false],['shadow','Kirkland, Washington, United States','WA - Washington',false]].map(([drawn,answer,expected,early])=>({
    name:`ADP's State dropdown takes "${answer}" (${drawn}, rows ${early?'always there':'drawn on opening'})`,
    host:'workforcenow.adp.com',
    html:`<form><label>City<input name="city"></label><label id="st">State / Territory<span>*</span></label><wfn-dropdown-list id="PersonalAddress_state" disabled="false" required="true" aria-labelledby="st" style="display:block"></wfn-dropdown-list></form>`,
    setup:`const wfn=document.getElementById('PersonalAddress_state'), root='${drawn}'==='shadow'?wfn.attachShadow({mode:'open'}):wfn;
root.innerHTML='<sdf-select-simple><div class="box" tabindex="0" role="combobox" aria-expanded="false"><span class="value"></span></div><sdf-floating-pane style="display:none"><input class="filter" role="combobox" placeholder="Filter..."><div role="listbox" id="listbox"></div></sdf-floating-pane></sdf-select-simple>';
const box=root.querySelector('.box'), pane=root.querySelector('sdf-floating-pane'), list=root.querySelector('#listbox');
const draw=()=>{if(list.children.length)return;for(const [code,name] of [['',''],['CA','California'],['DC','District of Columbia'],['VA','Virginia'],['WA','Washington'],['WV','West Virginia']]) {
  const row=document.createElement('sdf-select-item');row.setAttribute('role','option');row.setAttribute('aria-selected','false');row.setAttribute('value',code);row.style.display='block';row.textContent=code?code+' - '+name:'';
  row.onclick=()=>{for(const other of list.children)other.setAttribute('aria-selected',String(other===row));root.querySelector('.value').textContent=row.textContent;pane.style.display='none';};list.append(row);}};
if(${early})draw();
box.onclick=()=>{draw();pane.style.display=pane.style.display==='none'?'block':'none';};`,
    fill:`fields=>[{...fields.find(field=>field.controlKind==='sdf-select'),answer:${JSON.stringify(answer)}}]`,
    after:`()=>({value:root.querySelector('.value').textContent,open:pane.style.display!=='none',again:ResumeApplyPage.scan().fields.find(field=>field.controlKind==='sdf-select')})`,
    check:result=>{
      const state=result.fields.filter(field=>/state/i.test(field.label));
      assert.equal(state.length,1);assert.equal(state[0].required,true);assert.equal(state[0].answered,false);
      assert.equal(state[0].options.length,early?5:0);
      assert.equal(result.fields.length,2,'the Filter box is not a question');
      assert.deepEqual(result.filled.map(item=>item.error || item.value),[expected]);
      assert.equal(result.after.value,expected);assert.equal(result.after.open,false);assert.equal(result.after.again.answered,true);
    }})),
  // myjobs.adp.com: every row also stands in the page as a hidden copy that takes no click, and a
  // long list adds its rows as it is scrolled.
  ...[['Phone Type',['-','Cell','Home','Work'],'Mobile','Cell'],['Country',['-',...Array.from({length:60},(_,i)=>'Country '+i),'United States Minor Outlying Islands','United States'],'United States','United States'],['Country',['-',...Array.from({length:60},(_,i)=>'Country '+i)],'United States','No option matches this answer. Choose it manually.']].map(([question,names,answer,expected])=>({
    name:`ADP's ${question} dropdown of ${names.length} rows, with hidden copies, answers "${answer}" with "${expected}"`,
    host:'myjobs.adp.com',
    html:`<form><label>City<input name="city"></label><label id="q">${question}</label><sdf-select-simple id="sel" aria-labelledby="q" style="display:block"></sdf-select-simple></form>`,
    setup:`const all=${JSON.stringify(names)}, sel=document.getElementById('sel'), root=sel.attachShadow({mode:'open'});
root.innerHTML='<div class="trigger-button" role="button" tabindex="0" aria-expanded="false" style="height:20px"><span id="select-placeholder">Select</span></div><sdf-floating-pane style="display:none"><div class="list" style="height:100px;overflow:auto"><div role="listbox"></div></div></sdf-floating-pane><div style="display:none"><slot></slot></div>';
const trigger=root.querySelector('.trigger-button'), pane=root.querySelector('sdf-floating-pane'), list=root.querySelector('.list'), rows=root.querySelector('[role="listbox"]');
// It closes a moment after it says so, as the real one does.
const open=on=>{trigger.setAttribute('aria-expanded',String(on));setTimeout(()=>{pane.style.display=on?'block':'none';},on?0:200);};
const more=()=>{for(const name of all.slice(rows.children.length,rows.children.length+21))for(const copy of [true,false]) {
  const row=document.createElement('sdf-select-item');row.setAttribute('role','option');row.setAttribute('aria-selected','false');row.style.display='block';row.textContent=name;
  if(copy){sel.append(row);continue;}
  row.onclick=()=>{for(const other of rows.children)other.setAttribute('aria-selected',String(other===row));trigger.innerHTML='<span id="selected-label">'+name+'</span>';open(false);};rows.append(row);}};
more();list.onscroll=()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-5)setTimeout(more,50);};
trigger.onclick=()=>open(trigger.getAttribute('aria-expanded')!=='true');`,
    fill:`fields=>[{...fields.find(field=>field.controlKind==='sdf-select'),answer:${JSON.stringify(answer)}}]`,
    after:`async()=>{await new Promise(done=>setTimeout(done,300));return {value:trigger.textContent,open:pane.style.display!=='none',again:ResumeApplyPage.scan().fields.find(field=>field.controlKind==='sdf-select').answered};}`,
    check:result=>{
      const chosen=names.includes(expected);
      assert.deepEqual(result.filled.map(item=>item.error || item.value),[expected]);
      assert.deepEqual(result.after,{value:chosen?expected:'Select',open:false,again:chosen});
    }})),
  {name:"ADP's Yes / No buttons keep their words in shadow roots, and its salary box takes digits only",
    host:'workforcenow.adp.com',
    html:`<div><label class="qLabel">Do you need sponsorship?<span>*</span></label><sdf-radio-group><div><span id="rl" style="position:absolute;width:1px;height:1px;overflow:hidden">Do you need sponsorship?</span></div><div role="radiogroup" aria-labelledby="rl"><sdf-radio-button id="y" role="radio" aria-checked="false" tabindex="0" style="display:inline-block"></sdf-radio-button><sdf-radio-button id="n" role="radio" aria-checked="false" tabindex="-1" style="display:inline-block"></sdf-radio-button></div></sdf-radio-group></div>
      <div><span>$</span><input id="pay" aria-label="What is your desired salary?"></div>`,
    setup:`for(const [id,word] of [['y','Yes'],['n','No']]){const el=document.getElementById(id);el.attachShadow({mode:'open'}).innerHTML='<div class="label-container"><label part="label">'+word+'</label></div>';el.onclick=()=>{for(const other of ['y','n'])document.getElementById(other).setAttribute('aria-checked',String(other===id));};}`,
    fill:`fields=>[{...fields.find(field=>field.type==='radio'),answer:'No'},{...fields.find(field=>/salary/.test(field.label)),answer:'$140,000'}]`,
    after:`()=>({y:y.getAttribute('aria-checked'),n:n.getAttribute('aria-checked'),pay:document.getElementById('pay').value})`,
    check:result=>{
      assert.deepEqual(result.fields.find(field=>field.type==='radio').options,['Yes','No']);
      assert.deepEqual(result.filled.map(item=>item.error),[undefined,undefined]);
      assert.deepEqual(result.after,{y:'false',n:'true',pay:'140000'});
    }},
  {name:"ADP's consent notice is accepted, its box ticked first, and the cookie banner left alone",
    host:'workforcenow.adp.com',
    html:`<div id="onetrust-banner-sdk" role="dialog"><p>We use cookies. Privacy policy.</p><button id="cookie">Accept</button></div><label>First Name<input></label>
      <sdf-focus-pane data-sdf-modal=""><h2>Privacy Policy</h2><p>Please read how we use your personal information.</p><label><input type="checkbox" id="read">I have read this</label><sdf-button id="go" role="button" aria-disabled="true">I Consent</sdf-button></sdf-focus-pane>`,
    setup:`window.log=[];document.getElementById('cookie').onclick=()=>log.push('cookie');const go=document.getElementById('go');
document.getElementById('read').onchange=()=>go.removeAttribute('aria-disabled');go.onclick=()=>{log.push('consent');setTimeout(()=>document.querySelector('sdf-focus-pane').remove(),200);};`,
    fill:`()=>[]`,
    after:`async()=>{const before=ResumeApplyPage.blocker()?.kind, done=await ResumeApplyPage.acceptPolicy();return {before,done,then:ResumeApplyPage.blocker()?.kind||'',log};}`,
    check:({after})=>assert.deepEqual(after,{before:'policy-consent',done:{accepted:true,button:'I Consent'},then:'',log:['consent']})},
  {name:'an ADP application started earlier is gone on with from its posting, and Submit never taken for it',
    host:'workforcenow.adp.com',
    html:`<h2 class="job-description-title">Engineer</h2><span>Pending Submission</span><button id="recruitment_jobDescription_back" type="button">Back</button><button id="recruitment_jobDescription_complete" type="button"><span>Complete Your Application</span></button>`,
    setup:`window.log=[];for(const button of document.querySelectorAll('button'))button.onclick=()=>log.push(button.id);`,
    fill:`()=>[]`,
    after:`async()=>{const opened=await ResumeApplyPage.openApplication('');await new Promise(r=>setTimeout(r,150));document.getElementById('recruitment_jobDescription_complete').id='other';return {opened,log,elsewhere:await ResumeApplyPage.openApplication('')};}`,
    check:({after})=>{assert.equal(after.opened.clicked,'Complete Your Application');assert.deepEqual(after.log,['recruitment_jobDescription_complete']);assert.equal(after.elsewhere,null);}},
  {name:"a resume ADP took is not held up by the form's own step tracker",
    host:'workforcenow.adp.com',
    html:`<div class="wizard-progress"><span>Step 2 of 5</span></div><div id="up"><label>Resume<input type="file" id="file"></label></div>`,
    setup:`document.getElementById('file').onchange=()=>setTimeout(()=>{document.querySelector('.wizard-progress').outerHTML=document.querySelector('.wizard-progress').outerHTML;document.getElementById('up').outerHTML='<div>resume.pdf <button type=button>Remove</button></div>'},100);`,
    fill:`fields=>[{...fields.find(field=>field.type==='file'),file:{name:'resume.pdf',base64:btoa('fixture pdf')}}]`,
    after:`async()=>ResumeApplyPage.uploadFinished(fields.find(field=>field.type==='file').id,1500)`,
    check:result=>assert.equal(result.after.status,'done')},
  {name:"an upload still running beside the step tracker is still waited for",
    host:'workforcenow.adp.com',
    html:`<div class="wizard-progress"><span>Step 2 of 5</span></div><div id="up"><label>Resume<input type="file" id="file"></label></div>`,
    setup:`document.getElementById('file').onchange=()=>setTimeout(()=>{document.getElementById('up').outerHTML='<div>resume.pdf <div class=upload-progress role=progressbar>40%</div></div>'},100);`,
    fill:`fields=>[{...fields.find(field=>field.type==='file'),file:{name:'resume.pdf',base64:btoa('fixture pdf')}}]`,
    after:`async()=>ResumeApplyPage.uploadFinished(fields.find(field=>field.type==='file').id,1500)`,
    check:result=>assert.equal(result.after.status,'stuck')},
  {name:"a resume box that vanished without the file's name is not called uploaded",
    host:'workforcenow.adp.com',
    html:`<div class="wizard-progress"><span>Step 2 of 5</span></div><div id="up"><label>Resume<input type="file" id="file"></label></div>`,
    setup:`document.getElementById('file').onchange=()=>setTimeout(()=>{document.getElementById('up').outerHTML='<div>Something went wrong</div>'},100);`,
    fill:`fields=>[{...fields.find(field=>field.type==='file'),file:{name:'resume.pdf',base64:btoa('fixture pdf')}}]`,
    after:`async()=>ResumeApplyPage.uploadFinished(fields.find(field=>field.type==='file').id,1500)`,
    check:result=>assert.equal(result.after.status,'failed')},
  {name:'an ordinary ADP dialog, and a consent question on the form, are not taken for a consent notice',
    host:'workforcenow.adp.com',
    html:`<p>Privacy policy</p><button>I agree</button><sdf-focus-pane data-sdf-modal=""><p>Delete this job from your privacy list?</p><button>Delete</button></sdf-focus-pane>`,
    fill:`()=>[]`,after:`()=>ResumeApplyPage.blocker()?.kind||''`,check:({after})=>assert.equal(after,'')},
  // Chosen but not selected: a control that decides on the press itself, or only on Enter, was
  // left with its list open and the option merely highlighted. Each way is tried in turn now.
  {name:'a dropdown that decides on mousedown takes the choice',
    html:`<form><label id="l1">Country</label><div role="combobox" id="c1" aria-expanded="false" aria-controls="m1" aria-labelledby="l1" tabindex="0"><span class="single-value"></span></div><div id="m1" role="listbox" hidden><div role="option" id="o1"><span>Canada</span></div><div role="option" id="o2"><span>United States</span></div></div></form>`,
    setup:`const box=document.getElementById('c1'), menu=document.getElementById('m1');
box.addEventListener('mousedown',()=>{menu.hidden=false;box.setAttribute('aria-expanded','true');});
box.addEventListener('click',event=>event.preventDefault());
for(const option of menu.querySelectorAll('[role=option]')) {
  // Decides here, and cancels the click that would follow: a plain click never arrives.
  option.addEventListener('mousedown',event=>{event.preventDefault();
    box.querySelector('.single-value').textContent=option.textContent;
    option.setAttribute('aria-selected','true');menu.hidden=true;box.setAttribute('aria-expanded','false');});
  option.addEventListener('click',event=>event.preventDefault());
}`,
    fill:`fields=>[{...fields.find(field=>field.type==='combobox'),answer:'United States'}]`,
    after:`()=>({shown:document.querySelector('#c1 .single-value').textContent,open:!document.getElementById('m1').hidden})`,
    check:result=>{
      assert.deepEqual(result.filled.map(item=>item.error || 'filled'),['filled']);
      assert.equal(result.after.shown,'United States');
      assert.equal(result.after.open,false,"the list was left open");
    }},
  {name:'a dropdown that only commits on Enter takes the choice',
    html:`<form><label id="l2">Gender</label><input id="c2" role="combobox" aria-expanded="false" aria-controls="m2" aria-labelledby="l2" aria-activedescendant="" readonly><div id="m2" role="listbox" hidden><div role="option" id="k1">Man</div><div role="option" id="k2">Woman</div></div></form>`,
    setup:`const input=document.getElementById('c2'), list=document.getElementById('m2');
const rows=[...list.querySelectorAll('[role=option]')];let at=-1;
const show=()=>{list.hidden=false;input.setAttribute('aria-expanded','true');};
input.addEventListener('mousedown',show);input.addEventListener('click',show);
input.addEventListener('keydown',event=>{
  if(event.key==='ArrowDown'){show();at=Math.min(at+1,rows.length-1);input.setAttribute('aria-activedescendant',rows[at].id);}
  // Only Enter commits; clicking a row does nothing at all.
  if(event.key==='Enter' && at>=0){input.value=rows[at].textContent;rows[at].setAttribute('aria-selected','true');
    list.hidden=true;input.setAttribute('aria-expanded','false');}
});`,
    fill:`fields=>[{...fields.find(field=>field.type==='combobox'),answer:'Woman'}]`,
    after:`()=>({shown:document.getElementById('c2').value,open:!document.getElementById('m2').hidden})`,
    check:result=>{
      assert.deepEqual(result.filled.map(item=>item.error || 'filled'),['filled']);
      assert.equal(result.after.shown,'Woman');
      assert.equal(result.after.open,false,"the list was left open");
    }},
  // Which button moves the form on and which one sends it: a step button is clicked on every
  // page, a final button only when Auto-click Submit is on. Taking one for the other either
  // sends an application early or leaves the form standing on page one.
  {name:'a step button decorated with an arrow is still the way on',
    html:`<form><label>Email<input name="e"></label><button type="submit">Continue →</button></form>`,
    nextBtn:true,
    // Reported by the name it shows, without the arrow it is decorated with.
    check:button=>assert.deepEqual(button,{clicked:'Continue'})},
  {name:'a step button that names where it goes is the way on',
    html:`<form><label>Email<input name="e"></label><button type="button">Next: Work history</button></form>`,
    nextBtn:true,
    check:button=>assert.deepEqual(button,{clicked:'Next: Work history'})},
  {name:'a step button drawn as an icon is found by its tooltip',
    html:`<form><label>Email<input name="e"></label><button type="button" title="Next step" aria-label=""><svg></svg></button></form>`,
    nextBtn:true,
    check:button=>assert.ok(button && /Next step|^$/.test(button.clicked))},
  {name:'a sticky Submit outside this step does not stop the form moving on',
    html:`<form id="step"><label>Email<input name="e"></label><button type="submit">Save and continue</button></form>
      <form id="bar"><button type="submit">Submit application</button></form>`,
    nextBtn:true,
    check:button=>assert.deepEqual(button,{clicked:'Save and continue'})},
  {name:'a Continue beside the application\'s own Submit is the last step, and is left alone',
    html:`<form><label>Email<input name="e"></label><button type="button">Continue</button><button type="submit">Submit application</button></form>`,
    nextBtn:true,
    check:button=>assert.equal(button,null)},
  {name:'a button that says submit is never taken for a step',
    html:`<form><label>Email<input name="e"></label><button type="submit">Continue and submit</button></form>`,
    nextBtn:true,
    check:button=>assert.equal(button,null)},
  // A site that wants an account: applying as a guest comes first, then making one, and only a
  // site that already has one is signed in to. The password never comes from the page.
  {name:'a guest way through is taken before any account',
    html:`<div><h1>Before you apply</h1><button type="button" id="guest">Continue as guest</button><button type="button" id="signin">Sign in</button></div>`,
    fill:`()=>[]`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const done=await ResumeApplyPage.fillAuth({email:'a@b.c',password:'x'});return {page,done};}`,
    check:result=>{
      assert.equal(result.after.page.kind,'guest');
      assert.equal(result.after.done.done,true);
      assert.equal(result.after.done.clicked,'Continue as guest');
    }},
  {name:'a sign-up page is filled, its terms accepted, and its own button pressed',
    html:`<form><h2>Create an account</h2><label>Email<input type="email" id="e"></label><label>Password<input type="password" id="p"></label><label>Confirm password<input type="password" id="p2"></label><label><input type="checkbox" id="terms">I agree to the terms</label><button type="submit">Create account</button></form>`,
    fill:`()=>[]`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const done=await ResumeApplyPage.fillAuth({email:'me@example.test',password:'Secret1!'});
      return {page,done,email:document.getElementById('e').value,first:document.getElementById('p').value,second:document.getElementById('p2').value,terms:document.getElementById('terms').checked};}`,
    check:result=>{
      assert.equal(result.after.page.kind,'signup');
      assert.equal(result.after.done.clicked,'Create account');
      assert.equal(result.after.email,'me@example.test');
      assert.equal(result.after.first,'Secret1!');
      assert.equal(result.after.second,"Secret1!","the confirm box was left empty");
      assert.equal(result.after.terms,true,"the terms were not accepted");
    }},
  {name:'a sign-in page is recognised as one, not as making an account',
    html:`<form><h2>Sign in to apply</h2><label>Email<input type="email" id="e"></label><label>Password<input type="password" id="p"></label><button type="submit">Sign in</button></form>`,
    fill:`()=>[]`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const done=await ResumeApplyPage.fillAuth({email:'me@example.test',password:'Secret1!'});
      return {page,done,email:document.getElementById('e').value};}`,
    check:result=>{
      assert.equal(result.after.page.kind,'signin');
      assert.equal(result.after.done.clicked,'Sign in');
      assert.equal(result.after.email,'me@example.test');
    }},
  // Workday: no <form>, a Sign In in the header, and each button covered by a click_filter
  // that is the only thing listening. Its sign-in screen offers Create Account, which is taken
  // first - each Workday employer keeps its own accounts, so there is seldom one yet.
  {name:'a Workday sign-in screen offers making an account, and the switch is its own link',
    html:`<header><button type="button" id="head">Sign In</button></header><div><h2>Sign In</h2><label for="e">Email Address</label><input type="text" id="e" data-automation-id="email"><label for="p">Password</label><input type="password" id="p" data-automation-id="password"><div style="position:relative"><button type="submit" data-automation-id="signInSubmitButton">Sign In</button><div data-automation-id="click_filter" role="button" aria-label="Sign In" style="position:absolute;inset:0"></div></div><button type="button" data-automation-id="createAccountLink" id="make">Create Account</button></div>`,
    fill:`()=>[]`,
    setup:`window.pressed=[];for(const id of ['head','make'])document.getElementById(id).addEventListener('click',()=>pressed.push(id));`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const moved=ResumeApplyPage.switchAuth('signup');await new Promise(r=>setTimeout(r,150));return {page,moved,pressed:window.pressed};}`,
    check:result=>{
      assert.equal(result.after.page.kind,'signin');
      assert.equal(result.after.page.canSignUp,true,'the Create Account on the sign-in screen was not seen');
      assert.equal(result.after.moved.done,true);
      assert.deepEqual(result.after.pressed,['make'],'the switch pressed something other than Create Account');
    }},
  {name:'a Workday sign-up screen is filled, its terms ticked, and its covered button pressed',
    html:`<div><h2>Create Account</h2><label for="e">Email Address</label><input type="text" id="e" data-automation-id="email"><label for="p">Password</label><input type="password" id="p" data-automation-id="password"><label for="p2">Verify New Password</label><input type="password" id="p2" data-automation-id="verifyPassword"><div><input type="checkbox" id="t" data-automation-id="createAccountCheckbox" style="opacity:0;position:absolute;width:1px;height:1px"><label for="t">Yes, I have read and consent to the terms and conditions</label></div><div style="position:relative"><button type="submit" data-automation-id="createAccountSubmitButton" id="go">Create Account</button><div data-automation-id="click_filter" role="button" aria-label="Create Account" id="cover" style="position:absolute;inset:0"></div></div><button type="button" data-automation-id="signInLink">Sign In</button></div>`,
    fill:`()=>[]`,
    setup:`window.pressed=[];document.getElementById('cover').addEventListener('click',()=>pressed.push('cover'));`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const done=await ResumeApplyPage.fillAuth({email:'me@example.test',password:'Secret1!'});await new Promise(r=>setTimeout(r,150));
      return {page,done,pressed:window.pressed,email:document.getElementById('e').value,first:document.getElementById('p').value,second:document.getElementById('p2').value,terms:document.getElementById('t').checked};}`,
    check:result=>{
      assert.equal(result.after.page.kind,'signup');
      assert.equal(result.after.page.canSignIn,true);
      assert.equal(result.after.done.done,true);
      assert.equal(result.after.email,'me@example.test');
      assert.equal(result.after.first,'Secret1!');
      assert.equal(result.after.second,'Secret1!','Verify New Password was left empty');
      assert.equal(result.after.terms,true,'the terms were not ticked');
      assert.deepEqual(result.after.pressed,['cover'],'the button under the click_filter was not pressed where Workday listens');
    }},
  {name:'an ordinary application page is not taken for a sign-in',
    html:`<form><label>First name<input name="f"></label><label>Why us?<textarea name="w"></textarea></label></form>`,
    fill:`()=>[]`,
    after:`()=>ResumeApplyPage.authPage()`,
    check:result=>assert.equal(result.after,null)},
  // The country a searched dropdown never took: its list says "United States of America", the
  // answer says "United States" as the prompt asks for, and the control decides on the press
  // itself. Finding the right row was never the problem; taking it was.
  {name:'a searched country is taken even when the site names it differently',
    html:`<form><label id="country-label" class="label select__label" for="country">Country</label><div class="select__control"><input id="country" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="country-label" aria-activedescendant="" value=""><span class="single-value"></span></div><div id="country-menu" role="listbox" hidden></div></form>`,
    setup:`const input=document.getElementById('country'), menu=document.getElementById('country-menu');
const shown=document.querySelector('.single-value');
const countries=['United States of America','United Kingdom','United Arab Emirates','Canada','Uruguay'];
// Two hundred more, so the list is read as a long one and answered as text.
for(let n=0;n<200;n++)countries.push('Country '+n);
const draw=()=>{
  const typed=input.value.trim().toLowerCase();
  menu.replaceChildren();
  const open=typed?countries.filter(name=>name.toLowerCase().includes(typed)):countries;
  for(const name of open.slice(0,50)){
    const row=document.createElement('div');row.setAttribute('role','option');row.textContent=name;
    // Decides here, and cancels the click that would follow - react-select's own way.
    row.addEventListener('mousedown',event=>{event.preventDefault();
      shown.textContent=name;input.value='';menu.hidden=true;input.setAttribute('aria-expanded','false');});
    row.addEventListener('click',event=>event.preventDefault());
    menu.append(row);
  }
  menu.hidden=false;input.setAttribute('aria-expanded','true');
};
input.addEventListener('mousedown',draw);input.addEventListener('click',draw);input.addEventListener('input',draw);`,
    fill:`fields=>[{...fields.find(field=>field.type==='combobox'),answer:'United States',fillMode:'search',answerFormat:'text'}]`,
    after:`()=>({shown:document.querySelector('.single-value').textContent,open:!document.getElementById('country-menu').hidden})`,
    check:result=>{
      assert.deepEqual(result.filled.map(item=>item.error || 'filled'),['filled']);
      assert.equal(result.after.shown,'United States of America');
      assert.equal(result.after.open,false,"the list was left open");
    }},
  // After a submit attempt, "the form is gone" is what tells the background the application
  // went through when the site prints nothing. A step that merely came next must not read that
  // way, or a job still being applied for is marked Done and its windows close.
  {name:'a review step with one question and a Submit button is not a finished submission',
    state:true,
    html:`<form><label>Signature<input name="s"></label><button type="submit">Submit application</button></form>`,
    check:state=>assert.deepEqual([state.confirmed,state.pending,state.formGone],[false,true,false])},
  {name:'an all but empty page still offering Next is not a finished submission',
    state:true,
    html:`<div><p>Loading your application</p><button>Next</button></div>`,
    check:state=>assert.deepEqual([state.confirmed,state.pending,state.formGone],[false,true,false])},
  {name:'a page the site cleared and left no buttons on reads as the form gone',
    state:true,
    html:`<div><p>Application reference 4821</p><a href="/jobs">Back to jobs</a></div>`,
    check:state=>assert.deepEqual([state.confirmed,state.pending,state.formGone],[false,false,true])},
  {name:"a site's confirmation message is a submission whatever else the page holds",
    state:true,
    html:`<div><h1>Thanks for applying!</h1><form><label>Keep in touch<input name="e"></label><button>Submit</button></form></div>`,
    check:state=>{assert.equal(state.confirmed,true);assert.match(state.confirmation,/thanks for applying/);}},
  // "Apply" on a posting opens the application; it is not the button that sends one. Taking it
  // for the final button moved jobs to Done and closed their windows on the first click.
  ...[['an Applied button','<main><h1>SOC Analyst</h1><p>Build.</p><button type="button">Applied</button></main>','Applied'],
    ['a notice','<main><h1>SOC Analyst</h1><div>You have already applied for this position.</div></main>','You have already applied'],
    ['a description about applied work','<main><h1>Scientist</h1><p>Applied research, applied to this position daily.</p><button type="button">Apply</button></main>',null]].map(([what,html,expected])=>({
    name:`already applied is read from ${what}: ${expected}`,html,applied:true,check:said=>assert.equal(said,expected)})),
  // SmartRecruiters (12-16, Bluebeam): the photo box is in the page, every question inside web
  // components. Only the photo box was read, and the card said "Form filled".
  ...(()=>{
    const shadow=(tag,attrs,inside,light='')=>`<${tag} ${attrs}><template shadowrootmode="open">${inside}</template>${light}</${tag}>`;
    const form=`<main><oc-avatar><input type="file" aria-label="Upload profile image" accept=".bmp,.gif,.jfif,.jpeg,.jpg,.png,.tif,.tiff,.webp"></oc-avatar>
      <oc-apply-with-resume>${shadow('spl-dropzone','','<input type="file" accept=".pdf,.docx,.png">')}</oc-apply-with-resume>
      ${shadow('spl-input','label="First name" required','<input id="first-name-input" required>')}
      ${shadow('spl-radio-group','label="Are you authorized to work in the US?" required','<fieldset role="radiogroup"><slot></slot></fieldset>',['Yes','No'].map(name=>shadow('spl-radio',`role="radio" aria-checked="false" label="${name}" tabindex="0"`,`<label>${name}</label>`)).join(''))}
      ${shadow('spl-select','label="Years of experience" required','<button type="button" role="combobox" aria-expanded="false" aria-label="Years of experience">Select</button><slot></slot>',['1-3 years','9+ years'].map(name=>shadow('spl-select-option','','<div role="option" aria-selected="false"><slot></slot></div>',name)).join(''))}
      <oc-resume-upload><span data-test="section-required-mark">*</span>${shadow('spl-dropzone','data-test="resume-upload"','<input type="file" accept=".pdf,.docx,.png">')}</oc-resume-upload>
      <footer data-test="footer">FOOT</footer></main>`;
    const open=foot=>`document.body.setHTMLUnsafe(${JSON.stringify(form.replace('FOOT',foot))});
      for(const radio of document.querySelectorAll('spl-radio'))radio.onclick=()=>{for(const other of document.querySelectorAll('spl-radio'))other.setAttribute('aria-checked',String(other===radio));};
      for(const row of document.querySelectorAll('spl-select-option'))row.onclick=()=>{for(const other of document.querySelectorAll('spl-select-option'))other.shadowRoot.firstElementChild.setAttribute('aria-selected',String(other===row));};`;
    const button=action=>shadow('oc-button',`data-test="footer-${action}"`,shadow('spl-button','','<button type="button"><slot></slot></button>',action==='next'?'Next':'Submit')).replace('</template></oc-button>','</template>'+(action==='next'?'Next':'Submit')+'</oc-button>');
    const host='jobs.smartrecruiters.com';
    return [
      {name:"SmartRecruiters' questions are read past its photo box, and only its Resume box takes the resume",host,html:'',setup:open(button('next')),
        check:fields=>{
          assert.deepEqual(fields.map(f=>[f.label,f.type,f.required]).sort(),[['Are you authorized to work in the US?','radio',true],['First name','text',true],['Resume','file',true],['Years of experience','combobox',true]]);
          assert.ok(fields.find(f=>f.type==='file').resumeUpload);
          assert.deepEqual(fields.find(f=>f.type==='combobox').options,['1-3 years','9+ years']);
        }},
      {name:"SmartRecruiters' Yes / No and dropdown keep the answer",host,html:'',setup:open(button('next')),
        fill:`fields=>fields.filter(f=>['radio','combobox'].includes(f.type)).map(f=>({id:f.id,scanId:f.scanId,answer:f.type==='radio'?'Yes':'9+ years'}))`,
        after:`()=>[document.querySelector('spl-radio[aria-checked="true"]')?.getAttribute('label'),[...document.querySelectorAll('spl-select-option')].find(row=>row.shadowRoot.firstElementChild.getAttribute('aria-selected')==='true')?.textContent]`,
        check:({filled,after})=>{assert.ok(filled.every(item=>item.filled),JSON.stringify(filled));assert.deepEqual(after,['Yes','9+ years']);}},
      {name:"SmartRecruiters' Next is found inside its components",host,html:'',setup:open(button('next')),nextBtn:true,check:moved=>assert.equal(moved?.clicked,'Next')},
      {name:"SmartRecruiters' Submit is its final button, never taken for Next",host,html:'',setup:open(button('submit')),nextBtn:true,check:moved=>assert.equal(moved,null)},
      {name:"SmartRecruiters' form still up after Submit is not a sent application",host,html:'',setup:open(button('submit')),state:true,check:state=>assert.deepEqual([state.confirmed,state.pending,state.formGone],[false,true,false])},
      // Bluebeam (12-16): "N/A" in the optional Website box held page 1 back, with no error seen.
      {name:"a SmartRecruiters box the site refuses is named, and an optional link box with no link is emptied",host,html:'',
        setup:`document.body.setHTMLUnsafe(${JSON.stringify('<main><div class="ng-invalid ng-touched">'+shadow('spl-input','label="First name" required class="ng-valid ng-touched"','<input id="first-name-input" required value="Ann">')
          +shadow('spl-input','label="Website" class="ng-touched ng-invalid"','<input id="website-input" value="N/A">')+'</div><footer data-test="footer">'+button('next')+'</footer></main>')});`,
        fill:`fields=>(globalThis.was=fields,[])`,
        after:`()=>{const P=ResumeApplyPage,id=was.find(f=>f.label==="Website").id,first=was.find(f=>f.label==="First name").id;
          return {problems:P.fieldProblems().map(item=>item.label),logged:P.pageReport().invalidFields,footer:P.smartFooter(),first:P.clearLink(first),site:P.clearLink(id),again:P.clearLink(id),
            value:[...document.querySelectorAll("spl-input")].map(box=>box.shadowRoot.querySelector("input").value)};}`,
        check:({after})=>assert.deepEqual(after,{problems:['Website'],logged:['Website'],footer:true,first:false,site:true,again:false,value:['Ann','']})},
      {name:"SmartRecruiters' consent boxes are read by the sentence they ask you to agree to, and ticked",host,html:'',
        setup:`document.body.setHTMLUnsafe(${JSON.stringify('<main>'+shadow('spl-checkbox','required id="spl-form-element_16"','<input type="checkbox" id="spl-form-element_16">','<span>You declare that you have read the job applications privacy notice.</span>')
          +shadow('spl-checkbox','id="spl-form-element_17"','<input type="checkbox" id="spl-form-element_17">','<span>You agree to be part of communities.</span>')+'</main>')});`,
        fill:`fields=>fields.map(f=>({id:f.id,scanId:f.scanId,answer:f.options}))`,after:`()=>[...document.querySelectorAll("spl-checkbox")].map(box=>box.shadowRoot.querySelector("input").checked)`,
        check:({fields,filled,after})=>{assert.deepEqual(fields.map(f=>[f.label,f.required]),[['You declare that you have read the job applications privacy notice.',true],['You agree to be part of communities.',false]]);
          assert.ok(filled.every(item=>item.filled),JSON.stringify(filled));assert.deepEqual(after,[true,true]);}},
      {name:"SmartRecruiters' success page confirms the application",host,state:true,html:'<main><div data-test="success-page"><p data-test="success-page-confirmation">Your application was sent</p></div></main>',
        check:state=>{assert.equal(state.confirmed,true);assert.equal(state.confirmation,'your application was sent');}},
    ];
  })(),
  // block.xyz (12-16): the only box named "description" held the pay notice.
  {name:'a pay notice named "description" inside the posting is read as the whole posting',jd:true,
    html:`<nav><a href="/jobs">Jobs</a></nav><div id="content"><div class="about"><p>${'You will design and build payment services with a small team. '.repeat(40)}</p>
      <div class="pay"><div class="description"><p>Block takes a market-based approach to pay, and pay may vary depending on your location.</p></div></div></div></div><footer>Links</footer>`,
    check:job=>{assert.ok(job.description.length>2000,String(job.description.length));assert.match(job.description,/market-based approach/);}},
  {name:"a posting Apply button is not the application's final button",
    finalBtn:true,
    html:`<header><form role="search"><input name="q" placeholder="Search jobs"></form></header>
      <main><h1>Staff Engineer</h1><p>Build reliable systems.</p><button type="button">Apply</button></main>`,
    check:button=>assert.equal(button,null)},
  {name:"a form's own Apply button is its final button",
    finalBtn:true,
    html:`<form><label>First name<input name="f"></label><label>Last name<input name="l"></label>
      <label>Email<input name="e"></label><button type="submit">Apply</button></form>`,
    check:button=>assert.deepEqual(button,{clicked:'Apply'})},
  {name:'a Submit application button is the final button even on a short page',
    finalBtn:true,
    html:`<form><label>Email<input name="e"></label><button type="submit">Submit application</button></form>`,
    check:button=>assert.deepEqual(button,{clicked:'Submit application'})},
  {name:"Paylocity's dropdown is named without its choice, opens on the press, and a choice is made once",
    host:'recruiting.paylocity.com',
    html:`<form><label for="st"><span>State</span><div><div class="pcty-input-select-full-container" aria-haspopup="listbox" aria-owns="st-list" required><div class="input-select-input-single-value">WA</div><input id="st" type="text" aria-autocomplete="list" required></div></div></label>
      <div class="form-group form-required"><label>Salary Range<span><em> (required)</em></span></label><input id="lo"></div><div><label>&nbsp;to&nbsp;</label></div><div><div class="form-group form-required"><input id="hi"></div></div></form>`,
    setup:`{const box=document.querySelector('.pcty-input-select-full-container'),input=document.getElementById('st'),shown=box.firstElementChild;let value='WA';
      const shut=()=>document.getElementById('st-list')?.remove();
      input.addEventListener('mousedown',()=>{shown.textContent='';shut();const list=document.createElement('div');list.id='st-list';list.setAttribute('role','list');
        for(const name of ['CA','NY','WA']){const row=document.createElement('div');row.setAttribute('role','listitem');row.title=row.textContent=name;row.addEventListener('mousedown',()=>{value=value===name?'':name;input.value=value;shut();});list.append(row);}
        document.body.append(list);});
      input.addEventListener('blur',()=>{shut();input.value='';shown.textContent=value || 'Select a state';});}`,
    fill:`fields=>[{...fields.find(field=>field.label==='State'),answer:'NY'}]`,
    after:`()=>document.querySelector('.input-select-input-single-value').textContent`,
    check:({fields,filled,after})=>{assert.deepEqual(labels(fields),['State','Salary Range','Salary Range - to']);assert.ok(fields.every(field=>field.required));assert.equal(fields[0].value,'WA');
      assert.equal(filled[0].error,undefined);assert.equal(after,'NY');}},
  {name:'a date box that becomes the browser\'s own once focused is given the date its way',
    html:`<form><label>Available to Start (required)<input id="d" placeholder="MM/DD/YYYY"></label></form>`,
    setup:`document.getElementById('d').addEventListener('focus',event=>{event.target.type='date';});`,
    fill:`fields=>[{...fields[0],answer:'12/21/2030'}]`,after:`()=>document.getElementById('d').value`,
    check:({fields,filled,after})=>{assert.equal(fields[0].label,'Available to Start');assert.equal(fields[0].required,true);assert.equal(filled[0].error,undefined);assert.equal(after,'2030-12-21');}},
  {name:'a box of tags already filled by the site is left alone',
    html:`<form><div class="form-group"><label>Skills</label><div class="react-tagsinput"><span><span class="react-tagsinput-tag">Java</span><input id="info.skills"></span></div></div></form>`,
    fill:`fields=>[{...fields[0],answer:'Python'}]`,after:`()=>document.querySelector('.react-tagsinput input').value`,
    check:({fields,filled,after})=>{assert.equal(fields[0].controlKind,'tags');assert.equal(fields[0].answered,true);assert.equal(filled[0].value,'Java');assert.equal(after,'');}},
  {name:'a "submitted" message that is gone seconds later is still caught',
    html:`<form id="f"><label>Email<input name="e"></label><label>Name<input name="n"></label><button type="submit">Submit Application</button></form>`,
    setup:`document.getElementById('f').addEventListener('submit',event=>{event.preventDefault();document.body.innerHTML='<p>Your application has been submitted</p>';setTimeout(()=>{document.body.innerHTML='<h1>Engineer</h1>';},500);});`,
    fill:`fields=>[{...fields[1],answer:'Ann'}]`,
    after:`async()=>{const clicked=ResumeApplyPage.clickSubmit();await new Promise(done=>setTimeout(done,1200));return {clicked:clicked.clicked,body:document.body.innerText,confirmed:ResumeApplyPage.submitState(clicked.before).confirmed};}`,
    check:({after})=>assert.deepEqual(after,{clicked:'Submit Application',body:'Engineer',confirmed:true})},
  {name:"Workday's Start Your Application window is chosen from, not taken for a consent",
    host:'acme.wd1.myworkdayjobs.com',
    html:`<main><h1>Engineer</h1><div role="dialog" style="height:300px"><h2>Start Your Application</h2><a href="#" role="button" id="auto">Autofill with Resume</a><a href="#" role="button">Apply Manually</a><button type="button">Close</button></div></main>`,
    setup:`document.getElementById('auto').addEventListener('click',event=>{event.preventDefault();window.chose=true;});window.opened=await ResumeApplyPage.openApplication();await new Promise(r=>setTimeout(r,150));`,
    fill:`fields=>[]`,after:`()=>[window.opened.clicked,!!window.chose]`,
    check:({after})=>assert.deepEqual(after,['Autofill with Resume',true])},
  {name:"an application page with Postal Code and a preferred Email/Phone question is no code-choice screen",
    host:'acme.wd1.myworkdayjobs.com',
    html:`<main><h2>My Information</h2><label>First Name<input name="f"></label><label>Last Name<input name="l"></label><label>Address Line 1<input name="a"></label><label>Postal Code<input name="z"></label>
      <fieldset><legend>Select your preferred contact method</legend><label><input type="radio" name="c" value="e">Email</label><label><input type="radio" name="c" value="p">Phone</label></fieldset></main>`,
    fill:`()=>[]`,
    after:`async()=>({blocker:ResumeApplyPage.blocker()?.kind||null,picked:(await ResumeApplyPage.chooseCodeEmail()).picked,checked:document.querySelector('[value=e]').checked})`,
    check:({after})=>assert.deepEqual(after,{blocker:null,picked:false,checked:false})},
  {name:"a posting whose closing date has passed is closed; one closing later is not (UKG: Closed : <date>)",
    html:`<h1>Senior Application Security Engineer</h1><div>Posting Details</div><div>Posted on November 13, 2026</div><div id="c">Closed : December 16, 2026</div><div>Description Ready to enable the testing...</div>`,
    fill:`()=>[]`,
    after:`async()=>{const past=ResumeApplyPage.postingClosed();document.getElementById('c').textContent='Application deadline: '+new Date(Date.now()+20*86400000).toLocaleDateString('en-US');const future=ResumeApplyPage.postingClosed();document.getElementById('c').textContent='';return {past,future};}`,
    check:({after})=>{assert.equal(after.past,'Closed : December 16, 2026');assert.equal(after.future,null);}},
  {name:"SuccessFactors' paginated picklist: an option drawn inside another counts once, and typing searches it on keyup",
    html:`<form><label for="9:_input">Country of residence</label><input aria-label="Country of residence" type="text" placeholder="No Selection" aria-controls="10:_listSelect" role="combobox" aria-required="true" aria-expanded="false" id="9:_input"><input type="hidden" name="tor__fcountry" value=""></form>`,
    setup:`const all=['No Selection','Afghanistan','Albania','United Kingdom','United States','United States Minor Outlying Islands'];const input=document.getElementById('9:_input');
      const draw=q=>{let ul=document.getElementById('10:_listSelect');if(!ul){ul=document.createElement('ul');ul.id='10:_listSelect';ul.setAttribute('role','listbox');document.body.append(ul);}
        ul.innerHTML=all.filter((n,i)=>q?n.toLowerCase().startsWith(q.toLowerCase()):i<3).map(n=>'<li role="option"><a role="menuitem" title="'+n+'">'+n+'</a></li>').join('');input.setAttribute('aria-expanded','true');
        for(const li of ul.querySelectorAll('li'))li.addEventListener('click',()=>{input.value=li.innerText;document.getElementsByName('tor__fcountry')[0].value=li.innerText;ul.remove();input.setAttribute('aria-expanded','false');});};
      input.addEventListener('click',()=>draw(''));input.addEventListener('keyup',()=>draw(input.value));`,
    fill:`fields=>[{...fields.find(f=>f.label==='Country of residence'),answer:'United States'}]`,
    after:`()=>document.getElementsByName('tor__fcountry')[0].value`,
    check:({filled,after})=>{assert.ok(!filled[0]?.error,JSON.stringify(filled));assert.equal(after,'United States');}},
  {name:"a 'you must click here to read and accept the data privacy statement' link is opened and its notice accepted",
    html:`<form><label>First Name<input name="f"></label><div id="dpcsHyperlink"><a href="#" id="dp">YOU MUST CLICK HERE TO READ and ACCEPT the data privacy statement BEFORE you click the Create Account or APPLY button.</a></div></form>`,
    setup:`document.getElementById('dp').addEventListener('click',e=>{e.preventDefault();const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML='<h2>Data Privacy Statement</h2><p>We process your personal data under this privacy statement.</p><button id="acc">Accept</button><button>Decline</button>';document.body.append(d);d.querySelector('#acc').addEventListener('click',()=>{window.accepted=true;d.remove();});});`,
    fill:`()=>[]`,
    after:`async()=>{const first=await ResumeApplyPage.openRequiredConsent();const again=await ResumeApplyPage.openRequiredConsent();return {first:first.accepted,again:again.opened,accepted:!!window.accepted};}`,
    check:({after})=>assert.deepEqual(after,{first:true,again:false,accepted:true})},
  {name:"Taleo: Apply is an input button inside the page-wide form that holds only hidden fields and buttons",
    html:`<form id="ftlform"><input type="hidden" name="lang" value="en"><input type="hidden" name="csrftoken" value="x"><h1>Senior Enterprise Application Developer</h1><p>Description of the job.</p>
      <input type="button" id="requisitionDescriptionInterface.UP_APPLY_ON_REQ.row1" class="inputbutton" title="Apply for this position online" value="Apply Online">
      <input type="button" id="requisitionDescriptionInterface.UP_ADD_TO_JOB_CART.row1" class="inputbutton" title="Add this job to your job cart" value="Add to My Job Cart"></form>`,
    setup:`document.getElementById('requisitionDescriptionInterface.UP_APPLY_ON_REQ.row1').addEventListener('click',()=>{window.applied=true;});window.opened=await ResumeApplyPage.openApplication();await new Promise(r=>setTimeout(r,150));`,
    fill:`()=>[]`,after:`()=>[window.opened.clicked,!!window.applied]`,
    check:({after})=>assert.deepEqual(after,['Apply Online',true])},
  {name:"a CloudFront 504 page is the site being down, not a posting without a description",
    html:`<h1>504 Gateway Timeout ERROR</h1><h2>The request could not be satisfied.</h2><p>We can't connect to the server for this app or website at this time. There might be too much traffic or a configuration error. Try again later.</p>`,
    setup:`document.title='ERROR: The request could not be satisfied';`,
    jd:true,
    check:result=>{assert.equal(result.serverDown,'504 Gateway Timeout ERROR');assert.equal(result.description,'');}},
  {name:"a short posting that talks about customer service is not a server error",
    html:`<h1>Customer Service Lead</h1><div class="iCIMS_JobContent"><p>Lead our customer service team. Keep service available to members around the clock and resolve escalations quickly. Requirements: 5 years of experience.</p></div>`,
    setup:`document.title='Customer Service Lead';`,
    jd:true,
    check:result=>assert.ok(!result.serverDown,JSON.stringify(result.serverDown))},
  {name:"Workday sign-in that shows only Sign in with Google / Sign in with email: email is chosen",
    host:'acme.wd1.myworkdayjobs.com',
    html:`<div data-automation-id="signInContent"><h2>Sign In</h2><button type="button" aria-label="Sign in with Google">G</button><button id="mail">Sign up with email</button></div>`,
    setup:`window.pressed=[];document.getElementById('mail').addEventListener('click',()=>pressed.push('mail'));`,
    fill:`()=>[]`,
    after:`async()=>{const page=ResumeApplyPage.authPage();const done=await ResumeApplyPage.fillAuth({});await new Promise(r=>setTimeout(r,150));return {kind:page&&page.kind,done:done.kind,pressed:window.pressed};}`,
    check:({after})=>assert.deepEqual(after,{kind:'reveal',done:'reveal',pressed:['mail']})},
  {name:"a Workday date called Invalid although its boxes read right is entered again with its own keys",
    host:'acme.wd1.myworkdayjobs.com',
    html:`<fieldset><legend><label>Date*</label></legend><div data-automation-id="dateInputWrapper" role="group">
      <input role="spinbutton" aria-label="Month" aria-valuemax="12" data-automation-id="dateSectionMonth-input" aria-valuenow="12" value="12">
      <input role="spinbutton" aria-label="Day" aria-valuemax="31" data-automation-id="dateSectionDay-input" aria-valuenow="17" value="17">
      <input role="spinbutton" aria-label="Year" aria-valuemax="9999" data-automation-id="dateSectionYear-input" aria-valuenow="2026" value="2026"></div>
      <p data-automation-id="inputAlert">Error: Invalid Date: 12//2012</p></fieldset>`,
    setup:`window.keys=[];for(const box of document.querySelectorAll('[role=spinbutton]'))box.addEventListener('keydown',e=>{keys.push(e.key);const n=+box.getAttribute('aria-valuenow')+(e.key==='ArrowUp'?1:-1);box.setAttribute('aria-valuenow',n);box.value=n;});`,
    fill:`()=>[]`,
    after:`async()=>{const r=await ResumeApplyPage.redoInvalidDates();return {redone:r.redone,keys:window.keys,day:document.querySelector('[aria-label=Day]').getAttribute('aria-valuenow')};}`,
    check:({after})=>assert.deepEqual(after,{redone:1,keys:['ArrowDown','ArrowUp'],day:'17'})},
  {name:"a posting's Email this job form and Save job toggle are never the application; Apply Now is (Phenom)",
    html:`<main><h1>Staff Software Engineer</h1><button type="button" aria-label="Save job Staff Software Engineer" aria-pressed="false">Save job</button><a href="#" class="apply-btn" role="button">Apply Now</a>
      <div class="share-widget"><h3>Email this job to</h3><form><label>Your Name<input name="yourName"></label><label>Your Email<input type="email" name="yourEmail"></label><label>Friend's Email<input type="email" name="friendEmail"></label><button type="submit">Submit</button></form></div></main>`,
    setup:`document.querySelector('.apply-btn').addEventListener('click',event=>{event.preventDefault();window.applied=true;});window.fields=ResumeApplyPage.scan().fields.length;window.final=ResumeApplyPage.finalButton();window.opened=await ResumeApplyPage.openApplication();`,
    fill:`fields=>[]`,after:`()=>[window.fields,window.final,window.opened.clicked]`,
    check:({after})=>assert.deepEqual(after,[0,null,'Apply Now'])},
  {name:'a bot check in front of the site is never taken for the job description',
    jd:true,
    html:`<div>carefirstcareers.ttcportals.com</div><h1>Performing security verification</h1><p>This website uses a security service to protect against malicious bots. This page is displayed while the website verifies you are not a bot.</p>`,
    check:job=>{assert.equal(job.description,'');assert.equal(job.botCheck,true);}},
  {name:'a consent window Apply opened is agreed to and gone on from, and Apply is not pressed again',
    html:`<main><h1>Engineer</h1><a href="#" id="apply" class="apply-btn">Apply</a></main>`,
    setup:`window.opens=0;document.getElementById('apply').addEventListener('click',event=>{event.preventDefault();window.opens++;const d=document.createElement('div');d.className='modal';d.setAttribute('role','dialog');d.style.height='200px';
      d.innerHTML='<p>Please read and agree to the terms.</p><label><input type="checkbox" id="agree"> I agree to the terms</label><button type="button">I do not agree</button><button type="button" id="go">I AGREE TO THESE TERMS</button>';document.body.append(d);
      d.querySelector('#go').addEventListener('click',()=>{window.went=d.querySelector('#agree').checked;d.remove();});});
      window.first=await ResumeApplyPage.openApplication();await new Promise(r=>setTimeout(r,150));window.second=await ResumeApplyPage.openApplication();await new Promise(r=>setTimeout(r,400));`,
    fill:`fields=>[]`,after:`()=>[window.first.clicked,window.second.clicked,window.opens,window.went]`,
    check:({after})=>assert.deepEqual(after,['Apply','I AGREE TO THESE TERMS',1,true])},
  {name:"a date picker made as a web component is read by its title, and Today's Date gets today",
    html:`<div><label for="309:_datepicker"><span>*</span>&nbsp;Today's Date</label><div id="309:_datepicker"><ui5-date-picker-xweb-calendar-widget id="dp" data-testid="datePicker" title="Today's Date" required placeholder="MM/DD/YYYY"></ui5-date-picker-xweb-calendar-widget></div></div>`,
    setup:`{const host=document.getElementById('dp');host.attachShadow({mode:'open'}).innerHTML='<span><input></span>';}`,
    fill:`fields=>[{...fields[0],answer:'2030-12-06'}]`,after:`()=>document.getElementById('dp').shadowRoot.querySelector('input').value`,
    check:({fields,filled,after})=>{assert.deepEqual(fields.map(field=>[field.label,field.required]),[["Today's Date",true]]);assert.equal(filled[0].error,undefined);assert.equal(after,'12/06/2030');}},
  {name:"SuccessFactors' Resume \"+\" button is the resume upload, and a cover letter is not",
    html:`<div class="attachmentField"><label><span class="requiredField">*</span>&nbsp;Resume</label><div id="56:_attachDownloadLabel" role="button" style="display:none"><span>Upload a Resume</span></div><span tabindex="0" role="button" id="56:_attachIcon">+</span></div>
      <div class="attachmentField"><label>Cover letter</label><span tabindex="0" role="button" id="58:_attachIcon">+</span></div><label>How many years of experience do you have?<input name="y"></label>`,
    fill:`fields=>[{...fields.find(field=>/years/.test(field.label)),answer:'10 years'}]`,after:`()=>document.querySelector('input[name=y]').value`,
    check:({fields,after})=>{assert.deepEqual(fields.map(field=>[field.label,field.type,!!field.resumeUpload,!!field.required,!!field.answered]),[['Resume','file',true,true,false],['How many years of experience do you have?','text',false,false,false]]);assert.equal(after,'10');}},
  {name:'folded sections are opened before the page is read (SuccessFactors "Expand all sections")',
    html:`<div><a role="button" tabindex="0" id="30:_expandAllSections" class="expandCollapseTxt"><span aria-hidden="true"></span>Expand all sections</a></div><div id="sec" style="display:none"><label>First Name<input name="f"></label><label>Resume<input type="file" name="r"></label></div>`,
    setup:`document.getElementById('30:_expandAllSections').addEventListener('click',()=>{document.getElementById('sec').style.display='';});window.opened=ResumeApplyPage.expandSections();`,
    check:fields=>assert.deepEqual(labels(fields),['First Name','Resume'])},
  {name:'a sign-up form gets the email twice, the countries and its privacy statement accepted (SuccessFactors)',
    html:`<form><h1>Create an Account</h1><label for="u">Email Address</label><input id="fbclc_userName" name="fbclc_userName"><label for="c">Retype Email Address</label><input id="fbclc_emailConf" name="fbclc_emailConf" title="Retype Email Address:">
      <label>Choose Password<input type="password" id="p1"></label><label>Retype Password<input type="password" id="p2"></label>
      <label for="itu">Country/Region Code</label><select id="fbclc_ituCode" name="fbclc_ituCode"><option value="">--</option><option value="CA">Canada (+1)</option><option value="US">United States (+1)</option></select>
      <label for="co">Country/Region of Residence</label><select id="fbclc_country" name="fbclc_country" aria-label="Country/Region of Residence"><option value="">Please select</option><option value="CA">Canada</option><option value="US">United States</option></select>
      <a id="dataPrivacyId" aria-haspopup="dialog" role="button">Read and accept the data privacy statement.</a><input type="hidden" id="dpcs"><button id="go" type="button">Create Account</button></form>`,
    setup:`document.getElementById('dataPrivacyId').addEventListener('click',()=>{const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML='<p>Statement</p><button type="button">Accept</button>';d.querySelector('button').addEventListener('click',()=>{document.getElementById('dpcs').value='yes';d.remove();});document.body.append(d);});
      document.getElementById('go').addEventListener('click',()=>{window.sent=true;});
      window.done=await ResumeApplyPage.fillAuth({email:'a@b.co',password:'Sample-1x',country:'United States'});await new Promise(r=>setTimeout(r,300));`,
    fill:`fields=>[]`,
    after:`()=>[window.done.kind,document.getElementById('fbclc_emailConf').value,document.getElementById('fbclc_ituCode').value,document.getElementById('fbclc_country').value,document.getElementById('dpcs').value,!!window.sent]`,
    check:({after})=>assert.deepEqual(after,['signup','a@b.co','US','US','yes',true])},
  {name:"a careers site's own job search is never taken for the application",
    html:`<div class="well" role="search"><input type="search" name="q" aria-label="Search by Keyword"><button>Search Jobs</button></div><div><input name="q" placeholder="Search by Keyword" data-testid="searchByKeywords"><input name="location" placeholder="Search by location"></div>
      <form><label>First name<input name="first"></label><label>Why do you want to join?<textarea name="why"></textarea></label></form>`,
    check:fields=>assert.deepEqual(labels(fields),['First name','Why do you want to join?'])},
  {name:'a form the site empties after Submit counts as sent; one it refuses does not',
    html:`<form id="f"><label>First<input name="a" value="Ann"></label><label>Last<input name="b" value="Lee"></label><label>Email<input name="c" value="a@b.co"></label><label>Phone<input id="p" name="d" value="+1 (415) 555-0100"></label><button type="submit">Submit application</button></form>`,
    fill:`fields=>[]`,
    after:`async()=>{const clicked=ResumeApplyPage.clickSubmit();await new Promise(done=>setTimeout(done,200));document.getElementById('p').setAttribute('aria-invalid','true');const refused=ResumeApplyPage.submitState(clicked.before).emptied;
      document.getElementById('p').removeAttribute('aria-invalid');for(const box of document.querySelectorAll('input'))box.value='';return [refused,ResumeApplyPage.submitState(clicked.before).emptied];}`,
    setup:`document.getElementById('f').addEventListener('submit',event=>event.preventDefault());`,
    check:({after})=>assert.deepEqual(after,[false,true])},
  {name:"Zoho's return to its posting after Submit is recognised, its open form is not",
    host:'acme.zohorecruit.com',
    html:`<div id="form"><label>Email<input name="e"></label><label>Name<input name="n"></label><button type="button">Submit Application</button></div><div id="posting" style="display:none"><h1>Engineer</h1><button type="button">I'm interested</button></div>`,
    fill:`fields=>[{...fields[1],answer:'Ann'}]`,
    after:`()=>{const open=ResumeApplyPage.submitState([]);document.getElementById('form').remove();document.getElementById('posting').style.display='';const back=ResumeApplyPage.submitState([]);return [open.backOnPosting,back.backOnPosting,back.formGone,back.confirmed];}`,
    check:({after})=>assert.deepEqual(after,[false,true,true,false])},
  {name:"a page that only says a sign-in link was emailed is recognised",
    html:`<h2>Check your email</h2><p>We've sent you a secure login link</p><button type="button">Resend link</button><form id="f" style="display:none"><input name="x"></form>`,
    setup:`window.kind=ResumeApplyPage.blocker()?.kind;document.getElementById('f').style.display='';window.withForm=ResumeApplyPage.blocker()?.kind || '';`,
    fill:`fields=>[]`,after:`()=>[window.kind,window.withForm]`,
    check:({after})=>assert.deepEqual(after,['email-link',''])},
  {name:"a page waiting for an emailed verification link is recognised, a thank-you page is not",
    html:`<div id="v"><h2>Verify your email</h2><p>We sent you an email. Open the link in it to continue.</p></div>`,
    setup:`window.kinds=[ResumeApplyPage.blocker()?.link];document.getElementById('v').innerHTML='<h2>Thank you for applying</h2><p>We have sent a confirmation email to you.</p>';window.kinds.push(ResumeApplyPage.blocker()?.kind || '');`,
    fill:`fields=>[]`,after:`()=>window.kinds`,
    check:({after})=>assert.deepEqual(after,['verify',''])},
  {name:'"Continue with Google" is never the way on, even while Continue is greyed out',
    html:`<form><label>Email<input type="email" name="e"></label><button type="button" id="c">Continue</button><button type="button">Continue with Google</button></form>`,
    fill:`fields=>[]`,
    after:`()=>{const on=ResumeApplyPage.clickNext();document.getElementById('c').disabled=true;const off=ResumeApplyPage.clickNext();document.getElementById('c').remove();return [on,off,ResumeApplyPage.clickNext()];}`,
    check:({after})=>assert.deepEqual(after,[{clicked:'Continue'},{disabled:true,name:'Continue'},null])},
  {name:"a Cornerstone posting is read from its own viewer",
    host:'acme.csod.com',jd:true,
    html:`<div class="p-view-jobdetails"><h1 data-tag="ReqTitle">Full Stack Engineer</h1><div class="p-view-jobdetailsad"><button>Apply Now</button><div class="p-htmlviewer"><p>${'You will build data tools for public programs. '.repeat(40)}</p></div></div></div>`,
    check:job=>{assert.equal(job.title,'Full Stack Engineer');assert.ok(job.description.length>1500);assert.doesNotMatch(job.description,/Apply Now/);}},
  {name:"a Workday date its calendar sets to the next day is put right",
    host:'acme.wd1.myworkdayjobs.com',
    html:`<form><div data-automation-id="formField-dateSignedOn"><fieldset><legend><label>Date*</label></legend><div data-automation-id="dateInputWrapper"><input role="spinbutton" aria-label="Month" aria-valuemax="12" aria-valuemin="1" data-automation-id="dateSectionMonth-input" id="d-month"><input role="spinbutton" aria-label="Day" aria-valuemax="31" aria-valuemin="1" data-automation-id="dateSectionDay-input" id="d-day"><input role="spinbutton" aria-label="Year" aria-valuemax="9999" aria-valuemin="1" data-automation-id="dateSectionYear-input" id="d-year"><div role="button" data-automation-id="dateIcon" aria-label="Calendar">cal</div></div></fieldset></div></form>`,
    setup:`{const wrap=document.querySelector('[data-automation-id="dateInputWrapper"]');
      for(const box of wrap.querySelectorAll('input')){const keep=()=>box.setAttribute('aria-valuenow',box.value);box.addEventListener('input',keep);box.addEventListener('keydown',event=>{const step={ArrowUp:1,ArrowDown:-1}[event.key];if(step){box.value=String(+box.value+step);keep();}});}
      wrap.querySelector('[role=button]').addEventListener('click',()=>{const pop=document.createElement('div');pop.setAttribute('role','dialog');pop.innerHTML='<h3>December 2026</h3><button type="button">16</button><button type="button">17</button>';document.body.append(pop);
        pop.addEventListener('click',()=>{const day=document.getElementById('d-day');day.value='17';day.setAttribute('aria-valuenow','17');pop.remove();});});}`,
    fill:`fields=>['12','2026-12-16','2026'].map((answer,index)=>({...fields[index],answer}))`,
    after:`()=>['month','day','year'].map(name=>document.getElementById('d-'+name).getAttribute('aria-valuenow'))`,
    check:({filled,after})=>{assert.deepEqual(filled.map(item=>item.error),[undefined,undefined,undefined]);assert.deepEqual(after,['12','16','2026']);}},
  {name:"Rippling's own questions are read from the words above their boxes",
    host:'ats.rippling.com',
    html:`<form><div><div><p>How many years of experience do you have?</p></div><div data-testid="field"><div data-testid="select-controller"><div id="field-1" role="combobox" aria-label="Select" aria-haspopup="listbox" aria-required="true" tabindex="0">8+ years</div></div></div></div>
      <div><div><p>Please type "Opt-In" to acknowledge.</p></div><div data-testid="field"><input id="field-2" aria-required="true" name="AQfM3BGa8Y"></div></div>
      <div data-testid="field"><span id="field-3-label">Email</span><input id="field-3" aria-labelledby="field-3-label" name="x"></div></form>`,
    check:fields=>{assert.deepEqual(labels(fields),['How many years of experience do you have?','Please type "Opt-In" to acknowledge.','Email']);assert.equal(fields[0].answered,true);}},
  {name:'a choice shown beside its search box (Ant Design, the first react-select) counts as chosen',
    html:`<form><label for="a">Contact method</label><div class="ant-select"><div class="ant-select-selector"><input id="a" role="combobox" readonly type="search"><span class="ant-select-selection-item">Email</span></div></div>
      <label for="b">Source</label><div class="Select"><div class="Select-control"><span class="Select-value-label">LinkedIn</span><input id="b" role="combobox"></div></div></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>field.answered),[true,true])},
  {name:"Taleo's Register step is filled and moved on from by its arrow, and its pick-list is set through its window",
    host:'phf.tbe.taleo.net',
    html:`<form><div class="oracletaleocwsv2-step" id="s1"><h2>Email Registration</h2><label>Email Address<input type="email" name="email"></label><label>Password<input type="password" name="p1"></label><label>Re-type new password<input type="password" name="p2"></label></div>
      <div class="oracletaleocwsv2-step" id="s2" style="display:none"><input type="file" name="resume_template"><label>Work Authorization<select name="w"><option value="x">Please select</option><option>Authorized</option><option>Not authorized</option></select></label>
        <div class="oracletaleocwsv2-multiselect"><label for="field_1">Prior experience?</label><div class="oracletaleocwsv2-multiselect-popup" style="display:none"><div><input type="checkbox" value="Yes"><label>Yes</label></div><div><input type="checkbox" value="No"><label>No</label></div><a class="btn-primary oracletaleocwsv2-close-popup-trigger">Save</a></div>
        <input type="text" id="field_1" class="oracletaleocwsv2-multiselect-input" required><button type="button" class="oracletaleocwsv2-multiselect-trigger">+</button></div></div>
      <a href="#" class="oracletaleocwsv2-arrow-nav-next" aria-label="next">&gt;</a><button type="submit" style="display:none">Submit</button></form>`,
    setup:`{const $=id=>document.querySelector(id),pop=$('.oracletaleocwsv2-multiselect-popup');
      $('.oracletaleocwsv2-arrow-nav-next').addEventListener('click',event=>{event.preventDefault();if($('[name=email]').value && $('[name=p1]').value && $('[name=p1]').value===$('[name=p2]').value){$('#s1').style.display='none';$('#s2').style.display='';}});
      $('button.oracletaleocwsv2-multiselect-trigger').addEventListener('click',()=>{pop.style.display='';});
      for(const row of pop.querySelectorAll('div')){const box=row.querySelector('input');box.addEventListener('click',event=>event.preventDefault());row.querySelector('label').addEventListener('click',()=>{box.checked=!box.checked;});}
      pop.querySelector('a').addEventListener('click',()=>{pop.style.display='none';$('#field_1').value=[...pop.querySelectorAll('input:checked')].map(box=>box.value).join(', ');});
      const made=await ResumeApplyPage.fillAuth({email:'a@b.co',password:'Sample-1x'});window.made=made;await new Promise(done=>setTimeout(done,300));}`,
    fill:`fields=>[{...fields.find(field=>field.controlKind==='taleo-pick'),answer:['Yes']}]`,
    after:`()=>({made:window.made.done,picked:document.getElementById('field_1').value,next:ResumeApplyPage.clickNext()})`,
    check:({fields,filled,after})=>{assert.deepEqual(fields.map(field=>[field.type,field.options,field.answered]),[['select',['Authorized','Not authorized'],false],['combobox',['Yes','No'],false]]);
      assert.equal(filled[0].error,undefined);assert.deepEqual(after,{made:true,picked:'Yes',next:{clicked:'Next'}});}},
  {name:"a reference's name, email and phone are left for you, and your own are not",
    html:`<form><label>Name (required)<input id="a"></label><label>Email Address (required)<input id="b"></label><label>Phone Number<input id="c"></label><label>Personal or Work Reference? (required)<select id="d"><option value="">--</option><option>Personal</option><option>Professional</option></select></label>
      <label>Contact preference<input id="contactPreference"></label><h3>Your details</h3><label>Full name<input id="mine"></label><label>Job reference number<input id="jobReference"></label>
      <h3>Professional References</h3><label>Full name<input id="e"></label><label>Phone<input id="f"></label><h3>Contact</h3><label>Email<input id="g"></label></form>`,
    check:fields=>assert.deepEqual(fields.map(field=>field.manualOnly),[true,true,true,true,false,false,false,true,true,false])},
  {name:'Paylocity is given time to read the resume before the form is filled',
    host:'recruiting.paylocity.com',
    html:`<form><div id="up"><label>Resume<input type="file" id="btn-resume" accept=".pdf"></label></div><label>City<input id="city"></label><div id="late"></div></form>`,
    setup:`document.getElementById('btn-resume').addEventListener('change',()=>{setTimeout(()=>{document.getElementById('up').innerHTML='<div>resume.pdf</div>';},600);
      setTimeout(()=>{document.getElementById('late').innerHTML='<label>Company Name<input id="workHistory.companyName.0" value="Acme"></label>';},2500);});`,
    fill:`fields=>{window.uploadId=fields[0].id;return [{...fields[0],file:{name:'resume.pdf',base64:btoa('x')}}];}`,
    after:`async()=>{const done=await ResumeApplyPage.uploadFinished(window.uploadId);return {done,late:!!document.getElementById('workHistory.companyName.0')};}`,
    check:({filled,after})=>{assert.equal(filled[0].error,undefined);assert.deepEqual(after,{done:{status:'done'},late:true});}},
  {name:'a question answered before its box turned into a date box is still found',
    html:`<form><label>Available to Start<input id="d" type="date" placeholder="mm/dd/yyyy"></label></form>`,
    fill:`fields=>[{...fields[0],id:'gone',scanId:'old',type:'text',answer:'12/21/2030'}]`,after:`()=>document.getElementById('d').value`,
    check:({filled,after})=>{assert.equal(filled[0].error,undefined);assert.equal(after,'2030-12-21');}},
  {name:"Paylocity's work history and education boxes know their entry and part",
    host:'recruiting.paylocity.com',
    html:`<form><label>Company Name (required)<input id="workHistory.companyName.1"></label><label>Company Website<input id="workHistory.companyUrl.1"></label><label>Start Date<input id="txt-workHistory-startDate-1" placeholder="MM/YYYY"></label>
      <label>City<input id="public-candidate-work-history-address-1-city" required></label><label>School Name (required)<input id="educationHistory.name.0"></label></form>`,
    check:fields=>{assert.deepEqual(fields.map(field=>[field.experience.section,field.experience.index,field.experience.key,field.required]),
      [['work',1,'company',true],['work',1,'other',false],['work',1,'start',false],['work',1,'other',false],['education',0,'school',true]]);}},
];

async function load(win,host) {
  await win.loadURL(`https://${host}/`);
  await win.webContents.executeJavaScript(tools);
}
function scan(win,{html,setup='',discover=false,fill='',after='',state=false,before=[],finalBtn=false,nextBtn=false,missed=false,applied=false,jd=false}) {
  return win.webContents.executeJavaScript(`(async()=>{
    document.body.innerHTML=${JSON.stringify(html)};
    const host=document.getElementById('host');
    if(host)host.attachShadow({mode:'open'}).innerHTML='<label>Inside shadow<input name="s"></label>';
    ${setup}
    if(${jd})return ResumeApplyPage.job();
    const scanned=ResumeApplyPage.scan();
    if(${!!missed})return {fields:scanned.fields,missed:scanned.missed};
    const fields=scanned.fields;
    if(${state})return ResumeApplyPage.submitState(${JSON.stringify(before)});
    if(${applied})return ResumeApplyPage.alreadyApplied();
    if(${finalBtn})return ResumeApplyPage.finalButton();
    if(${nextBtn})return ResumeApplyPage.clickNext();
    if(${!!fill}){const filled=await ResumeApplyPage.fill((${fill || 'null'})(fields));return {fields,filled,after:await (${after || 'null'})()};}
    return ${discover}?(await ResumeApplyPage.discoverOptions()).fields:fields;
  })()`);
}

app.whenReady().then(async()=>{
  let failed=0;
  try {
    const win=new BrowserWindow({show:false,width:1200,height:900,webPreferences:{sandbox:true,contextIsolation:true}});
    await session.defaultSession.protocol.handle('https',()=>new Response('<!doctype html><html><body></body></html>',{headers:{'Content-Type':'text/html'}}));
    let host='';
    for(const item of cases) {
      const wanted=item.host || 'question-scan.fixture';
      if(wanted!==host){await load(win,wanted);host=wanted;}
      let error=null;
      try {item.check(await scan(win,item));}catch(caught){error=caught;}
      if(item.pending) console.log(error?`PENDING (${item.pending}): ${item.name}`:`NOW PASSING, remove pending: ${item.name}`);
      else if(error){failed++;console.error(`FAIL: ${item.name}\n  ${error.message.replace(/\n/g,'\n  ')}`);}
      else console.log(`PASS: ${item.name}`);
    }
  }catch(error){failed++;console.error(error);}
  app.exit(failed?1:0);
});
