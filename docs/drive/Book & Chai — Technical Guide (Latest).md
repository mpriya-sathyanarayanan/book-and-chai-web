# Book & Chai — Technical Guide (Latest)

> **Last synced with main:** `5f8bd67` (2026-12-07, after PR #46 "Header: replace the Menu with Contact us and Log out")
> This guide is kept up to date from the code on `main`. It replaces the older
> *Project Documentation & Architecture Guide* and the tech tab of the *Home Wiki*,
> which describe the earlier single-file site and are kept only for history.

| | |
|---|---|
| **Live site** | https://mpriya-sathyanarayanan.github.io/book-and-chai-web/ |
| **Organizer page** | https://mpriya-sathyanarayanan.github.io/book-and-chai-web/admin.html |
| **Repository** | `mpriya-sathyanarayanan/book-and-chai-web` (GitHub) |
| **Firebase project** | `book-and-chai` (Firestore data root: `artifacts/book-and-chai-japan/public/data/`) |
| **Circle email / admin account** | bookandchai.circle@gmail.com |

---

## 1. What the site does

A small, vouched, closed-circle English book-sharing library across Japan, in
English and 日本語.

- **Look (since PR #19, "Midnight & Saffron").** White pages with indigo `#1E2A4A` as the main colour, saffron gold `#E0A526` for accents and terracotta `#B4532F` for Lend and errors. Text is Inter / Noto Sans JP; Newsreader is only used for the "Book & Chai" wordmark. The page runs: header (logo, then Log in or My page, Log out for members, Contact us, and the EN/日本語 switch in the right-hand corner; there is no Menu since PR #46) → hero with the video → How it works → Two-Tier Shelf → Community Bookshelf → Book Lovers' Pledge → Mail & Handoff → FAQ → footer. The earlier green-and-cream design is saved as the git tag and GitHub release `ui-v1-classic`; the redesign is tagged `ui-v2-midnight-saffron`.
- **Hero video.** The English page plays the 29-second animated intro hosted with the site (`public/video/book-and-chai-intro-en.mp4`, narrated, with a poster frame and English captions). The Japanese page plays the Japanese version (`public/video/book-and-chai-intro-ja.mp4`, Japanese narration and captions). A YouTube ID set in `VIDEO_IDS` (in `src/main.ts`) takes priority over the hosted video; `YOUTUBE_CHANNEL_URL` adds a YouTube link to the footer. Both are empty today.
- **Hero buttons.** Join the Circle (visitors only), Browse the Shelf and **+ Add a book**. Under them, visitors see "Already a member? Log in" and members see "My page →".

- **Two-tier shelf.** Owners list a book as **Pass Along** (a permanent handoff with no return date) or **Lend · 30 Days** (a loan, bookmarks-only care, renewable if nobody is waiting).
- **Join the circle.** Members get an ID like `BC-PRIY-001` by email. The success screen has a **Log in with this ID →** button that opens the login screen with the new ID and email filled in.
- **Member login (since PR #28).** Members **Log in** with their Member ID and the email they joined with. There is no password: the site checks the email against the ID, then records a session for this browser that lasts **30 days** (or until **Log out**). Any form that checks an ID and email also logs the member in. The login screen reminds people to Log out on a shared computer.
- **Logged in vs logged out (PRs #29–#31, #33–#35, #46).**
  - The `body.is-member` class hides everything marked `guest-only` (Join the Circle, Log in) and shows everything marked `member-only` (My page, Log out).
  - **Header buttons (PR #46, which removed the Menu):** visitors see **Log in**, **Contact us** and **EN / 日本語**; members see **My page** (with a count of new notifications), **Log out**, **Contact us** and **EN / 日本語**. On phones (under 640 px) the buttons are round icons with translated `aria-label`s and the language switch shows only the other language, so a member's four controls fit beside the logo. The two new buttons are wired by a click listener on `data-nav` (`contact`, `logout`).
  - **Adding a book, requesting, joining a waitlist and confirming a status need a login.** While logged out these buttons look locked (lock icon, "Log in to use this" / "Log in to add a book" tip). Tapping one opens a small popup with a **Log in** button; after logging in, the action carries on, with the member's ID, email and name already filled in.
  - **Login bar:** visitors who aren't logged in see a fixed bar at the bottom with a lock icon, "Already a member? Log in to add, request and waitlist books, and track them on My page." and a **Log in** button. On phones the text scrolls in a loop; on wider screens (and with reduced motion) it stays still and centred. It has no close button, never shows for a logged-in member, and the footer gets extra space so the bar doesn't cover it.
  - **Join pop-up (PR #44, replaces the old closing banner):** once a visitor who isn't logged in scrolls past the first screen, a dark card pops up at the lower right, above the login bar: "Your next English book is closer than you think." with **Join the Circle** and **Browse the Shelf** (English or Japanese). Its × closes it for the rest of the visit (`sessionStorage` key `bc_join_popup_closed`); members never see it. Logic: `renderJoinPopup` in `src/main.ts`.
- **My page (two tabs).**
  - **Notifications:** requests and waitlist joins for your books, status checks other members asked for, and updates on books you asked for. New items get a "New" label and a count on the header button; what counts as seen is kept in the browser (`localStorage` key `bc_notif_seen_v1`).
    - A request for your book has an **Email {name}** button (only while the book is still yours, so not for a Pass Along book you've passed on): a `mailto:` link with a ready-written email to the requester. The site then asks "Did you send the email to {name}?"; **Yes, I sent it** records a *contacted* step ("✉ Emailed" in the progress), and a follow-up "Did you hand over … ?" appears with **Mark as handed over** and **Request fell through**.
    - A status check shows "It shows as … now. Is that right?" with buttons that fit the status: handed over / fell through (Requested), returned / still borrowed (Lend, Borrowed), still with the reader (Pass Along, Borrowed) or still available.
    - Books you asked for: your request, then "handed over" or "available again". If you were only on the **waitlist**, you see "available again" with a **Request now** button (first come, first served), or "another member requested it first"; you don't see a handover to someone else.
    - A Pass Along book you received gets a button to pass it on (mark it Available, and you become its holder).
  - **My books:** each of your books (or Pass Along books you hold) with its progress timeline, "Waitlist: N", who requested it, and **Mark as handed over**, **Request fell through** or **Mark as returned**. While a book is **Available** it can be **deleted**, after a second "Yes, delete" tap.
- **Book progress.** Every book has a timeline: **Listed → Requested → Handed over → Returned** (Lend) or **Passed along** (Pass Along); after the last step the next request starts a new round. It is shown only on My page (and in its Progress window), not on the public cards. Logic: `src/progress.ts`.
- **Shelf.** It updates live and can be filtered by tier, status (Available / Requested / Borrowed) and a keyword (title, author, owner or city). It shows **9 books at a time** with a **Show more** button; changing a filter starts again from the first 9. A logged-in member's own books show a gold **My book** badge and a **Manage in My page** button instead of Request / Waitlist.
- **Book covers.** Each card looks up a cover on **Open Library** by main title and cleaned first author, and only uses a result whose title and author match. Covers are remembered in the visitor's browser (`localStorage` key `bc_covers_v2`); books without a cover are retried every 3 days, and an unreachable Open Library is retried after an hour. Without a cover, the card shows a block in the tier colour (indigo for Pass Along, terracotta for Lend). The footer credits Open Library.
- **Request / Waitlist.** A logged-in member requests an Available book or joins the waitlist for one that's taken. The owner gets an email and the requester gets a copy; the owner also sees it on My page. If another member requested the same book a moment earlier, the site says so and the member can join the waitlist instead. They arrange the handoff themselves: a station meetup, or Japan Post paid by the receiver. Prices (Click Post ¥185, Smart Letter ¥210, Letter Pack Light ¥430) appear only in the **Mail & Handoff guide** window, not on the page itself.
- **Available again.** When a book goes back to Available (returned, passed along or a request fell through), everyone on its waitlist gets an email and a **Request now** button on My page.
- **Confirm Status.** The owner (or the current holder of a Pass Along book) marks a book Borrowed or Available, from the card's Confirm Status form or from My page. Choosing the status the book already has is refused with a note (there's nothing to change). Any logged-in member can also flag a 30-day check-in; it reaches the organizer and the owner's My page.
- **Share a book.** Every book card has a share icon that **copies the book's link** (`…/book-and-chai-web/?book=<id>`) and shows "Link copied". After adding a book, the member also gets a share panel with **Copy link** and, where the browser supports it (most phones, Safari), a **Share…** button for the device's share sheet. The link opens the shelf (expanding Show more if needed), scrolls to that book, highlights it in gold and shows a "Join the Circle" note.
- **Activity times on each card.** For example, "Added 3 days ago · Requested 2 hours ago". Times use the server's clock and refresh every minute.
- **Contact.** The header's **Contact us** button, the FAQ's "Still have a question?" box and the footer open the contact form. Error messages include a "Contact us →" link that opens it already filled in. The footer also shows the circle email and Instagram.
- **FAQ.** Six questions (cost, who can join, borrowing, Pass Along vs Lend, extending a loan, mailing), in English and Japanese.
- **Wording.** Log in, Log out, My page and Join the Circle are spelled the same everywhere (PR #33).

## 2. Tech stack

| Layer | What | Where in the code |
|---|---|---|
| Build | Vite 5 + TypeScript 5 + Tailwind 3 (PostCSS) | `package.json`, `vite.config.ts` (`base: /book-and-chai-web/`, two pages: `index.html`, `admin.html`) |
| Member site | Plain TypeScript, no framework | `index.html`, `src/main.ts`, `src/progress.ts` (book timeline), `src/style.css` (colour tokens in `:root`) |
| Static files | Favicon and the hosted videos | `public/favicon.svg`, `public/video/` |
| Book covers | Open Library search and covers APIs (no key) | `findCoverId`, `loadCovers` in `src/main.ts` |
| Video | Hosted MP4 with `<video>`, or YouTube (privacy-enhanced `youtube-nocookie.com`) once an ID is set | `renderVideo`, `LOCAL_VIDEOS`, `VIDEO_IDS` in `src/main.ts` |
| Organizer page | Plain TypeScript | `admin.html`, `src/admin.ts`, `src/admin.css` |
| Database & sign-in | Firebase 11: Firestore + Auth | Member site signs visitors in **anonymously**; a member **login** is a `member_sessions/{uid}` record on top of that (no Firebase password accounts). Admin page uses **Google sign-in** in a separate Firebase app named `"admin"`, so the two pages never sign each other out |
| Emails | EmailJS (`@emailjs/browser`) | Two templates: the **welcome** email on join, and one **generic** template for every other email (new request, waitlist joined, the requester's copy, available again). The site fills the generic one with `subject`, `email_intro`, `details_html` (an escaped details box) and `footer_note` (`mailExtras`). Since PR #44 no email except the welcome email contains a Member ID |
| Form log | Formspree | **Contact form** always. Join / Add Book / Request / Status logs only when `VITE_ENABLE_FORMSPREE_OTHER_FORMS=true` (default `false`) |
| Hosting | GitHub Pages, deployed by GitHub Actions | `.github/workflows/deploy.yml` |
| Tests | Vitest + jsdom for the member site; `@firebase/rules-unit-testing` with the Firestore emulator for the rules | `tests/`, `rules-tests/`, `vitest.config.ts`, `.github/workflows/test.yml` |
| Database rules | `firestore.rules`, published with the Firebase CLI | `firebase.json`, `.firebaserc` |
| Email hashing | SHA-256 of the lowercased, trimmed email | `src/emailKey.ts`, mirrored in the rules with `hashing.sha256` |

## 3. Configuration

All settings are `VITE_*` build variables. Locally they live in `.env` (copy from
`.env.example`). In production they are GitHub **Actions variables** (Settings → Secrets
and variables → Actions → Variables) that the deploy workflow passes to the build.

| Variable | Used for |
|---|---|
| `VITE_APP_ID` | Firestore data root (`book-and-chai-japan`) |
| `VITE_FIREBASE_*` (API key, auth domain, project ID, storage bucket, sender ID, app ID, measurement ID) | Firebase connection |
| `VITE_EMAILJS_PUBLIC_KEY`, `VITE_EMAILJS_SERVICE_ID` | EmailJS account |
| `VITE_EMAILJS_TEMPLATE_ID` | Welcome email template |
| `VITE_EMAILJS_REQUEST_TEMPLATE_ID` | The generic template for all other emails. Its Subject should be `{{subject}}` (falls back to the welcome template if empty) |
| `VITE_FORMSPREE_ENDPOINT` | Formspree form URL |
| `VITE_ENABLE_FORMSPREE_OTHER_FORMS` | `true` to also log joins, books, requests and status updates to Formspree |
| `VITE_CIRCLE_EMAIL` | Fallback contact address |
| `VITE_ADMIN_EMAIL` | Organizer address shown on the admin page |

`VITE_*` values are bundled into the public site. `.env` separates environments; it
does **not** keep anything secret. Real protection comes from the Firestore rules.

## 4. Data model (Firestore)

Everything is under `artifacts/book-and-chai-japan/public/data/`. "Logged-in member"
below means a visitor with a valid `member_sessions` record (less than 30 days old).

| Collection | Holds | Who can read | Who can write |
|---|---|---|---|
| `books/{bookId}` | Shelf listings: title, author, tier, genre, city, owner (**display name only**), status, coverBg (still saved, no longer used for display), note, createdAt, `lastEvent`, `lastEventAt` | **Anyone** | Create: a logged-in member, starting Available, in one batch with its `book_contacts` record. Update: status, activity stamp and (Pass Along handover) holder name, along valid moves; the activity stamp only changes with a real status move and must name it; Lend books only by their owner, except a request. Delete: admin, or the owner while Available (with its contacts, history and a log entry) |
| `books/{bookId}/events/{id}` | The book's history: `type` and `at` only, no personal details | **Anyone** | A logged-in member, in the same batch as the book change it records; a `checkin` with its status confirmation and a `waitlisted` step with the member's own waitlist request (each under the same ID). `contacted` and `confirmed` only by the owner. Delete: admin, or with the book |
| `book_contacts/{bookId}` | **Private** owner details: `ownerMemberId`, `ownerEmail`, `updatedAt` | Admin; a logged-in member one book at a time; the owner can list their own | Created with the book, naming yourself. Updated on a Pass Along handover by the new holder |
| `member_sessions/{uid}` | A login: `memberId`, `email`, `verifiedAt` | That visitor and the admin | That visitor, only with a matching ID + email; deleted on Log out |
| `members/{memberId}` | Full member record (name, email, phone, city, vouch, book idea, email/log flags) | Admin | Create: anyone signed in (ID must match). Change/delete: admin |
| `member_directory/{memberId}` | `memberId`, `name`, `emailHash`, `createdAt`, used to verify IDs | Anyone signed in, one ID at a time | Create only; admin for changes |
| `member_emails/{sha256(email)}` | `createdAt`. One membership per email | Admin | Create only (an existing email makes the create fail) |
| `meta/circle_stats` | `memberCount`, `updatedAt`, `bumpedAt` | Anyone signed in | +1 only, server-time stamped, at most once every 3 s |
| `requests/{id}` | Request / waitlist records, with `ownerMemberId`; `createdAt` (device time) and, since PR #42, `requestedAt` (server time) | Admin; the owner and the requester; the book's current holder can read its waitlist | A real member whose email matches their ID; `ownerMemberId` must match `book_contacts`; `requestedAt`, if present, must be the server's time |
| `confirmations/{id}` | Status updates and check-in flags, including borrower emails, `followUpRequired`, `followUpResolved`, `ownerMemberId` | Admin; the book's owner and the member who sent it | A real member whose email matches their ID |
| `deletions/{id}` | Log of deleted books and members (`kind: "member"`); owner deletions are `{bookId}_owner` with `deletedVia: "My page"` and `deletedAtServer` (server time) | Admin | Admin; a logged-in owner deleting their own book |

**Status moves allowed:** Available → Requested or Borrowed; Requested → Borrowed or
Available; Borrowed → Available. **Activity events (`lastEvent`):** `listed`, `requested`,
`borrowed`, `available`, each set only with the matching status move (older books may
still show `waitlisted`; joining a waitlist no longer changes the book). **History steps (`events`):** `listed`,
`requested`, `waitlisted`, `handed_over`, `returned` (Lend), `passed_along` (Pass Along),
`available` (a request fell through), `checkin`, `contacted`, `confirmed`.

## 5. Key flows

### Join (`submitInviteRequest`)
1. **Reserve the email:** create `member_emails/{hash}`. If that is refused, the site checks whether the visitor is really signed in. If they are, the email is taken and a generic "already registered" message is shown, which reveals nothing about the existing member. If they aren't, the site shows "please try again".
2. **Issue an ID:** `BC-` + the first 4 letters of the name (padded with `READ`) + the counter, padded to 3 digits (`BC-PRIY-001`; 1000 and up are fine). It bumps `meta/circle_stats` in a transaction and retries if the 3-second limit refuses it. Numbers already in use are skipped. There is **no random fallback**.
3. **Activate the ID** in `member_directory` (hash only).
4. **Send the welcome email** (EmailJS) only after the ID is active.
5. Save the full record to `members`. Log to Formspree if that's turned on.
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
record and a `listed` history step. Shows success only after the save, then the share panel.

### Share from a card (`shareBookFromCard`)
Copies `?book=<id>` to the clipboard (with a fallback for older browsers) and shows
"Link copied". It never opens the system share sheet.

### Request / Waitlist (`submitBookRequest`)
Needs a login. Verifies member and email, then reads the owner's email from
`book_contacts` (`getBookContacts`). **Available:** the book is set to Requested with a
`requested` history step first, then the emails go out. If the rules refuse it because
another member requested the book a moment earlier (`bookWasTaken`), the form says so and
nothing is sent. **Already taken:** the book stays as it is; a `waitlisted` history step
is saved in the same batch as the waitlist's `requests` record, under the same ID. In both cases the owner
gets an email and the requester gets a copy (generic template, own subject and details
box). A `requests` record with `ownerMemberId` is saved, so it shows on both members' My pages.

### Confirm Status and My page buttons (`submitConfirmStatus`, `onMyPageAction`, `applyStatusChange`)
Both use `applyStatusChange`. A change to the status the book already has is refused
("already {status}") and nothing is saved. **Lend** books: only the owner (Member ID from
`book_contacts`) can change the status. **Pass Along:** whoever holds the book can mark
it Available, and ownership passes to them (the book's display name and its
`book_contacts` record change in the same batch). Each change saves the book and a
history step (`handed_over`, `returned`, `passed_along` or `available`) together, then a
`confirmations` record. Borrower emails are stored **only** in `confirmations`
(admin-only). A "flag check-in" writes a confirmation with `followUpRequired: true` and
a `checkin` step. "Yes, I sent it" and "still right" save only a `contacted` or
`confirmed` step.

### Available again (`notifyWaitlist`)
When a book becomes Available, the site reads its waitlist (latest entry per member),
skips the member who made the change and a Lend borrower who just returned it, and
emails the rest with a "Request now on My page" note. The toast says how many were emailed.

### Delete own book (`deleteMyBook`)
My page → My books, only while Available, after a confirmation. One batch deletes the
book, its `book_contacts` record and its history, and writes a `deletions/{bookId}_owner`
entry (`deletedVia: "My page"`), which the admin's Deleted Books shows as "By the owner on My page".
The entry carries `deletedAtServer` (the server's time, shown on the organizer page), so a
phone with a wrong clock can still delete. Loading the book's history first has the usual 15 s limit.

### Saving reliably
Each form checks whether the visitor is offline first ("You seem to be offline…"),
and a save that takes more than **15 s** gives up ("…please reload the page and try
again"). Success is only shown after the database accepts the save. Errors that say
the server couldn't be reached are kept separate from "Member not found".

### Times from the server
My page compares requests with a book's changes using the server's time: `reqTime` uses a
request's `requestedAt` and falls back to `createdAt` for older requests. So a phone clock
that's ahead doesn't hide "handed over" or "available again".

## 6. Organizer page (`admin.html`)

- **Look:** the same Midnight & Saffron palette and logo as the public site. Terracotta is kept only for things that need action (follow-ups, Delete, errors, "Owner removed").
- **Sign in** with Google as the circle account. The rules treat only that email as admin.
- **Summary cards:** Members, Books on the shelf, Requests and status updates, and **Needs follow-up** (red when something is open, "All clear ✓" otherwise).
- **"Needs your attention" box:** open check-in flags, each with a **Mark resolved** button.
- **Tabs:** Members · Books · Requests · Status Updates · Deleted Books · Deleted Members, with count badges. The Books tab joins each book with its private `book_contacts` record, so the owner's email and ID still show there.
- **Toolbar under the tabs:** a one-line description of the tab, then one row with that tab's filter on the left and **Search**, **↻ Refresh** and **Export CSV** on the right.
- **Filters:** each appears only on the tab it filters: "Follow-ups only" on Status Updates (clicking the **Needs follow-up** card turns it on) and "Inactive 60+ days only" on Books. There's a **Last Activity** column, and books idle for 60+ days get an "Inactive N days" badge.
- **Delete a book** also removes its `book_contacts` record and its history. **Deleted Books** shows how each was deleted, e.g. "By the owner on My page".
- **Delete member:** logged in Deleted Members and frees their email. It lists the member's books and asks whether to remove them; books that are kept get an **"Owner removed"** badge.
- **Automatic tidy-up**, once per visit, with a "Housekeeping" toast:
  - rebuilds missing `member_directory` entries
  - converts old plain-email entries to hashes
  - releases email reservations that no active member owns and that are older than 10 minutes
  - moves owner emails and Member IDs from older books into `book_contacts` and removes them (and any old borrower emails) from the public books
  - adds the owner's Member ID to older requests and status updates, so they show on My page
- **↻ Refresh button** reloads the whole page with the latest data, like a hard refresh, and you stay signed in. Footer links go to Firebase, Formspree and EmailJS.
- **Organizer as a member:** the organizer also has a normal member account ("Book & Chai"), made with Join the Circle and the circle email, to list books and use My page like anyone else.

## 7. Security model and known limits

- Everything shown on the shelf and My page is HTML-escaped, including the details box in emails. Fallback covers come from two fixed tier styles, and Open Library cover URLs are built only from a numeric cover ID. Toasts use plain text.
- **Owner details are off the public shelf (PR #27).** Public books carry only the owner's display name. Owner emails and IDs are in `book_contacts`, which anonymous visitors can't read; a logged-in member can read one book's record at a time (needed to email the owner). Book history holds only step types and times.
- **Book history can't be invented (PR #40).** Each step is saved with the change it records, and a member can change a book's activity stamp only with a real status move. This also refuses a second request for a book that was just requested.
- Member emails never appear in public data. The directory stores only `emailHash`, and borrower emails are admin-only.
- Every member action is checked by the rules against a session made with a matching ID + email, and every request and status update also checks the email's hash against the ID.
- The member counter is rate-limited and stamped with the server's time.
- **Known limit:** the login has no password. Anyone who knows a member's ID **and** email can log in as them. So emails never show another member's ID (PR #44), but an owner can still read a requester's ID in the request record, and IDs follow a guessable pattern (name letters + a running number). Sessions last 30 days on a device, so members should Log out on shared computers.
- **Known limit (by decision):** emails are sent from the browser, so any logged-in member can read an owner's email one book at a time. Hiding it completely needs a server (Firebase Cloud Functions on the Blaze plan).
- **Known limit:** a `mailto:` link can't tell whether an email was sent, so the "Emailed" step is the owner's own "Yes, I sent it".

## 8. Develop, test, deploy and publish rules

```bash
npm install
cp .env.example .env      # fill in values
npm run dev               # http://localhost:5173/book-and-chai-web/
npm test                  # unit tests (Vitest + jsdom)
npm run test:rules        # Firestore rules tests (emulator; needs Java)
npm run build             # type-check + production build into dist/
```

- **Tests:** unit tests in `tests/` load the real `index.html` and `src/main.ts` in jsdom, with Firebase, EmailJS and network calls replaced by in-memory fakes (`tests/fakes.ts`). They cover every form, member login, My page and the progress timeline. Rules tests in `rules-tests/` run against the Firestore emulator and are not run in CI. As of 7 Dec (PR #46): 118 unit tests and 38 rules tests pass.
- **Pull requests:** `.github/workflows/test.yml` runs the unit tests and the build on every PR to `main`.
- **Deploy:** push or merge to `main`. GitHub Actions (`deploy.yml`) runs the unit tests, builds with the Actions variables and publishes to Pages. If a test fails, nothing is deployed and the live site stays as it was. In Pages settings, the source must stay **GitHub Actions**; "Deploy from a branch" races the build and can serve raw source.
- **How changes ship:** feature branch → pull request → merge → automatic deploy.
- **Rules:** `firebase deploy --only firestore:rules`, signed in as the circle account. Publish rules **before** merging code that depends on them.
- **Change notes:** a plain-language summary per day lives in `docs/changelog/` (e.g. `2026-12-06.md`), with the organizer's to-do steps.
- **These Drive docs:** a copy of each lives in the repo under `docs/drive/`, and `docs/drive/SYNC.md` records the last commit they were checked against. A project skill (`.claude/skills/update-drive-docs`) re-checks them against `main` and uploads each as a new version of the same Drive file.

## 9. Not yet tested end to end

These need writes to live data:
- deleting a member who owns books
- a book reaching 60 days without activity
- **Show more** with more than 9 real books (tested only with a smaller page size)
- a full request round between two real members: request → Email → "Yes, I sent it" → handed over → returned / passed along
- "available again" emails to a real waitlist, and Request now from My page
- deleting your own book from My page
- a login running past 30 days
- the generic EmailJS template with its `{{subject}}` (to check in the EmailJS dashboard)

## 10. Ideas for later

- Send emails from a server so members' browsers never need owner emails.
- Let the organizer change the 60-day inactivity limit.
- A link-preview image (`og:image`, 1200×630 or larger) once the logo is ready; the logo could also replace the dot in the header and the favicon.
- A second cover source for books Open Library has no image for (e.g. Google Books with an API key), or owner-uploaded cover photos.
