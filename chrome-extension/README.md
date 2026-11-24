# Resume Manager Apply

Standalone Chrome extension with a side-panel workspace and automatic job opening. No build step, npm dependencies, API key, or automatic application submission. Native split view requires Chrome 155 or newer; older versions use grouped tabs.

## Install and connect

1. Restart Resume Manager from the updated source (`npm start`), or rebuild and install the desktop app. Keep it running.
2. Set a profile to **Chrome extension (Auto)**. Set its export folder and save job links.
3. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this `chrome-extension` directory (the directory containing `manifest.json`). Pin the extension if useful.
4. Click the extension icon to open the workspace in Chrome's side panel. In that panel, enter a name and the pairing code displayed by Resume Manager. Click **Connect**.
5. In the app, select the linked extension and click **Send to extension** beside a saved job. The extension receives the assignment and automatically opens the job site beside ChatGPT. Select the job in the side panel to continue.

The app accepts up to eight linked extension installations/Chrome profiles in total. Each extension receives only jobs assigned to it. A Chrome profile normally has one installation of this extension; use different Chrome profiles for separate instances.

## Full auto

Click **Full auto** in the Job step of a job's Resume Apply window, or on the job's card in the app. It runs every step by itself:

1. Reopens the job and ChatGPT tabs if they were closed, and checks the pages are ready. From the panel it asks for site access in the same click.
2. Reads the JD. It keeps a JD you already sent, if there is one. Then it sends the resume prompt to ChatGPT.
3. When ChatGPT finishes, exports the resume, but only if the reply is certainly this job's reply.
4. Runs **Auto-fill application**: uploads resume.docx (in the site's "autofill with resume" box first where it offers one), answers questions, and clicks Next page by page. It pauses for CAPTCHA, sign-in and emailed codes, then continues when you finish them.

At the first blocker it stops, opens that step in the panel, and shows the reason. The app shows the same reason as "Needs you: …". Blockers include: no site access, a missing or short JD (under 200 characters), ChatGPT not signed in or timing out, a resume reply that cannot be matched to this job, or an export failure. You can finish that step with the normal buttons, which clears the notice, or fix the problem and click Full auto again. It continues from where the job is. Auto-fill's own stops still apply: required fields it cannot fill, consent and signature controls, and the last page. Full auto never clicks Submit. **Stop full auto** cancels it.

Auto-fill (and Full auto) never changes a field that already holds an answer: one you typed or chose, or one filled on an earlier run. A site default you have not changed, such as a dropdown that opens on a real option or a preselected radio button, is not an answer, so Auto-fill still answers it. It reads the page again just before filling, so answers you type while ChatGPT is replying are kept too, and those questions are not sent to ChatGPT. A resume already attached on the page, shown in the file input or by its file name next to the field, is not uploaded again. Where a site offers a box that reads your resume and fills the application from it (Workable's "Autofill application", Workday's "Autofill with Resume", or wording such as "upload your resume to fill in the form"), the resume goes there first, whatever the site calls it, so the site fills the form from it; a plain resume field the site then leaves empty is uploaded to as well. The manual **Fill form** step still puts the answers you approved on the page.

**Which resume goes in.** The resume uploaded to a job site is always the one exported for that job, from that job's own job description. Each job keeps its own folder, its own DOCX and its own ChatGPT conversation; the extension asks the app for *this job's* DOCX by id and the app checks the file against what it wrote before handing it over. A job's description cannot change behind its resume either: once the files are exported, reading the JD again is refused, so the resume on the form always belongs to the description it was written from. To check an upload after the fact, open the job's details in the app: its history names the resume handed over ("resume.docx handed to Work Chrome for upload: Staff Engineer at Acme") and where that resume came from — a resume you reviewed and confirmed, ChatGPT's reply to this job's own resume request, or (Full auto with resume review off only) the newest reply in the job's chat that could not be matched to its request, which is recorded as needing your eye. The Resume Apply window names it as it goes in, too.

**Apply is not Submit.** A control labelled only "Apply" or "Apply now" counts as the application's final button only on a page that really holds an application (three or more questions of its own). On a posting it is the button that opens the form, so clicking it no longer reports the application as submitted — which used to move the job to Done and close its windows before the form had even opened (UKG careers pages, secure6.saashr.com).

**Getting to the form.** When a job opens on its posting rather than its form, Scan (and Auto-fill) opens the application first: Ashby's Application tab, or an Apply / Apply now button (Rippling and others). It never clicks a submit button or "Apply with LinkedIn / Indeed", and only does this before any form was read, so a confirmation page's links to other jobs are left alone. If the button opens the form in a new tab, or you clicked Apply yourself and it did, that tab becomes the job's tab beside its ChatGPT conversation. For an application link ending in `/apply`, the job description is read from the posting without it; a posting built by script (ClearCompany) is read from a background tab that closes by itself.

**When something fails.** If ChatGPT shows its own error, Full auto presses its Retry button (twice at most). If it still fails, or ChatGPT finishes without any resume JSON (for example a refusal), the job shows **Failed: reason** in the app instead of waiting. A resume exported later clears it. Marking a job ended records it as **Ended**, or as **Failed** when no resume was exported; **Mark failed** in the job's menu records it as Failed yourself.

**Company and revised resumes.** The hiring company is only ever the one ChatGPT names in the resume JSON, or the one you type: it is never read off the job site. When neither names one, Full auto carries on and the resume is exported to a free "No company - {job title}" folder rather than stopping. To give it a company, click the job's company on its card (or type it in the dialog that asks when you review the resume before exporting): what you type is what the resume and its folder use, over any company ChatGPT named. Typing it after the files are exported names later exports only; the folder already written keeps its name. After asking ChatGPT for changes to the resume, choose **Use revised resume** (the job's menu in the app, or the Resume step here): you review the new resume, and confirming replaces the exported PDF and DOCX in the same folder. Auto-fill then uploads the new resume on the form.

**Automatic mode.** A switch and a number on the app's Auto apply page, saved per profile and off by default. On, it works through To do by itself: it sends a job to Chrome, runs Full auto on it, and keeps as many applications running as the number says (1-10). When one of them finishes, fails, or comes back to you, its place is free and the next To do card is sent - **Waiting on You counts as finished**, because that job is yours from then on. To do's own order decides what goes next (site priority, or the order added).

It is hands-off by definition, so while it is on the resume is never held back for review and Submit is clicked for you: those two switches are set that way, locked, and your own saved values come back when you turn automatic mode off.

Pages are given time to load: a job whose Chrome windows are still opening is left alone, a job is only started once nothing has changed on it for a few seconds, and a Full auto that stopped because a page had not finished loading is started again (three attempts in all), since that is the one blocker that clears by itself. A job it still cannot move after that is left for you and stops holding a place, so the queue keeps going. Automatic mode runs while the Auto apply page is open in Resume Manager; closing that page or switching profile stops it sending anything new, and whatever is already running in Chrome carries on.

**A job ChatGPT will not write a resume for.** Sometimes the reply to the resume prompt is a refusal rather than a resume, because the posting demands something the profile cannot meet: a security clearance, being onsite or hybrid, relocation, work authorisation, a licence. There is nothing to apply with and nothing for you to fix, so that job is ended as **Failed** with the reason and the quote from the reply ("No resume for this job: the job requires a security clearance - ChatGPT said: ..."), and its Chrome windows close, exactly as Move to Failed does by hand. In automatic mode that frees its place at once, so the next card starts. A refusal that names no such requirement is left for you instead, since reading the reply again often works, and a resume that merely mentions a clearance or hybrid work is never mistaken for a refusal: only a reply with no resume JSON in it is ever read this way.

**Review resume in Full auto.** A switch on the app's Auto apply page, saved per profile and off by default. Off: Full auto exports the resume ChatGPT wrote as soon as it is complete and goes straight on to the application. On: it stops so you can check or edit the resume, and carries on with the application after you confirm it.

**Noticing a finished reply.** The ChatGPT tab usually sits behind the job tab, where Chrome slows its timers to as little as once a minute. The extension's background worker re-checks the reply instead, so a finished reply is read about 1.2 seconds after ChatGPT stops writing.

**Workday.** A "Select One" dropdown is a button with a hidden validation box beside it; it is read as a dropdown and its menu rows are its choices. A searchable prompt (How did you hear about us?, school) is answered as text, then searched for (type, Enter) and the matching result is picked; the choice Workday shows as a selected item counts as its value. Built from public descriptions of Workday's markup, not yet checked on a live Workday form.

**Editing the resume before export.** In the resume review (here, or **Edit JSON** in the app's Review resume) you can change any part of the JSON or paste a whole new one. What you confirm is exported; it is checked for valid resume JSON first, and **Undo my edits** goes back to what ChatGPT wrote.

A leftover draft in the ChatGPT box is cleared before a prompt is sent. A finished job's tabs are taken out of their tab group before closing, so Chrome does not keep the group in your account.

## Manual application workflow

1. After **Send to extension** in the app, the extension automatically opens the job site and ChatGPT in native split view within one Chrome window. Its controls stay in the side panel; no separate extension tab is opened. Click **Check pages / grant site access** once to grant Chrome access to a new job-site origin. Before scanning, the extension waits for both tabs to finish loading and settle. Sign into ChatGPT or finish any site verification yourself, then retry if needed.
2. Click **Detect JD**. Review and edit the hiring company, title, and complete description.
3. Click **Send reviewed JD and resume prompt to ChatGPT**. The app inserts the profile into the latest default resume prompt. The extension activates the ChatGPT tab, waits for its visible composer, verifies insertion of the full prompt, clicks Send, and checks that the request was accepted. If ChatGPT's Send button cannot be detected, it asks you to send the already-inserted prompt manually.
4. When ChatGPT finishes, click **Read resume response and export files**. If ChatGPT omitted the request reference, the extension first tries the stable message ID and exact sent prompt. If matching remains uncertain, it shows the completed resume for review; check **This is the correct resume for this job** and click **Use this response and export files**. A changed response must be read and reviewed again. Resume Manager validates the exact JSON schema and employer names, renders the selected profile template and saved styles, and writes `resume.pdf`, `resume.docx`, and `JD.txt` under the profile's export folder and company directory. Existing company folders are not overwritten; choose another output folder or resolve the duplicate in the app before retrying. Scan the application and click **Upload resume.docx** on its resume field. The extension retrieves only the generated DOCX for the assigned job. After the site processes it, scan again to avoid filling stale fields or having resume parsing overwrite your answers. Other attachments stay manual.
5. Open the application form yourself. If it opens in another tab or on another origin, click the extension icon from that application tab, refresh the extension panel, and click **Use application tab**. Grant that site's access. The application tab replaces the job site beside ChatGPT in split view.
   **Fastest path:** click **Auto-fill application** in the Application questions step. It scans the form, uploads the generated resume.docx, asks ChatGPT, fills every answer, repeats if new questions appear, and clicks Next when every required field on the page is done. It has no approval step before filling, so check the form afterwards. It pauses for CAPTCHA, sign-in and emailed-code screens and continues when you finish them. It never clicks Submit and leaves consent and signature fields to you. The steps below do the same thing one at a time.
6. Click **Scan current application page**. Saved profile values are only reference material for ChatGPT, which generates every answer in the form each question needs. The preview starts blank for a new job; later scans of the same job reuse the answers already generated, and **Ask ChatGPT** only asks about new questions. Expand **Saved application facts** to consult the values you entered in the app.
7. Click **Ask ChatGPT** to send every answerable scanned question, including names, addresses, work eligibility, sponsorship, and voluntary disclosures. Before sending, the extension opens selection menus to read their options, including scrolling menus, without choosing answers. Each question gets a short id (`q1`), and each selection option gets an id (`o1`) alongside its exact label, with whether one or multiple choices are allowed. GPT returns the option id, which the extension maps directly to that option; an id that isn't in the list leaves the answer blank for review. Unreadable or incomplete lists are marked explicitly; GPT must use null rather than invent an unavailable choice. The prompt also contains saved personal information and answer-style instructions. GPT must return one entry per question and use null for unknown facts instead of guessing preferences or salary. Answers populate the preview automatically. File uploads, passwords, signatures, and consent controls stay outside the prompt. Professional history is reused from the same conversation rather than repeated. Use **Read answers manually** under Response recovery if automatic collection fails.
8. Review/edit answers in the side-panel preview. Clear any answer you want to skip, then click **Fill form**. The extension fills only answered, supported controls. It never clicks Next or Submit. Each field is filled on its own, checked afterwards, and retried once if it failed or the site cleared it. The form is then rescanned, the preview marks what was filled, and any failures or new questions are named. Click Next yourself, then scan the next page.
9. Submit or end the application yourself. With **Auto-click Submit** turned on (Resume Manager, Auto apply page), Auto-fill clicks the final Submit itself once every page is filled and nothing is left for you, then watches for the site's confirmation and moves the job to Done. The job moves to Done only once the submission is confirmed: the site shows a confirmation message it was not showing before the click, or the form goes away and the page it was on is left behind, checked several times over so a step that was still loading is not mistaken for a finished application. Where neither happens within half a minute, the job is left open, its windows stay up, and the app says what to check. Click **Confirm application ended** to record completion in the app. This records your confirmation; it does not infer submission success from the website.

If response detection fails, use the response-paste fallback. Reloading the extension or restarting Chrome clears in-progress tab/scan state; refresh assigned jobs and reopen/rescan. Pairing credentials, minimal tab/request references, and app-side job history persist across restarts. Completed responses can be recovered from the existing job/ChatGPT tab group after an extension reload.

## Site support and limits

Browser-native detection uses selector hints from the existing adapters for Greenhouse, Ashby, Lever, Workday, Workable, BambooHR, Rippling, Recruiterflow, Dover, Gem, Comeet, and Deel, plus schema.org JobPosting and generic DOM fallbacks. These are starting selectors, not a claim of live certification for every site's current form.

Text fields, textareas, native selects, native radio/checkbox groups, and some explicit button-based choices are supported. Custom ARIA comboboxes can be opened and filled by clicking a matching option; multiple-choice dropdowns expose their selected state so existing choices can be replaced. Address autocomplete waits for a unique matching suggestion, or keeps approved free text when the address control accepts it without suggestions. Selection is verified before reporting success. Missing, ambiguous, or unconfirmed options report a field error for manual review. Inaccessible frames, other file uploads, login fields, signatures, consent/attestations, CAPTCHAs, and widgets without readable options still require manual interaction. Resume/CV file inputs can receive the generated resume.docx using their explicit upload button. No CAPTCHA or sign-in bypass is attempted. A changed or replaced field requires a fresh scan and review.

ChatGPT's web interface can change. The extension recognizes the composer, Send control, assistant messages, and generation controls; request references, message IDs, and exact-prompt matching identify the correct exchange; an uncertain match requires your explicit confirmation before resume export. A stable completed response is still validated before use. No OpenAI API calls are made.

Grid-backed dropdown inputs, including Oracle Candidate Experience controls, are treated as text fields. The extension does not open, enumerate, or scroll their menus when preparing questions for GPT. Their questions request a single text answer and include input placeholders, length limits, and patterns. Filling types that text directly and may commit a unique matching suggestion that appears after typing. The site must retain the entered value before filling is reported as successful. Standard listbox controls, native selects, radio groups, and checkbox groups continue to include their choices. Closing skips Escape when a popup is already closed, because Oracle uses that key to clear a closed selection. `scripts/verify-oracle-controls.cjs` checks this behavior without a signed-in account.

## Local connection and data

The desktop bridge listens only at `127.0.0.1:17373`. Pairing requires the code shown by the app. Connections use individual bearer credentials bound to the extension origin, stored as hashes in the app. The app dashboard can unlink a connection, revoking it and freeing its slot. Keep the pairing code private. Changing the code blocks new pairing with an old code and does not revoke existing connections.

The extension has default access to ChatGPT and the local app. Job-site access is requested per origin from a button click. The resume-generation step sends its existing profile prompt and JD. The question-generation step sends the personal information entered in the profile, the answer-style prompt, and the questions only when you click its button; professional history is reused from the same chat instead of being sent again. Generated DOCX bytes are delivered over the authenticated local bridge and uploaded only when you click Upload resume.docx on the corresponding resume field, or when Auto-fill reaches that field. The bridge serves a job's DOCX by that job's id, only to the browser the job was sent to, only from the folder that job exported, and only when the file still matches the one it wrote (length and SHA-256): a file replaced or edited on disk since the export is refused rather than uploaded. Pairing credentials are in Chrome local extension storage; in-progress scans and answers use Chrome session storage. App-side connection/job history is stored in `extension-bridge.json` in Electron's user-data directory, separately from the app's existing backups.

See Chrome's official documentation for [cross-origin extension requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [optional permission requests](https://developer.chrome.com/docs/extensions/reference/api/permissions), and [tab groups](https://developer.chrome.com/docs/extensions/reference/api/tabGroups).

## Verification

From the desktop project root:

- `npm test`: bridge authentication, eight-slot cap, job isolation, JSON validation, professional-context filtering, and existing app checks.
- `node scripts/verify-extension-ui.cjs`: invisible Electron windows with local fixtures, exercising DOM extraction/scanning/filling, ChatGPT prompt/response detection, the preview approval gate, app routing, and native PDF/DOCX generation. This does not contact live job sites or ChatGPT.

- `node scripts/verify-chrome-extension.cjs`: loads this unpacked extension in a separate headless Chrome profile and tests real service-worker pairing, job delivery, tab grouping, JD and ChatGPT steps, scanning, approved filling, and completion. Job/ChatGPT pages are intercepted fixtures; external DNS is blocked. The test uses a random local port and a temporary extension copy, so it can run while Resume Manager is open. Set `RESUME_TEST_CHROME` if Chrome is installed elsewhere.

- `node scripts/verify-question-scan.cjs`: runs the question scanner against common form layouts in an invisible Electron window. Layouts marked `PENDING` are known gaps that do not fail the run.

Load the unpacked extension and run an application manually to verify behavior against the actual sites and signed-in ChatGPT interface you use.

## Side-panel placement and automatic opening

Click the extension icon once to open its side panel. Chrome requires a browser user gesture for opening a panel, so an assignment sent from the desktop app cannot force a closed panel open. An already-open global panel stays beside the job site and ChatGPT. Chrome controls whether panels appear on the left or right; if yours is on the left, move it with Chrome's side-panel controls. The extension does not change your global browser settings.

Assignments arrive through authenticated local long polling, with an alarm-based reconnect fallback. They open automatically even if a site's optional permissions have not yet been granted. Reading the JD or scanning/filling the application still waits for your per-site permission grant. Automatic opening does not send prompts to ChatGPT, fill answers, or submit an application. Failed opening attempts remain visible in the job summary and can be retried with Check pages.

After updating from 0.1.x, reload the extension at `chrome://extensions` and restart Resume Manager to enable the new assignment-notification endpoint. You can close the old extension tab; the toolbar now opens the side panel.

Native layout uses Chrome's [Tabs Split View API](https://developer.chrome.com/blog/split-view-api-extensions); panel opening follows the [Side Panel API user-gesture rules](https://developer.chrome.com/docs/extensions/reference/api/sidePanel).


### JSON-only response capture

Button 4 reads only the resume JSON, excluding iteration scores and code-block toolbar labels. It supports native code blocks and JSON/CodeMirror editors even when the response has no assistant-role wrapper. For virtualized editors that expose only visible lines, it invokes the newest JSON block's Copy control and captures that control's outgoing text inside the assigned ChatGPT tab. It never reads or replaces the existing OS clipboard and restores the page's copy function immediately afterward. It does not silently use an older JSON draft when the newest block cannot be read. Uncertain request matches still require review before export.


After updating to 0.3.0, restart Resume Manager for the generated-DOCX endpoint and reload the extension. The resume upload control becomes available after the DOCX has been exported for that assigned job.


## Automatic response monitoring (0.4.0)

After you click Send for a resume or application questions, the extension watches the assigned ChatGPT tab for generation to finish and the response to stabilize. It collects the completed JSON automatically, including scrollable code blocks. Resume JSON appears in the review section; confirm and export files yourself. Application question prompts require one fenced JSON code block and an entry for every question. Saved profile values are evidence for matching the form's option wording, not text to copy into every control. Text fields receive one string, single-choice fields one option id, and checkbox groups and multiple selects an array of option ids.

The side panel displays monitoring status and also checks for completed answers every three seconds while it is open, so a missed page notification does not block collection. The complete response replaces all preview answers, including edits made while GPT was responding. Null answers clear previous values, and approval resets. Filling the application still requires your review and approval. The manual Read buttons and paste fallback remain available. Monitoring stops after 20 minutes if no usable response is collected. After an extension reload, monitoring of a resume can resume from saved request metadata; a cleared question scan must be scanned again.

Reload the extension after updating to 0.4.0. The desktop app does not need changes for response monitoring.


## Compact side-panel steps (0.4.1)

The side panel shows one section at a time: Connect, Job, Resume, Questions, or Finish. Use Back/Next or the section selector to move between them without clearing drafts. Successful actions and collected responses open the relevant section; answer edits remain protected. The JD folds away after sending or when the resume is collected, and response-recovery tools stay collapsed until needed. Connection settings remain accessible from the compact connection button at the top.

## Working behind other windows (0.5.0)

Job windows no longer need to be in front. The extension attaches Chrome's debugger to each job's tabs and turns on focus emulation, so dropdowns, autocomplete fields and ChatGPT's editor behave as if the page were focused while it stays behind your other windows. Closing a job's tabs detaches it. Chrome shows a "started debugging this browser" bar while it is attached; clicking Cancel there turns focus emulation off until Chrome restarts, and windows are then brought to the front as before.

Chrome still slows pages in covered or minimized windows, which delays collecting ChatGPT replies. Start Chrome with these flags (all Chrome windows must be closed first, or they are ignored):

```
chrome.exe --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --silent-debugger-extension-api
```

The last flag also hides the debugging bar. Reload the extension after updating to 0.5.0 and approve the new debugger permission.
