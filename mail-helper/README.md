# Book & Chai mail helper

Members' browsers can no longer read other members' email addresses, so they
can't send these emails themselves:

- the owner's alert when someone requests their book or joins its waitlist
- "available again" emails to everyone on a book's waitlist

This small Google Apps Script sends them instead, from the circle Gmail. It is
free (Gmail allows about 100 of these emails a day). It checks the member's
login and the database before sending, so it can only send these two emails,
only once, and only right after the request or return really happened.

The requester's own copy of their request still goes through EmailJS, as before.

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
4. Check the settings at the top of `Code.gs`: `PROJECT_ID` is the Firebase
   project ID (`book-and-chai`) and `SITE_URL` is the site's address.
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
