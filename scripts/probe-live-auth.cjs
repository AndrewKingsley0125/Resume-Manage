// Checks the sign-in / sign-up handling against a live job site, without making an account:
// the page tools read the page, switch between its Sign In and Create Account forms, and fill
// the account boxes with a placeholder address - and the final press is caught before the site
// hears it, so nothing is ever submitted.
//   node scripts/probe-live-auth.cjs <url> [out.html]
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
if(!process.versions.electron) {
  const {spawnSync}=require('node:child_process');
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const result=spawnSync(require('electron'),[__filename,...process.argv.slice(2)],{env,stdio:'inherit',windowsHide:true});
  process.exit(result.status || (result.error?1:0));
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'resume-live-auth-')));
const tools=fs.readFileSync(path.join(__dirname,'../chrome-extension/page-tools.js'),'utf8');
const args=process.argv.slice(process.argv.findIndex(a=>a===__filename)+1);
const [url,out]=[process.env.PROBE_URL||args[0],process.env.PROBE_OUT||args[1]];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Every press on the page is recorded and stopped before the site's own handlers see it.
const CATCH=`(()=>{if(window.__caught)return;window.__caught=[];
  const name=el=>{const e=el&&el.closest?el.closest('[data-automation-id]'):null;return (e?e.getAttribute('data-automation-id'):'')+' | '+((el&&(el.innerText||el.getAttribute&&el.getAttribute('aria-label')))||'').trim().slice(0,40);};
  for(const type of ['pointerdown','mousedown','pointerup','mouseup','click','submit'])
    window.addEventListener(type,event=>{if(!window.__stop||event.target.matches&&event.target.matches('input[type=checkbox],label'))return;window.__caught.push(type+': '+name(event.target));event.preventDefault();event.stopImmediatePropagation();},true);
})()`;

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1400,height:1000,webPreferences:{sandbox:true,contextIsolation:false}});
  const run=code=>win.webContents.executeJavaScript(code,true);
  const inject=()=>run(`${tools};${CATCH};true`);
  const report=(step,value)=>console.log(step+':',JSON.stringify(value));
  try {
    await win.loadURL(url);
    // Workday draws itself after load.
    for(let i=0;i<40;i++){await delay(500);if(await run(`!!document.querySelector('input[type="password"]')`))break;}
    await inject();
    report('page title',await run('document.title'));
    report('blocker',await run('ResumeApplyPage.blocker()'));
    const first=await run('ResumeApplyPage.authPage()');
    report('authPage',first);
    if(out)fs.writeFileSync(out,await run('document.documentElement.outerHTML'));
    // To the other form and back - these are only links between two forms, so they are let through.
    const other=first&&first.kind==='signup'?'signin':'signup';
    report(`switchAuth(${other})`,await run(`ResumeApplyPage.switchAuth('${other}')`));
    await delay(2500);await inject();
    report('authPage after switch',await run('ResumeApplyPage.authPage()'));
    report(`switchAuth(${first&&first.kind||'signup'})`,await run(`ResumeApplyPage.switchAuth('${first&&first.kind==='signin'?'signin':'signup'}')`));
    await delay(2500);await inject();
    const back=await run('ResumeApplyPage.authPage()');
    report('authPage back',back);
    // Fill, with the final press caught.
    await run('window.__stop=true;window.__caught=[];true');
    const filled=await run(`ResumeApplyPage.fillAuth({email:'probe@example.invalid',password:'Probe#2026x',firstName:'Probe',lastName:'Test',phone:'5555550100'})`);
    await delay(400);
    report('fillAuth',filled);
    report('boxes',await run(`[...document.querySelectorAll('input')].filter(i=>i.offsetParent||i.type==='checkbox').map(i=>({id:i.getAttribute('data-automation-id')||i.id||i.name,type:i.type,value:i.type==='checkbox'?i.checked:i.value}))`));
    report('presses caught (never reached the site)',await run('window.__caught'));
    // With PROBE_SUBMIT=1, the press is let through once with an address that is not one, so the
    // site's own checks answer and no account can be made: what it complains about shows whether
    // it took the values that were filled in.
    if(process.env.PROBE_SUBMIT) {
      await run('window.__stop=false;true');
      report('fillAuth (not an address)',await run(`ResumeApplyPage.fillAuth({email:'not-an-address',password:'Probe#2026x'})`));
      await delay(3000);
      report('site says',await run(`[...document.querySelectorAll('[role="alert"],[data-automation-id*="error" i],[id*="error" i]')].map(e=>e.innerText.trim()).filter(Boolean).slice(0,8)`));
      report('error elements',await run(`[...document.querySelectorAll('[role="alert"],[data-automation-id*="error" i],[id*="error" i],[aria-live]')].map(e=>({tag:e.tagName,id:e.id,auto:e.getAttribute('data-automation-id'),role:e.getAttribute('role'),live:e.getAttribute('aria-live'),cls:String(e.className).slice(0,60),shown:!!(e.offsetWidth||e.offsetHeight),text:e.innerText.trim().slice(0,80)}))`));
      report('authError',await run('ResumeApplyPage.authError()'));
      report('checkbox',await run(`document.querySelector('[data-automation-id="createAccountCheckbox"]')?.checked`));
    }
  } catch(error){console.error('PROBE FAILED',error);process.exitCode=1;}
  app.quit();
});
