// HTML to PDF with headless Chrome (puppeteer-core), in place of Electron's printToPDF.
// Same settings as the desktop app: A4, backgrounds printed, no margins, page JavaScript off.
// Uses the Chrome or Edge already installed; set CHROME_PATH to choose another browser.
const fs = require('node:fs');
const path = require('node:path');

function findBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    local && path.join(local, 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  ].filter(Boolean);
  return candidates.find(p => {try {return fs.statSync(p).isFile();} catch (_) {return false;}}) || '';
}

let browserPromise = null;
async function browser() {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b && b.connected) return b;
    browserPromise = null;
  }
  const executablePath = findBrowser();
  if (!executablePath) throw new Error('No Chrome or Edge found to render PDFs. Install Chrome or set CHROME_PATH.');
  const puppeteer = require('puppeteer-core');
  browserPromise = puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions'],
  });
  return browserPromise;
}

// One render at a time keeps memory flat; resumes render in well under a second.
let queue = Promise.resolve();
function htmlToPdf(html) {
  const run = queue.then(async () => {
    const page = await (await browser()).newPage();
    try {
      await page.setJavaScriptEnabled(false);
      await page.setContent(html, {waitUntil: 'load', timeout: 30000});
      return Buffer.from(await page.pdf({format: 'A4', printBackground: true, margin: {top: 0, bottom: 0, left: 0, right: 0}}));
    } finally {
      await page.close().catch(() => {});
    }
  });
  queue = run.catch(() => {});
  return run;
}

async function closePdf() {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  if (b) await b.close().catch(() => {});
}

module.exports = {htmlToPdf, closePdf, findBrowser};
