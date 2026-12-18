// How an emailed link is read from a Gmail conversation, on a page built like one: emails from
// the same site grouped together, folded but for the last, their repeated part behind "...".
const {app, BrowserWindow} = require('electron');
const assert = require('assert'), fs = require('fs'), path = require('path');
const source = fs.readFileSync(path.join(__dirname, '../chrome-extension/background.js'), 'utf8');
const openMail = /async function openMail\([^)]*\) \{[\s\S]*?\n\}\n/.exec(source)[0];
const now = Date.now(), minute = at => new Date(at).toLocaleString('en-US', {weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'});
// Seconds from when the link was asked for to when each email arrived.
const message = (name, seconds, ids) => `<div role="listitem" ${ids ? `data-legacy-message-id="${(BigInt(now + seconds * 1000) << 20n).toString(16)}"` : ''}><div class="gE">JOIN <span class="g3" title="${minute(now + seconds * 1000)}">time</span></div>
  <div class="a3s off"><p>Hello again</p><div class="ajR" aria-label="Show trimmed content" aria-expanded="false">...</div><div class="off rest"><a href="https://join.com/auth?token=${name}"><span>Sign In</span></a></div></div></div>`;
const page = (mails, ids) => `<style>.off{display:none}</style><table><tr class="zA"><td class="y6">Your sign-in link</td></tr></table>
  <div role="main" class="off" id="talk"><div role="list">${mails.map(([name, seconds]) => message(name, seconds, ids)).join('')}</div></div>`;
app.whenReady().then(async () => {
  let failed = 0;
  const win = new BrowserWindow({show: false, width: 1000, height: 800});
  const read = async (name, mails, args, check, {ids = true, reveals = true, undrawn = false, whole = false} = {}) => {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page(mails, ids)));
    const got = await win.webContents.executeJavaScript(`(async()=>{
      document.querySelector('.y6').addEventListener('click',()=>setTimeout(()=>document.getElementById('talk').classList.remove('off'),400));
      if(${undrawn}){const style=document.createElement('style');style.textContent='.a3s{display:none!important}';document.head.append(style);}
      if(${whole}){const last=document.querySelector('[role=listitem]:last-child'),dots=last.querySelector('.ajR'),body=last.querySelector('.a3s');last.insertBefore(dots,body);body.style.display='none';last.querySelector('.rest').classList.remove('off');dots.addEventListener('click',()=>{body.style.display='';});}
      for(const item of document.querySelectorAll('[role=listitem]')){item.querySelector('.gE').addEventListener('click',()=>item.querySelector('.a3s').classList.toggle('off'));
        if(${reveals})item.querySelector('.ajR').addEventListener('click',()=>item.querySelector('.rest').classList.remove('off'));}
      document.querySelector('[role=listitem]:last-child .a3s').classList.remove('off');
      ${openMail};return openMail(...${JSON.stringify(args)});})()`);
    try {check(got);console.log('PASS: ' + name);} catch (error) {failed++;console.error('FAIL: ' + name + '\n  ' + error.message + '\n  ' + JSON.stringify(got));}
  };
  const link = name => got => assert.deepEqual(got.links, [{text: 'Sign In', href: 'https://join.com/auth?token=' + name}]);
  const three = [['before', -200], ['mine', 4], ['other', 130]];
  await read('the email that arrived closest after the link was asked for is taken, not the newest', three, [0, now], link('mine'));
  await read('the same by the minute Gmail shows, where its ids are missing', [['before', -200], ['mine', 61], ['other', 400]], [0, now], link('mine'), {ids: false});
  await read('the next one, when that link was already used by another job', three, [0, now, 1], link('other'));
  await read('emails from before the link was asked for are not taken while a new one may come', [['a', -300], ['b', -200]], [0, now], got => assert.equal(got.early, true));
  await read('after a while with nothing newer, the last one before is', [['a', -300], ['b', -200]], [0, now, 0, true], link('b'));
  await read('without knowing when it was asked for, the newest is', three, [0], link('other'));
  await read('a button Gmail keeps hidden is still read by its words', three, [0, now], link('mine'), {reveals: false});
  await read('an email hidden whole behind "...", a repeat of those before it, is opened and read', three.slice(0, 2), [0, now], got => {link('mine')(got);assert.match(got.full, /Hello again Sign In|Hello again .*Sign In/);}, {whole: true});
  await read('an email Gmail opened but does not draw (a tab behind others) is read all the same', three, [0, now], link('mine'), {undrawn: true});
  app.exit(failed ? 1 : 0);
});
