# Book & Chai mail helper

Members' browsers can no longer read other members' email addresses, so they
can't send these emails themselves:

- the owner's alert when someone requests their book or joins its waitlist
- "available again" emails to everyone on a book's waitlist

This small Google Apps Script sends them instead, from the circle Gmail. It is
free (Gmail allows about 100 of these emails a day). It checks the member's
login and the database before sending, so it can only send these two emails,
only once, and only right after the request or return really happened.

Its emails use the same design as the site's EmailJS emails (logo, heading, saffron
details box): `emailHtml()` in `Code.js`. The logo is the site's `email-logo.png`.

## One-time setup (about 10 minutes)

Do all of this signed in as the **circle Gmail** (the account that owns the
Firebase project and logs in to the admin page).

1. Go to <https://script.google.com> and click **New project**. Name it
   "Book & Chai mail helper".
2. Click the gear icon (**Project Settings**) and tick
   **Show "appsscript.json" manifest file in editor**.
3. Back in the editor (**< >** icon):
   - Open `appsscript.json`, delete everything in it, and paste the contents of
     `mail-helper/appsscript.json` from this repository.
   - Open `Code.gs`, delete everything in it, and paste the contents of
     `mail-helper/Code.js`.
   - Click **Save** (the disk icon).
4. Check the settings at the top of `Code.gs`: `CONFIG.PROJECTS` lists the two
   Firebase projects with their site addresses.
5. Click **Deploy > New deployment**. Click the gear next to "Select type" and
   choose **Web app**. Set **Execute as: Me** and **Who has access: Anyone**.
   Click **Deploy**.
6. Google asks you to authorize. Click **Authorize access**, pick the circle
   Gmail, then **Advanced > Go to Book & Chai mail helper (unsafe)** (it says
   "unsafe" only because you wrote the script yourself) and **Allow**. It asks
   to send email as you, connect to external services, and view and manage
   your Firestore data.
7. Copy the **Web app URL** (it ends in `/exec`). Open it in a browser tab: it
   should say "Book & Chai mail helper is running."
8. In GitHub, go to the repository's **Settings > Secrets and variables >
   Actions > Variables** and add a variable named `VITE_MAIL_HELPER_URL` with
   that URL. The next deploy of the site uses it.

## Production and test site

One deployment serves both sites. Each call's Firebase sign-in says which
project it comes from (`CONFIG.PROJECTS` in `Code.js`): `book-and-chai`
(https://book-and-chai.web.app) or `book-and-chai-test`
(https://book-and-chai-test.web.app). The helper then reads and writes only that
project's database, links to that site, and starts test emails' subjects with
**[TEST]**. Any other project is refused. Both sites use the same web app URL
(`VITE_MAIL_HELPER_URL`), and the admin page's **Email switches** turn each kind
of helper email on or off per site (test: off until you turn it on).

The circle Gmail must be an Owner of both Firebase projects.

## Changing the script later

Edit `Code.gs`, save, then **Deploy > Manage deployments**, click the pencil
on the existing deployment, choose **Version: New version**, and **Deploy**.
The URL stays the same.

## If emails don't arrive

- In the Apps Script editor, open **Executions** (the list icon) to see each
  call and any error.
- An error mentioning **"Cloud Firestore API has not been used"** or
  **PERMISSION_DENIED** means the Google account running the script isn't an
  Owner of the Firebase project. In the Firebase console, open **Project
  settings > Users and permissions** and check that the circle Gmail is listed
  as Owner (or redeploy the script from the account that is).
- Gmail's daily limit for scripts is about 100 recipients. Past that, emails
  stop until the next day; members still see everything on My page.

## Daily jobs (unread-message email and backup)

`Code.js` also has two daily jobs that run on their own:

- `dailyChatDigest` (19:00 Japan time): one email per member with unread
  Conversations messages from the last day. Email switch `helper_chat_digest`.
- `dailyBackup` (03:00): the production database as a JSON file in the circle
  Drive folder "Book & Chai — Database backups"; the last 14 days are kept.

Setup, once:

1. In the editor, **Services +** → **Drive API** (identifier `Drive`, v3) →
   **Add**. This switches the Drive API on for the script's hidden Cloud
   project; the script still only touches files it created (`drive.file`).
2. Paste `Code.js` and `appsscript.json` (gear → "Show appsscript.json"), save.
3. Run `setupDailyJobs` once and approve the permissions. Triggers (⏰) then
   lists `dailyChatDigest` and `dailyBackup`.
4. Optional check: run `dailyBackup`; the log names the file it wrote.

The backup folder and file IDs are kept in Script Properties
(`BACKUP_FOLDER_ID`, `BACKUP_FILES`); the script never searches Drive.
