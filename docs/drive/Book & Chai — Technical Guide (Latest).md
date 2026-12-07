# Book & Chai — Technical Guide (Latest)

> **Last synced with main:** `fc4ff1d` (2026-12-07, after PRs #62–#69: deploy skill, faster forms, one waitlist entry per round, Formspree removed, honest Request / Join boxes, status message conversations, and the wider My page)
> This guide is kept up to date from the code on `main`. It replaces the older
> *Project Documentation & Architecture Guide* and the tech tab of the *Home Wiki*,
> which describe the earlier single-file site and are kept only for history.

| | |
|---|---|
| **Live site (production)** | https://book-and-chai.web.app (real members only) |
| **Admin page (production)** | https://book-and-chai.web.app/admin.html |
| **Test site** | https://book-and-chai-test.web.app and `/admin.html` (test members and books; TEST SITE bar; emails off unless switched on, and marked `[TEST]` when the mail helper sends them) |
| **Old address** | https://mpriya-sathyanarayanan.github.io/book-and-chai-web/ now only redirects to the same page on book-and-chai.web.app (PR #60) |
| **Repository** | `mpriya-sathyanarayanan/book-and-chai-web` (GitHub) |
| **Firebase projects** | `book-and-chai` (production) and `book-and-chai-test` (test). Both use the Firestore data root `artifacts/book-and-chai-japan/public/data/` |
| **Circle email / admin account** | bookandchai.circle@gmail.com |
| **Figma design file** | https://www.figma.com/design/U8sVRtTpHokmJyVoVToyRc (see section 8) |

---

## 1. What the site does

A small, vouched, closed-circle English book-sharing library across Japan, in
English and 日本語.

- **Look (since PR #19, "Midnight & Saffron").** White pages with indigo `#1E2A4A` as the main colour, saffron gold `#E0A526` for accents and terracotta `#B4532F` for Lend and errors. Text is Inter / Noto Sans JP; Newsreader is only used for the "Book & Chai" wordmark. The page runs: header (logo, then Log in or My page, Log out for members, Contact us, and the EN/日本語 switch in the right-hand corner; there is no Menu since PR #46) → hero with the video → How it works → Two-Tier Shelf → Community Bookshelf → Book Lovers' Pledge → Mail & Handoff → FAQ → footer. The earlier green-and-cream design is saved as the git tag and GitHub release `ui-v1-classic`; the redesign is tagged `ui-v2-midnight-saffron`.
- **Hero video.** The English page plays the 29-second animated intro hosted with the site (`public/video/book-and-chai-intro-en.mp4`, narrated, with a poster frame and English captions). The Japanese page plays the Japanese version (`public/video/book-and-chai-intro-ja.mp4`, Japanese narration and captions). A YouTube ID set in `VIDEO_IDS` (in `src/video.ts`) takes priority over the hosted video; `YOUTUBE_CHANNEL_URL` adds a YouTube link to the footer. Both are empty today.
- **Hero buttons.** Join the Circle (visitors only), Browse the Shelf and **+ Add a book**. Under them, visitors see "Already a member? Log in". Members see nothing extra there, since My page is in the header (PR #54).

- **Two-tier shelf.** Owners list a book as **Pass Along** (a permanent handoff with no return date) or **Lend · 30 Days** (a loan, bookmarks-only care, renewable if nobody is waiting).
- **Join the circle.** Members get an ID like `BC-PRIY-001` by email. The success screen has a **Log in with this ID →** button that opens the login screen with the new ID and email filled in. If no welcome email went out (switched off or failed), it says "Copy your Member ID now and keep it safe: you'll need it with your email to log in." instead of "check your inbox" (PR #67).
- **Member login (since PR #28).** Members **Log in** with their Member ID and the email they joined with. There is no password: the site checks the email against the ID, then records a session for this browser that lasts **30 days** (or until **Log out**). Any form that checks an ID and email also logs the member in. The login screen reminds people to Log out on a shared computer.
- **Logged in vs logged out (PRs #29–#31, #33–#35, #46).**
  - The `body.is-member` class hides everything marked `guest-only` (Join the Circle, Log in) and shows everything marked `member-only` (My page, Log out).
  - **Header buttons (PR #46, which removed the Menu):** visitors see **Log in**, **Contact us** and **EN / 日本語**; members see **My page** (with a count of new notifications), **Log out**, **Contact us** and **EN / 日本語**. On phones (under 640 px) the buttons are round icons with translated `aria-label`s and the language switch shows only the other language, so a member's four controls fit beside the logo. The two new buttons are wired by a click listener on `data-nav` (`contact`, `logout`).
  - **Adding a book, requesting, joining a waitlist, reporting a status and starring a book need a login.** While logged out these buttons look locked (lock icon, "Log in to use this" / "Log in to add a book" tip). Tapping one opens a small popup with a **Log in** button; after logging in, the action carries on, with the member's ID, email and name already filled in.
  - **Login bar:** visitors who aren't logged in see a fixed bar at the bottom with a lock icon, "Already a member? Log in to add, request and waitlist books, and track them on My page." and a **Log in** button. On phones the text scrolls in a loop; on wider screens (and with reduced motion) it stays still and centred. It has no close button, never shows for a logged-in member, and the footer gets extra space so the bar doesn't cover it.
  - **Join pop-up (PR #44, replaces the old closing banner):** once a visitor who isn't logged in scrolls past the first screen, a dark card pops up at the lower right, above the login bar: "Your next English book is closer than you think." with **Join the Circle** and **Browse the Shelf** (English or Japanese). Its × closes it for the rest of the visit (`sessionStorage` key `bc_join_popup_closed`); members never see it. Logic: `renderJoinPopup` in `src/join.ts`.
- **My page (four tabs on one row: Notifications, My books, Requests, Favourites).** My books, Requests and Favourites show a small grey count of their books (PR #51), next to the red count of new notifications. On narrow screens Favourites shows just its ★ and count. My books, Requests and Favourites show **6 books a page with page numbers** (PR #53; numbers appear only above 6 books). On computers (900 px and wider) My page is a large window, **1200 × 700** (at most 96% of the screen width and 92% of its height), with the tabs fixed at the top, the panel scrolling under them and **two cards per row** (PRs #68, #69). Phones are unchanged.
  - **Notifications:** every notification, newest first, with "({n} in all, newest first)" and its own scroll area (PR #68): requests and waitlist joins for your books, status messages about your books, and updates on books you asked for. New items get a "New" label and a count on the header button; what counts as seen is kept in the browser (`localStorage` key `bc_notif_seen_v1`).
    - A request for your book has an **Email {name}** button while it's the book's live request (only then can the owner read the requester's email, from `request_contacts`): a `mailto:` link with a ready-written email. The site then asks "Did you send the email to {name}?"; **Yes, I sent it** records a *contacted* step ("✉ Emailed" in the progress), and a follow-up "Did you hand over … ?" appears with **Mark as handed over** and **Request fell through**. Waitlist entries show the member's name and handoff choice, never an email.
    - A status message about your book shows "It shows as … now. Is that right?" with buttons that fit the status: handed over / fell through (Requested), returned / still borrowed (Lend, Borrowed), still with the reader (Pass Along, Borrowed) or still available. Under it is the **conversation** (PR #68): the sender appears only as "Member", opening it moves it to *In progress*, and you can **reply** or **mark it fixed**. A new message from the member brings it back up as new.
    - Books you asked for: your request, then "handed over" or "available again". If you were only on the **waitlist**, you see "available again" with a **Request now** button (first come, first served), or "another member requested it first"; you don't see a handover to someone else. **Progress →** opens the Requests tab at that book, highlighted.
    - A Pass Along book you received gets a button to pass it on (mark it Available, and you become its holder).
  - **My books:** each of your books (or Pass Along books you hold), books that need you first (asked for, then lent out, then Available, newest first in each group), with its progress timeline, "Waitlist: N", who requested it, and **Mark as handed over**, **Request fell through** or **Mark as returned**. A returned or passed-on book shows as listed again ("Returned 3 minutes ago and listed again for the next reader."). While a book is **Available** it can be **deleted**, after a second "Yes, delete" tap. **Manage in My page** on a shelf card opens the page holding that book and scrolls to it.
  - **Requests (PR #52):** every book you requested or are waiting for, with its timeline and what's happening now ("Waiting for {owner} to arrange the handoff", "Handed over to you", "You're on the waitlist", "This request has ended"). A status message you sent about the book shows under it as a conversation (Reported → In progress → Fixed), where you can reply or mark it fixed (PR #68). **Cancel request** (second tap to confirm) until the book is handed over: the book goes back to Available with a *cancelled* step, the owner gets an email and a notification, and the waitlist sees "available again". **Leave waitlist** takes you off a waitlist; an ended request can be removed from the list.
  - **Favourites (PR #48):** books you starred with the ☆ on a shelf card (not on your own books), stored per member in `favorites` so they follow you to any device. Each card has only **Remove from favourites** (PR #54); you request from the shelf card. A book that leaves the shelf drops off the list.
- **Book progress.** Every book has a timeline: **Listed → Requested → Handed over → Returned** (Lend) or **Passed along** (Pass Along); after the last step the next request starts a new round, and a cancelled request takes the book back to Listed. It is shown only on My page (and in its Progress window), not on the public cards. Logic: `src/progress.ts`.
- **Shelf.** It updates live and can be filtered by tier (All / Pass Along / Lend), status (Available / Requested / Borrowed) and a keyword (title, author, owner or city). Logged-in members also get a fourth filter, **My books** (PR #56), showing only the books they listed; it works with search and status, visitors never see it, and after Log out the shelf goes back to All. With no books of your own it says "You haven't listed any books yet." On phones (520 px and under) the four filter pills stay on one row: they are smaller and "Lend · 30d" shows as "Lend". It shows **6 books a page with page numbers** (‹ 1 2 3 … 17 ›, PR #53) and "Books 7–12 of 100" under them; changing a filter goes back to page 1, and a shared link opens the page holding that book. A logged-in member's own books show a gold **My book** badge and a **Manage in My page** button instead of Request / Waitlist; other books show a ☆ to add them to Favourites. The organizer's test books are saved as "[TEST] Title" but the site hides that prefix everywhere (PR #53), so covers are found by the real title.
- **Book covers.** Each card looks up a cover on **Open Library** by main title and cleaned first author, and only uses a result whose title and author match. Covers are remembered in the visitor's browser (`localStorage` key `bc_covers_v2`); books without a cover are retried every 3 days, and an unreachable Open Library is retried after an hour. Without a cover, the card shows a block in the tier colour (indigo for Pass Along, terracotta for Lend). The footer credits Open Library.
- **Request / Waitlist.** A logged-in member requests an Available book or joins the waitlist for one that's taken. The form shows "Request submitted" as soon as the request is saved; the emails go out in the background (PR #63). The owner gets an alert email from the **mail helper** (circle Gmail; Reply-To is the requester), the requester gets their own copy through EmailJS, and the owner also sees it on My page. The success box only says what really happened (PR #67): with the copy sent, "Request Logged · Check Your Inbox"; with the copy switched off, "Request Logged" and "You can follow it on My page", with no mention of an email. The requester never learns the owner's email unless the owner replies. If another member requested the same book a moment earlier, the site says so and the member can join the waitlist instead.
- **One request or waitlist entry at a time (PRs #65, #68).** After asking, the member's own card shows a disabled **✓ Requested** (their live request), **✓ With you** (handed over to them) or **✓ On waitlist**, and the form refuses a second request or waitlist entry for the same book. Everyone else still sees **Waitlist →**. A waitlist "round" ends once the book has been Available again (returned, passed along, fell through or cancelled); if it's then taken again, **Waitlist →** comes back. While the book is only handed over, the member stays on the waitlist. Logic: `myRequestOn` and `onWaitlistFor` in `src/myrequests.ts`. This is checked in the browser only; the rules don't enforce it. They arrange the handoff themselves: a station meetup, or Japan Post paid by the receiver. Prices (Click Post ¥185, Smart Letter ¥210, Letter Pack Light ¥430) appear only in the **Mail & Handoff guide** window, not on the page itself.
- **Available again.** When a book goes back to Available (returned, passed along, a request fell through or was cancelled), everyone on its waitlist gets an email from the mail helper and a **Request now** button on My page.
- **Report status → a conversation (PRs #50, #68, #69).** The **Report status** link shows only on a book the member requested or is waiting for (never on their own books). The member writes a **required message** (up to 500 characters) and sends it. That starts a small conversation between the member, the book's owner and the organizer, with a progress bar: **Reported → In progress** (the owner or organizer opened it, or anyone replied) **→ Fixed** (marked fixed by any of them, or the organizer's **Fix status & close**). The owner sees it in Notifications with the sender shown only as "Member"; the organizer sees it on the admin page with the sender's ID. Replies show on My page only (no email yet). While the member's message about a book is open, its card shows a disabled **✓ Report sent** and the form refuses a second one (PR #69). Moving a book along (handed over, returned, passed along) still happens only on My page. Code: `src/reportThread.ts` (shared logic), `src/reports.ts` (member site), the admin page in `src/admin.ts`.
- **Share a book.** Every book card has a share icon that **copies the book's link** (`https://book-and-chai.web.app/?book=<id>`) and shows "Link copied". After adding a book, the member also gets a share panel with **Copy link** and, where the browser supports it (most phones, Safari), a **Share…** button for the device's share sheet. The link opens the shelf at the page holding that book, scrolls to it, highlights it in gold and shows a "Join the Circle" note.
- **Activity times on each card.** For example, "Added 3 days ago · Requested 2 hours ago". Times use the server's clock and refresh every minute.
- **Contact.** The header's **Contact us** button, the FAQ's "Still have a question?" box and the footer open the contact form (sent through **EmailJS** to the circle inbox with Reply-To set to the visitor, PR #66; if it can't be sent or the **Contact form** email switch is off, the visitor is told and asked to email the circle instead of seeing "Message Sent"). Error messages include a "Contact us →" link that opens it already filled in. The footer also shows the circle email and Instagram.
- **FAQ.** Six questions (cost, who can join, borrowing, Pass Along vs Lend, extending a loan, mailing), in English and Japanese.
- **Wording.** Log in, Log out, My page and Join the Circle are spelled the same everywhere (PR #33).

## 2. Tech stack

| Layer | What | Where in the code |
|---|---|---|
| Build | Vite 5 + TypeScript 5 + Tailwind 3 (PostCSS) | `package.json`, `vite.config.ts` (`base: /`, two pages: `index.html`, `admin.html`; `--mode staging` builds the test site and adds its markers) |
| Member site | Plain TypeScript, no framework | `index.html`; `src/main.ts` is only the entry point (wires the handlers `index.html` calls by name and starts the page). Since PR #59 each feature has its own module in `src/` (forms: `join.ts`, `addbook.ts`, `requests.ts`, `status.ts`, `contact.ts`; My page: `mypage.ts`, `myrequests.ts`, `notifications.ts`, `history.ts`; shelf: `shelf.ts`, `covers.ts`, `favorites.ts`, `share.ts`, `video.ts`; plus `config.ts`, `state.ts`, `firebase.ts`, `i18n.ts`, `member.ts`, `login.ts`, `mail.ts`, `progress.ts`, `util.ts`, `ui.ts`; the README has the full table). `src/style.css` holds the colour tokens in `:root` |
| Static files | Favicon and the hosted videos | `public/favicon.svg`, `public/video/` |
| Book covers | Open Library search and covers APIs (no key) | `findCoverId`, `loadCovers` in `src/covers.ts` |
| Video | Hosted MP4 with `<video>`, or YouTube (privacy-enhanced `youtube-nocookie.com`) once an ID is set | `renderVideo`, `LOCAL_VIDEOS`, `VIDEO_IDS` in `src/video.ts` |
| Admin page | Plain TypeScript | `admin.html`, `src/admin.ts`, `src/adminEmailSwitches.ts`, `src/admin.css` |
| Database & sign-in | Firebase 11: Firestore + Auth | Member site signs visitors in **anonymously**; a member **login** is a `member_sessions/{uid}` record on top of that (no Firebase password accounts). Admin page uses **Google sign-in** in a separate Firebase app (`"admin-production"` or `"admin-test"`), so the two pages never sign each other out; the Email switches panel opens a third one (`"admin-switches-<other site>"`) for the other project's column |
| Two sites (PR #60) | Production and test are separate Firebase projects with their own databases, built from the same code | `src/environments.ts` (both projects' public web settings, `SITE_ENV`, `SITE_URLS`), `.env.staging` (test build), `.firebaserc` aliases `prod` / `test` |
| Emails | EmailJS (`@emailjs/browser`) and the **mail helper** | EmailJS sends what goes to the member themselves (the **welcome** email on join and the requester's **copy** of their request) and, since PR #66, what goes to the circle inbox (`sendCircleEmail` in `src/mail.ts`): the **Contact form** (Reply-To the visitor), an **Add Book note** and a **Status note**. All but the welcome email use the generic template, filled with `subject`, `email_intro`, `details_html` (an escaped details box) and `footer_note` by `mailExtras`; the welcome and generic templates BCC the circle. Emails to *other* members (the owner's request/waitlist alert, "available again" to a waitlist, the owner's and waitlist's notice when a request is cancelled) go through the mail helper, because browsers can no longer read other members' addresses. No email except the welcome email contains a Member ID. Every send is checked against its **email switch** first (PR #61, see section 5) |
| Mail helper (PR #49) | A Google Apps Script web app run as the circle Gmail (free, about 100 emails a day) | `mail-helper/Code.js`, `mail-helper/README.md` (setup), called by `callMailHelper` in `src/mail.ts` with the member's Firebase ID token (with `keepalive`, so it finishes even if the tab closes, PR #63). It serves **both** sites (PR #66): `CONFIG.PROJECTS` lists `book-and-chai` and `book-and-chai-test`, each call uses the project in the caller's sign-in (that database, that site's links) and test emails' subjects start with `[TEST] `; any other project is refused. It checks the caller's `member_sessions`, reads Firestore as the project owner, and only sends: the owner alert for the caller's own request from the last 15 minutes (`request`), "available again" for a book the caller owns that just became Available (`available`), and the cancel notice (`cancelled`, checked against `request_cancels`). Each email is sent once (`mail_log`), at most one waitlist alert per member, book and day |
| Hosting | **Firebase Hosting** (PR #60): `book-and-chai.web.app` (production, deployed by GitHub Actions on every merge to `main`) and `book-and-chai-test.web.app` (test, `npm run deploy:test`). GitHub Pages only serves `redirect/`, which sends the old address to production | `firebase.json` (`hosting`: `dist`, no-cache HTML, long-cached `assets/`), `.github/workflows/deploy.yml`, `redirect/` |
| Tests | Vitest + jsdom for the member site (and the mail helper against fake Apps Script and Firestore); `@firebase/rules-unit-testing` with the Firestore emulator for the rules | `tests/`, `rules-tests/`, `vitest.config.ts`, `.github/workflows/test.yml` |
| Database rules | `firestore.rules`, the same file for both projects, published with the Firebase CLI (`npm run deploy:rules`) | `firebase.json`, `.firebaserc` |
| Email hashing | SHA-256 of the lowercased, trimmed email | `src/emailKey.ts`, mirrored in the rules with `hashing.sha256` |

## 3. Configuration

All settings are `VITE_*` build variables. Locally they live in `.env` (copy from
`.env.example`). For the production deploy they are GitHub **Actions variables** (Settings → Secrets
and variables → Actions → Variables) that the deploy workflow passes to the build.

The **test site** is built with `--mode staging`, which loads `.env.staging` on top of `.env`
(committed; nothing secret in it): `VITE_SITE_ENV=test` switches the site to the test project
(its web settings are in `src/environments.ts`). EmailJS and the mail helper URL come from `.env`, the
same as production (the helper reads the test database for test-site calls, PR #66), but every
email starts **off** on the test site (Email switches).

The deploy workflow also needs the Actions **secret** `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI`
(made by `firebase init hosting:github`: a service account of `book-and-chai` that can only manage
Hosting). Without it the production deploy step is skipped.

| Variable | Used for |
|---|---|
| `VITE_APP_ID` | Firestore data root (`book-and-chai-japan`) |
| `VITE_FIREBASE_*` (API key, auth domain, project ID, storage bucket, sender ID, app ID, measurement ID) | Firebase connection |
| `VITE_EMAILJS_PUBLIC_KEY`, `VITE_EMAILJS_SERVICE_ID` | EmailJS account |
| `VITE_EMAILJS_TEMPLATE_ID` | Welcome email template |
| `VITE_EMAILJS_REQUEST_TEMPLATE_ID` | The generic template for all other emails. Its Subject should be `{{subject}}` (falls back to the welcome template if empty) |
| `VITE_SITE_ENV` | `test` in `.env.staging` only: use the test project. Unset = production |
| `VITE_CIRCLE_EMAIL` | Fallback contact address |
| `VITE_ADMIN_EMAIL` | Organizer address shown on the admin page |
| `VITE_MAIL_HELPER_URL` | The mail helper's web-app URL (set as a GitHub Actions variable). Without it, owner alerts and "available again" emails don't go out; everything still shows on My page |

Formspree was removed in PR #66, with its two variables (`VITE_FORMSPREE_ENDPOINT`,
`VITE_ENABLE_FORMSPREE_OTHER_FORMS`); the matching GitHub Actions variables can be deleted.

`VITE_*` values are bundled into the public site. `.env` separates environments; it
does **not** keep anything secret. Real protection comes from the Firestore rules.

## 4. Data model (Firestore)

Everything is under `artifacts/book-and-chai-japan/public/data/`, in each project's own
database: production (`book-and-chai`) and test (`book-and-chai-test`), both in Tokyo
(the test database was moved from the US `nam5` to `asia-northeast1` on 7 Dec, PR #63), with the same rules. "Logged-in member" below means a visitor with a valid
`member_sessions` record (less than 30 days old).

On 7 Dec 2026 (PR #60) everything that was in production (140 records, all test members
and test books) was copied to the test project, checked, and deleted from production, so
production started empty for real members. The member counter starts again from 1 there.

| Collection | Holds | Who can read | Who can write |
|---|---|---|---|
| `books/{bookId}` | Shelf listings: title, author, tier, genre, city, owner (**display name only**), status, coverBg (still saved, no longer used for display), note, createdAt, `lastEvent`, `lastEventAt`; test books also `isTest: true` | **Anyone** | Create: a logged-in member, starting Available, in one batch with its `book_contacts` record; the organizer only for marked test books (`test-…` ID, `[TEST] ` title, `isTest`). Update: status, activity stamp and (Pass Along handover) holder name, along valid moves; the activity stamp only changes with a real status move and must name it; Lend books only by their owner, except a request and a requester's cancel (with `request_cancels`). Delete: admin, or the owner while Available (with its contacts, history and a log entry) |
| `books/{bookId}/events/{id}` | The book's history: `type` and `at` only, no personal details | **Anyone** | A logged-in member, in the same batch as the book change it records; a `checkin` with its status report and a `waitlisted` step with the member's own waitlist request (each under the same ID); `cancelled` with a cancel. `contacted` and `confirmed` only by the owner. The organizer may add steps to test books. Delete: admin, or with the book |
| `book_contacts/{bookId}` | **Private** owner details: `ownerMemberId`, `ownerEmail`, `updatedAt` | **Only that book's owner** and the admin (PR #49). The rules still use it to know who owns a book | Created with the book, naming yourself. Updated on a Pass Along handover by the new holder |
| `member_sessions/{uid}` | A login: `memberId`, `email`, `verifiedAt` | That visitor and the admin | That visitor, only with a matching ID + email; deleted on Log out |
| `members/{memberId}` | Full member record (name, email, phone, city, vouch, book idea, welcome-email flags; older records may still have `formspreeLogged`) | Admin | Create: anyone signed in (ID must match). Change/delete: admin |
| `member_directory/{memberId}` | `memberId`, `name`, `emailHash`, `createdAt`, used to verify IDs | Anyone signed in, one ID at a time | Create only; admin for changes |
| `member_emails/{sha256(email)}` | `createdAt`. One membership per email | Admin | Create only (an existing email makes the create fail) |
| `meta/circle_stats` | `memberCount`, `updatedAt`, `bumpedAt` | Anyone signed in | +1 only, server-time stamped, at most once every 3 s |
| `meta/email_switches` | One `true` / `false` per email switch (`join_welcome`, `request_copy`, `helper_request`, `helper_available`, `helper_cancelled`, `contact`, `addbook_copy`, `status_copy`), `updatedAt`, `updatedBy` (PRs #61, #66) | Anyone signed in (the site watches it live from sign-in) | Admin only, and only those keys (the rule still accepts the old `fs_*` names) |
| `requests/{id}` | The full request / waitlist record: requester's Member ID, email and name, handoff, station, type, `createdAt` (device time), `requestedAt` (server time), `cancelledAt`. Never the owner's email or ID (PR #49) | Admin and the requester | The requester, with their own session's ID and email, in one batch with `owner_requests/{id}` (and, for a Request, the book moving to Requested and `request_contacts/{id}`). The requester may set `cancelledAt` once |
| `owner_requests/{id}` | What the owner sees: book, type, requester's **name**, handoff, station, times, `cancelledAt`. No email or Member ID | The book's current owner / holder, and the admin | Copied from the new request in the same batch; marked cancelled with it |
| `request_contacts/{id}` | The requester's email, for a Request only (never a waitlist) | The owner, one at a time, **only while it's the book's live request** (book Requested, `lastEventAt` = this request's time); admin | Written with the request |
| `request_cancels/{bookId}` | The last cancel of a book's live request: request ID, requester's name, time | Admin (the rules and the mail helper use it) | The requester, in the same batch that cancels the request and puts the book back to Available |
| `confirmations/{id}` | Status reports and status changes: who sent them (Member ID, email), `followUpRequired`, `followUpNote`, `followUpResolved`, and any borrower email | **Admin only** (PR #49) | A logged-in member with their own ID and email; a borrower email only by the book's owner |
| `checkin_notes/{id}` | A status report as the owner sees it: book and note, never who sent it | The book's current owner, and the admin | With its `confirmations` record (same ID, same batch) |
| `my_reports/{id}` | The sender's own link to their status message: `bookId`, `bookTitle`, `memberId`, `note`, `at` (PR #68) | That member and the admin | That member, with its `confirmations` record (same ID, same batch); a message is required |
| `reports/{id}` | The status message conversation: `bookId`, `bookTitle`, `state` (`open` / `resolved`), `messages` (`from`: member / owner / admin, `text` up to 1000 characters, `at`), `createdAt`, `updatedAt`, `seenByOwnerAt`, `seenByAdminAt`, `resolvedAt`, `resolvedBy`, `fixedStatus`. **No Member ID**, so the owner never learns who sent it (PR #68) | The member who sent it (via `my_reports`), the book's current owner, and the admin | Created with `my_reports/{id}` (same ID). While open, the member and the owner may each append one message of their own (never edit), mark it fixed, and the owner may stamp it seen; the admin may do anything |
| `favorites/{memberId}_{bookId}` | A member's starred book (`memberId`, `bookId`, `createdAt`) | That member and the admin | That member (create / delete) |
| `mail_log` | What the mail helper has sent, so each email goes once | Nobody from the site (only the mail helper) | The mail helper |
| `deletions/{id}` | Log of deleted books and members (`kind: "member"`); owner deletions are `{bookId}_owner` with `deletedVia: "My page"` and `deletedAtServer` (server time) | Admin | Admin; a logged-in owner deleting their own book |

**Status moves allowed:** Available → Requested or Borrowed; Requested → Borrowed or
Available; Borrowed → Available. **Activity events (`lastEvent`):** `listed`, `requested`,
`borrowed`, `available`, each set only with the matching status move (older books may
still show `waitlisted`; joining a waitlist no longer changes the book). **History steps (`events`):** `listed`,
`requested`, `waitlisted`, `handed_over`, `returned` (Lend), `passed_along` (Pass Along),
`available` (a request fell through), `cancelled` (the requester cancelled), `checkin`, `contacted`, `confirmed`.

## 5. Key flows

### Join (`submitInviteRequest`)
1. **Reserve the email:** create `member_emails/{hash}`. If that is refused, the site checks whether the visitor is really signed in. If they are, the email is taken and a generic "already registered" message is shown, which reveals nothing about the existing member. If they aren't, the site shows "please try again".
2. **Issue an ID:** `BC-` + the first 4 letters of the name (padded with `READ`) + the counter, padded to 3 digits (`BC-PRIY-001`; 1000 and up are fine). It bumps `meta/circle_stats` in a transaction and retries if the 3-second limit refuses it. Numbers already in use are skipped. There is **no random fallback**.
3. **Activate the ID** in `member_directory` (hash only).
4. **Send the welcome email** (EmailJS) only after the ID is active, and only if the `join_welcome` switch is on; otherwise the record gets `welcomeEmailError: "Turned off in admin (Email switches)"` and the admin page shows **Email off**.
5. Save the full record to `members` (whether the welcome email went out decides what the success box says, PR #67).
6. Offer **Log in with this ID →** (`loginWithIssuedId`).

### Log in / Log out (`submitLogin`, `verifyExistingMember`, `logoutMember`)
`verifyExistingMember` checks the ID format, finds the ID in `member_directory` and
compares the email's hash. On a match it writes `member_sessions/{uid}`
(`recordMemberSession`) and logs the member in on this device. On a later visit
`loadMemberSession` reuses the session if it is under 30 days old. Log out deletes it.
If a save is refused, the site re-reads the session (`loginExpired`): only if the 30-day
login has really run out does it log the member out and open Log in; otherwise it says
"This change wasn't allowed" (the book may have changed meanwhile) and keeps them logged in.

### Add Book (`submitNewBook`)
Needs a login. Checks the member ID and email, then saves in **one batch**: the book
(status Available, `lastEvent: listed`, owner display name only), its `book_contacts`
record and a `listed` history step. Shows success only after the save, then the share panel; the
**Add Book note** to the circle inbox (switch `addbook_copy`) goes after that.

### Share from a card (`shareBookFromCard`)
Copies `?book=<id>` to the clipboard (with a fallback for older browsers) and shows
"Link copied". It never opens the system share sheet.

### Request / Waitlist (`submitBookRequest`)
Needs a login. Verifies member and email, then saves in **one batch** (PR #49):
`requests/{id}` (full record), `owner_requests/{id}` (the owner's view) and, for a
**Request**, `request_contacts/{id}` (the requester's email) with the book moving to
Requested and a `requested` history step; for a **waitlist**, a `waitlisted` step under
the same ID (the book itself doesn't change). If the rules refuse a Request because
another member requested the book a moment earlier (`bookWasTaken`), the form says so
and nothing is sent. A member who already has a live request or an open waitlist entry for the
book is refused before anything is saved (PR #65). Once saved, the box shows "Request submitted"
at once; then, together and in the background (PR #63), it asks the mail helper to alert the owner
(`callMailHelper("request", …)`, switch `helper_request`) and sends the requester their own
copy through EmailJS (switch `request_copy`; reply goes to the circle email). The status line
changes to "Email sent" (or the reason it wasn't) when the copy has gone.

### Report status and My page buttons (`submitConfirmStatus`, `onMyPageAction`, `applyStatusChange`)
**Report status** is a one-step form on a book the member requested or is waiting for: a
required message and **Send report** (refused while their earlier message about the book is
still open, PR #69). It writes, under one ID and in one batch, a `confirmations` record with
`followUpRequired: true` (admin only), a `checkin_notes` record with the note (owner only),
`my_reports/{id}` (the sender's link), `reports/{id}` (the conversation, PR #68) and a `checkin`
history step, then a **Status note** to the circle inbox (switch `status_copy`). Replies and
"fixed" are updates to `reports/{id}` (`src/reports.ts`). Status changes happen only on **My page**, through
`applyStatusChange`. A change to the status the book already has is refused
("already {status}") and nothing is saved. **Lend** books: only the owner (from
`book_contacts`) can change the status. **Pass Along:** whoever holds the book can mark
it Available, and ownership passes to them (the book's display name and its
`book_contacts` record change in the same batch). Each change saves the book and a
history step (`handed_over`, `returned`, `passed_along` or `available`) together, then a
`confirmations` record. The change is confirmed at once; "We emailed N member(s) on the
waitlist" arrives as a second message when the mail helper is done (PR #63). Borrower emails are stored **only** in `confirmations`
(admin-only). "Yes, I sent it" and "still right" save only a `contacted` or
`confirmed` step.

### Cancel / leave (My page → Requests)
**Cancel request** (until the book is handed over) saves in one batch: `cancelledAt` on
`requests/{id}` and `owner_requests/{id}`, `request_cancels/{bookId}`, the book back to
Available (`lastEvent: available`) and a `cancelled` history step. Then the mail helper
emails the owner and the waitlist (`callMailHelper("cancelled", …)`). **Leave waitlist**
sets `cancelledAt` on a waitlist entry; an ended request can be removed the same way.

### Available again (`notifyWaitlist`)
When a book becomes Available, the site asks the mail helper
(`callMailHelper("available", …)`), which reads the waitlist itself (each member's
latest entry; anyone who left it or later requested the book, such as a borrower who just
returned it, is off it), skips the member who made the change, and emails the rest with a
"Request now on My page" note. The toast says how many were emailed.

### Delete own book (`deleteMyBook`)
My page → My books, only while Available, after a confirmation. One batch deletes the
book, its `book_contacts` record and its history, and writes a `deletions/{bookId}_owner`
entry (`deletedVia: "My page"`), which the admin's Deleted Books shows as "By the owner on My page".
The entry carries `deletedAtServer` (the server's time, shown on the admin page), so a
phone with a wrong clock can still delete. Loading the book's history first has the usual 15 s limit.

### Email switches (`emailOn`, PR #61)
Every email has a switch, listed in `src/emailSwitchList.ts` (eight today: five EmailJS, three
mail helper). From sign-in on, the site **watches** its own database's `meta/email_switches`
live (`watchEmailSwitches` in `src/emailSwitches.ts`, PR #63), so `emailOn` answers at once, a
change on the admin page still applies within a second, and a switched-off email uses no
EmailJS / Gmail quota. If the switches haven't loaded yet, `emailOn` waits up to 5 s.
`callMailHelper` maps its three actions to `helper_request`, `helper_available` and
`helper_cancelled`. If a switch was never saved or can't be read, production sends and the test
site doesn't. A new email needs one line in
`emailSwitchList.ts`, `emailOn("<key>")` before sending, and the key added to the rule.

### Saving reliably
Each form checks whether the visitor is offline first ("You seem to be offline…"),
and a save that takes more than **15 s** gives up ("…please reload the page and try
again"). Success is only shown after the database accepts the save. Errors that say
the server couldn't be reached are kept separate from "Member not found".

### Times from the server
My page compares requests with a book's changes using the server's time: `reqTime` uses a
request's `requestedAt` and falls back to `createdAt` for older requests. So a phone clock
that's ahead doesn't hide "handed over" or "available again".

## 6. Admin page (`admin.html`)

- **Look:** the same Midnight & Saffron palette and logo as the public site. Terracotta is kept only for things that need action (follow-ups, Delete, errors, "Owner removed").
- **Header (PRs #60, #61):** the "Book & Chai" logo, an **Admin View** badge and a **Test / Production** toggle. The active database is highlighted, with a line under the header (dark blue for Test, terracotta for Production). Clicking the other one opens that site's admin page (on `npm run dev` it switches the database in place instead). Tab title: "Book & Chai — Admin". The page is `noindex` on both sites.
- **Sign in** with Google as the circle account, once per site. The rules treat only that email as admin.
- **Summary cards:** Members, Books on the shelf, Requests and status updates, and **Needs follow-up** (red when something is open, "All clear ✓" otherwise).
- **"Needs your attention" box (PR #68):** each open status message, with who sent it (Member ID and email), the progress bar (Reported → In progress → Fixed) and the conversation. Opening the page marks it seen (*In progress*). Buttons: **Send reply** (to the member and the owner), **Mark fixed**, and **Fix status & close** (pick the correct status: sets the book's status, closes the conversation with "Fixed the status: it's now …" and tells the member and the owner on My page). A follow-up drops off once its conversation is fixed.
- **Tabs:** Members · Books · Requests · Status Updates · Deleted Books · Deleted Members, with count badges. The Books tab joins each book with its private `book_contacts` record, so the owner's email and ID still show there.
- **Toolbar under the tabs:** a one-line description of the tab, then one row with that tab's filter on the left and **Search**, **↻ Refresh** and **Export CSV** on the right.
- **Search (PR #60):** matches any value in a record (Member ID, email, name, title, status, note, station, a date like `2026-12-07`), never the field names; every word typed must appear. While searching, each tab shows `matches/total` (saffron when it has matches), and a tab with none says "No match in this tab. Found in: …" with buttons to jump there. Esc clears it.
- **Filters:** each appears only on the tab it filters: "Follow-ups only" on Status Updates (clicking the **Needs follow-up** card turns it on) and "Inactive 60+ days only" on Books. There's a **Last Activity** column, and books idle for 60+ days get an "Inactive N days" badge.
- **Delete a book** also removes its `book_contacts` record and its history. **Deleted Books** shows how each was deleted, e.g. "By the owner on My page".
- **Email switches (PRs #61, #66):** a table with one row per email (service shown as EmailJS or Mail helper; eight rows) and a **Production** and a **Test** column of on/off switches, with **All on / All off** per column (turning all of production off asks first). The summary reads e.g. "Production 5/8 on · Test 0/8 on"; `*` marks a switch not saved yet (showing the default: production on, test off). Since the mail helper serves the test site too, its rows have a Test switch as well. This page's own column works after sign-in; the other site's column needs **Connect** (one more Google sign-in to that project, which needs the page's domain in that project's authorized domains; the panel says what's missing). Code: `src/adminEmailSwitches.ts`. Members and requests whose email was switched off show **Email off** instead of "EmailJS Failed".
- **Test books (PR #47):** a box that adds books marked **[TEST]** (`test-…` IDs, `isTest`) under the members you tick (first 3 ticked), a chosen number each, with no emails, to see how the shelf and My page look with many books. **Remove all test books** deletes every one with its history, requests and status updates. Real books are not touched. Test books show on the public shelf until removed.
- **Delete member:** logged in Deleted Members and frees their email. It lists the member's books and asks whether to remove them; books that are kept get an **"Owner removed"** badge.
- **Automatic tidy-up**, once per visit, with a "Housekeeping" toast:
  - rebuilds missing `member_directory` entries
  - converts old plain-email entries to hashes
  - releases email reservations that no active member owns and that are older than 10 minutes
  - moves owner emails and Member IDs from older books into `book_contacts` and removes them (and any old borrower emails) from the public books
  - moves older requests into the private three-record layout (`requests`, `owner_requests`, `request_contacts`) and removes owner Member IDs from older status updates (PR #49)
- **↻ Refresh button** reloads the whole page with the latest data, like a hard refresh, and you stay signed in. Footer links go to Firebase, the **Mail helper** (Apps Script) and EmailJS history.
- **Organizer as a member:** the organizer also has a normal member account ("Book & Chai"), made with Join the Circle and the circle email, to list books and use My page like anyone else.

## 7. Security model and known limits

- Everything shown on the shelf and My page is HTML-escaped, including the details box in emails. Fallback covers come from two fixed tier styles, and Open Library cover URLs are built only from a numeric cover ID. Toasts use plain text.
- **Member emails and Member IDs are private (PRs #27, #49).** Public books carry only the owner's display name. Owner emails and IDs are in `book_contacts`, readable only by that owner. Owners see a requester's name, handoff and station (`owner_requests`), and the email only for the live request (`request_contacts`). Nobody sees another member's Member ID, and status reports reach owners without the sender. Emails to other members go through the mail helper, so browsers never hold their addresses. Book history holds only step types and times.
- **Book history can't be invented (PR #40).** Each step is saved with the change it records, and a member can change a book's activity stamp only with a real status move. This also refuses a second request for a book that was just requested.
- Member emails never appear in public data. The directory stores only `emailHash`, and borrower emails are admin-only.
- Every member action is checked by the rules against a session made with a matching ID + email, and every request and status update also checks the email's hash against the ID.
- The member counter is rate-limited and stamped with the server's time.
- **Test and production are separate projects (PR #60).** Each site only reads its own database; test activity can't touch real members. The test build is `noindex`, its titles start with `[TEST]`, and the member site shows a TEST SITE bar linking to production. The mail helper checks which project each call's sign-in comes from: test-site calls only read the test database, link to the test site and are marked `[TEST]`, and any other project is refused.
- **Firebase web API keys are public by design** (they're in every visitor's download), so GitHub's secret-scanning alert on `src/environments.ts` is expected. What protects data is the rules. Restricting each key to the sites' domains in Google Cloud → Credentials is recommended.
- **Known limit:** the login has no password. Anyone who knows a member's ID **and** email can log in as them, and IDs follow a guessable pattern (name letters + a running number), so a member's email is effectively their password. PR #49 keeps emails private except for the one exchange a handoff needs (the owner sees the live requester's email; the requester learns the owner's when the owner replies). Sessions last 30 days on a device, so members should Log out on shared computers. A real fix (sign-in by an emailed link) is planned for later.
- **Known limit:** the mail helper runs on the circle Gmail's free quota (about 100 emails a day); if it isn't reachable, owner alerts and "available again" emails don't go out, but everything still shows on My page.
- **Known limit:** the test database holds copies of earlier test details (now stored in Tokyo); don't put new real members' data there.
- **Known limit:** "one request or waitlist entry per book" (PR #65) and "one open status message per book" (PR #69) are checked in the browser, not by the rules. A duplicate would only add an extra row for the owner.
- **Known limit:** a `mailto:` link can't tell whether an email was sent, so the "Emailed" step is the owner's own "Yes, I sent it".

## 8. Develop, test, deploy and publish rules

```bash
npm install
cp .env.example .env      # fill in values
npm run dev               # http://localhost:5173/ (production database, unless VITE_SITE_ENV=test)
npm test                  # unit tests (Vitest + jsdom)
npm run test:rules        # Firestore rules tests (emulator; needs Java)
npm run build             # type-check + production build into dist/
npm run build:test        # the same for the test site (--mode staging)
npm run deploy:test       # tests, test build, deploy site + rules to book-and-chai-test
npm run deploy:rules      # publish firestore.rules to test, then production
npm run deploy:prod       # tests, build, deploy site + rules to production from this computer (normally CI does the site)
```

- **Tests:** unit tests in `tests/` load the real `index.html` and `src/main.ts` in jsdom, with Firebase, EmailJS and network calls replaced by in-memory fakes (`tests/fakes.ts`). They cover every form, member login, My page, the progress timeline and the status message conversations. Rules tests in `rules-tests/` run against the Firestore emulator and are not run in CI. The mail helper has its own tests (`tests/mail-helper.test.ts`, including the test project). The admin page has two (`tests/admin-email-switches.test.ts`, `tests/admin-reports.test.ts`). As of 7 Dec (PR #69): 178 unit tests pass; the 65 rules tests don't cover `meta/email_switches`, `reports` or `my_reports` yet.
- **Pull requests:** `.github/workflows/test.yml` runs the unit tests and the build on every PR to `main`.
- **Deploy production:** merge to `main`. GitHub Actions (`deploy.yml`) runs the unit tests, builds with the Actions variables, deploys to **book-and-chai.web.app** with `FirebaseExtended/action-hosting-deploy` (secret `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI`; skipped while it's missing), and publishes `redirect/` to GitHub Pages so the old address keeps working (`?book=` and `#` are kept). If a test fails, nothing is deployed and the live site stays as it was. In Pages settings, the source must stay **GitHub Actions**. PR #61 was the first automatic production deploy.
- **Deploy test:** `npm run deploy:test` from a laptop (the Firebase CLI signed in as the circle account). CI never deploys the test site.
- **How changes ship:** feature branch → try it on the test site → pull request → merge → automatic production deploy. Don't run `deploy:prod` from an unmerged branch.
- **`/deploy` (PRs #62, #64):** a Claude Code project skill (`.claude/skills/deploy/SKILL.md`) that runs that whole path by itself: tests and both builds, rules to both projects when they changed, the test site (checked live), commit on a branch, pull request, merge once GitHub's tests pass, then it watches the automatic production deploy and checks the live script contains the change. It never deploys production hosting from a laptop.
- **Rules:** `npm run deploy:rules` publishes `firestore.rules` to test, then production, so the two databases never run different rules. CI never deploys rules. Publish rules **before** merging code that depends on them.
- **Change notes:** a plain-language summary per day lives in `docs/changelog/` (e.g. `2026-12-06.md`), with the organizer's to-do steps.
- **Design file (Figma):** https://www.figma.com/design/U8sVRtTpHokmJyVoVToyRc (PR #57). Plan, status and what is left: `docs/figma/FIGMA-PLAN.md`. Three pages (the free Figma plan allows 3): **Read me**; **Foundations + Components** (colour, radius and shadow variables named after the `--bc-*` CSS variables, text styles, and 17 components named after their CSS classes, e.g. `btn`, `book-card`, `my-tabs`, `form-field`); **Screens + Flows** (the English home page at 1440 and 390 wide, imported from the live site; the 11 pop-ups and the 4 My page tabs at desktop width; and the Join → request → hand-off flows). Scope: the website in English only (no 日本語 screens, no admin page). The code on main wins: if Figma and the site disagree, update Figma. Still to do (planned for January 2027, after the Figma plan's monthly limit resets): the logged-in home page, matching the card button labels to the live site ("Request →", "Waitlist →", "Report status") and a few small fixes.
- **These Drive docs:** a copy of each lives in the repo under `docs/drive/`, and `docs/drive/SYNC.md` records the last commit they were checked against. A project skill (`.claude/skills/update-drive-docs`) re-checks them against `main` and uploads each as a new version of the same Drive file.

## 9. Not yet tested end to end

These need writes to live data:
- deleting a member who owns books
- a book reaching 60 days without activity
- the mail helper's emails from the live site (owner alert, "available again", cancel notice)
- cancelling a request and leaving a waitlist between two real members
- a full request round between two real members: request → Email → "Yes, I sent it" → handed over → returned / passed along
- "available again" emails to a real waitlist, and Request now from My page
- deleting your own book from My page
- a login running past 30 days
- the generic EmailJS template with its `{{subject}}` (to check in the EmailJS dashboard)
- the first real member joining on production (welcome email from book-and-chai.web.app; EmailJS has no domain restriction set)
- Email switches on the live sites: an email switched off is really not sent, and **Connect** for the other site's column (needs Google and Anonymous sign-in turned on in `book-and-chai-test`, `book-and-chai.web.app` in its authorized domains, and `book-and-chai-test.web.app` in production's)
- signing in on the test site at all (same console settings)
- the mail helper serving the test site: the new `mail-helper/Code.js` (PR #66) has to be pasted into Apps Script and deployed as a new version; until then test-site helper calls are refused
- a status message conversation between real members and the organizer (reply, Mark fixed, Fix status & close)
- the Contact form, Add Book note and Status note through EmailJS on production (all production email switches were off at PR #66; turn them on in Email switches)

## 10. Ideas for later

- Sign-in by an emailed link (Firebase email-link sign-in), so a Member ID and email are no longer enough to log in as someone.
- Let the organizer change the 60-day inactivity limit.
- A link-preview image (`og:image`, 1200×630 or larger) once the logo is ready; the logo could also replace the dot in the header and the favicon.
- A second cover source for books Open Library has no image for (e.g. Google Books with an API key), or owner-uploaded cover photos.
