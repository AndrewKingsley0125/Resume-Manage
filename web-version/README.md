# Resume Manager — web version

The same app as the Electron desktop version, served by a small Node server and opened in a browser.
Profiles, the resume editor and templates, PDF + DOCX export, Manage process, ZIP export/import,
backup/restore, job discovery, and Auto/hands-on mode with the Chrome extension all work as before.

## Run it

Requires Node 22.5 or newer and Chrome or Edge installed (used headless to render PDFs).

```
cd web-version
npm install
npm start
```

Open http://localhost:17380.

**Close the desktop app first.** The Chrome extension talks to `127.0.0.1:17373`, and only one of the two
(desktop or web) can serve that port. Unless the desktop app is closed, Auto mode shows
"Port 17373 is in use".

## Moving your data over from the desktop app

The web version keeps its own data in `web-version/data/`. The desktop app's encrypted fields can only be
opened by the desktop app, so move data with a backup:

1. Desktop app → **Backup** (saves a JSON file).
2. Web version → **Restore** → choose that file.

Company application folders stay where they are: point each profile's save folder at the same folder.

## Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `17380` | Web port |
| `HOST` | `127.0.0.1` | Listen address. Anything other than this computer requires `APP_PASSWORD` |
| `APP_PASSWORD` | none | Turns on a sign-in page |
| `DATA_DIR` | `web-version/data` | Profiles, resumes, prompts, JDs, discovery database, encryption key |
| `ALLOWED_HOSTS` | none | Extra host names the site is reached by, comma-separated (e.g. `resume.example.com`) |
| `COOKIE_SECURE` | off | Set to `1` when served over HTTPS |
| `CHROME_PATH` | auto-detected | Browser used for PDF rendering |
| `RM_SECRET` | key file in `DATA_DIR` | Key for encrypting SSN / licence / date of birth and the job-site password |

## What is different from the desktop app

| Desktop | Web |
|---|---|
| Native folder picker | Folder browser in the page (folders on the computer running the server) |
| Save dialogs (backup, applications ZIP) | The file is downloaded |
| Open dialogs (restore, import ZIP) | Choose the file in the browser; it is uploaded |
| Reveal / Open folder | Opens Explorer when you use the app on the server's computer. From another device, the file (or the folder as a ZIP) is downloaded instead |
| Windows notifications | Browser notifications (allow them on the first click) |
| One window per profile in Auto mode | One browser tab per profile |
| Keeps running in the tray | Keeps running as long as `npm start` runs. Auto mode's board runs in the page, so keep the tab open |
| OS key store encryption | AES-256-GCM with a key in `DATA_DIR/secret.key` (keep that file private and backed up) |

Files are only read, renamed or deleted inside a profile's save folder.

## Using it from another device

`HOST=0.0.0.0 APP_PASSWORD=... npm start` makes it reachable on your network, behind a sign-in page. Put it
behind HTTPS (and set `COOKIE_SECURE=1`) before exposing it beyond your own network.

The Chrome extension is unchanged and still connects to `127.0.0.1:17373`. So Auto mode works only in Chrome
on the same computer that runs the server. The rest of the app works from any browser.

## Layout

```
server/            the Node server (replaces src/main/main.js and preload.js)
  index.js         HTTP server: static files, sign-in, /api/rpc/<channel>, events, uploads, downloads
  handlers.js      the IPC handlers from main.js, as HTTP calls
  core.js          storage and application-folder functions, copied from main.js
  pdf.js           HTML to PDF with headless Chrome (replaces printToPDF)
  cipher.js        encryption (replaces Electron safeStorage)
src/               copied from the desktop app's src/
  renderer/        the UI, plus web-api.js (window.api over HTTP, in place of preload.js)
  shared/ discovery/ prompts/ main/ (the Electron-free modules)
tests/
```

`src/` is a copy. Changes made to the desktop app (such as a new `src/prompts/resume-new.md`) need copying
here too.
