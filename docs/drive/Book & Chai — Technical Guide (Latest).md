# Book & Chai — Technical Guide (Latest)

> **Last synced with main:** `96f868a` (2026-12-05, after PR #21 "Match Open Library covers more reliably")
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

- **Look (since PR #19, "Midnight & Saffron").** White pages with indigo `#1E2A4A` as the main colour, saffron gold `#E0A526` for accents and terracotta `#B4532F` for Lend and errors. Text is Inter / Noto Sans JP; Newsreader is only used for the "Book & Chai" wordmark. The page runs: header (logo, EN/日本語, Menu) → hero with the video → How it works → Two-Tier Shelf → Community Bookshelf → Book Lovers' Pledge → Mail & Handoff → FAQ → closing call to action → footer. The earlier green-and-cream design is saved as the git tag and GitHub release `ui-v1-classic`; the redesign is tagged `ui-v2-midnight-saffron`.
- **Hero video.** The English page plays the 29-second animated intro hosted with the site (`public/video/book-and-chai-intro-en.mp4`, narrated, with a poster frame and English captions). The Japanese page plays the Japanese version (`public/video/book-and-chai-intro-ja.mp4`, Japanese narration and captions). A YouTube ID set in `VIDEO_IDS` (in `src/main.ts`) takes priority over the hosted video; `YOUTUBE_CHANNEL_URL` adds a YouTube link to the footer. Both are empty today.

- **Two-tier shelf.** Owners list a book as **Pass Along** (a permanent handoff with no return date) or **Lend · 30 Days** (a loan, bookmarks-only care, renewable if nobody is waiting).
- **Join the circle.** Members get an ID like `BC-PRIY-001` by email.
- **Shelf.** It updates live and can be filtered by tier, status (Available / Requested / Borrowed) and a keyword (title, author, owner or city). It shows **9 books at a time** with a **Show more** button; changing a filter starts again from the first 9.
- **Book covers.** Each card looks up a cover on **Open Library** by main title and cleaned first author, and only uses a result whose title and author match. Covers are remembered in the visitor's browser (`localStorage` key `bc_covers_v2`); books without a cover are retried every 3 days, and an unreachable Open Library is retried after an hour. Without a cover, the card shows a block in the tier colour (indigo for Pass Along, terracotta for Lend). The footer credits Open Library.
- **Request / Waitlist.** A member requests an Available book or joins the waitlist for one that's taken. The owner and the requester get emails, and they arrange the handoff themselves: a station meetup, or Japan Post paid by the receiver. Prices (Click Post ¥185, Smart Letter ¥210, Letter Pack Light ¥430) appear only in the **Mail & Handoff guide** window, not on the page itself.
- **Confirm Status.** The owner (or the current holder of a Pass Along book) marks a book Borrowed or Available. Anyone can also flag a 30-day check-in for the organizer.
- **Share a book.** Every book card has a share icon that **copies the book's link** (`…/book-and-chai-web/?book=<id>`) and shows "Link copied". After adding a book, the member also gets a share panel with **Copy link** and, where the browser supports it (most phones, Safari), a **Share…** button for the device's share sheet. The link opens the shelf (expanding Show more if needed), scrolls to that book, highlights it in gold and shows a "Join the Circle" note.
- **Activity times on each card.** For example, "Added 3 days ago · Requested 2 hours ago". Times use the server's clock and refresh every minute.
- **Contact.** The Menu, the FAQ's "Still have a question?" box and the footer open the contact form. Error messages include a "Contact us →" link that opens it already filled in. The footer also shows the circle email and Instagram.
- **FAQ.** Six questions (cost, who can join, borrowing, Pass Along vs Lend, extending a loan, mailing), in English and Japanese.

## 2. Tech stack

| Layer | What | Where in the code |
|---|---|---|
| Build | Vite 5 + TypeScript 5 + Tailwind 3 (PostCSS) | `package.json`, `vite.config.ts` (`base: /book-and-chai-web/`, two pages: `index.html`, `admin.html`) |
| Member site | Plain TypeScript, no framework | `index.html`, `src/main.ts`, `src/style.css` (colour tokens in `:root`) |
| Static files | Favicon and the hosted video | `public/favicon.svg`, `public/video/` |
| Book covers | Open Library search and covers APIs (no key) | `findCoverId`, `loadCovers` in `src/main.ts` |
| Video | Hosted MP4 with `<video>`, or YouTube (privacy-enhanced `youtube-nocookie.com`) once an ID is set | `renderVideo`, `LOCAL_VIDEOS`, `VIDEO_IDS` in `src/main.ts` |
| Organizer page | Plain TypeScript | `admin.html`, `src/admin.ts`, `src/admin.css` |
| Database & sign-in | Firebase 11: Firestore + Auth | Member site signs visitors in **anonymously**. Admin page uses **Google sign-in** in a separate Firebase app named `"admin"`, so the two pages never sign each other out |
| Emails | EmailJS (`@emailjs/browser`) | Welcome email on join; request email to the owner (and a copy to the requester) |
| Form log | Formspree | **Contact form** always. Join / Add Book / Request / Status logs only when `VITE_ENABLE_FORMSPREE_OTHER_FORMS=true` (default `false`) |
| Hosting | GitHub Pages, deployed by GitHub Actions | `.github/workflows/deploy.yml` |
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
| `VITE_EMAILJS_REQUEST_TEMPLATE_ID` | Book request email template (falls back to the welcome template if empty) |
| `VITE_FORMSPREE_ENDPOINT` | Formspree form URL |
| `VITE_ENABLE_FORMSPREE_OTHER_FORMS` | `true` to also log joins, books, requests and status updates to Formspree |
| `VITE_CIRCLE_EMAIL` | Fallback contact address |
| `VITE_ADMIN_EMAIL` | Organizer address shown on the admin page |

`VITE_*` values are bundled into the public site. `.env` separates environments; it
does **not** keep anything secret. Real protection comes from the Firestore rules.

## 4. Data model (Firestore)

Everything is under `artifacts/book-and-chai-japan/public/data/`.

| Collection | Holds | Who can read | Who can write |
|---|---|---|---|
| `books/{bookId}` | Shelf listings: title, author, tier, city, owner, ownerEmail, ownerMemberId, status, coverBg (still saved, no longer used for display), note, createdAt, `lastEvent`, `lastEventAt` | **Anyone** | Create: a real member, starting Available. Update: status/owner fields along valid moves. Delete: admin |
| `members/{memberId}` | Full member record (name, email, phone, city, vouch, book idea, email/log flags) | Admin | Create: anyone signed in (ID must match). Change/delete: admin |
| `member_directory/{memberId}` | `memberId`, `name`, `emailHash`, `createdAt`, used to verify IDs | Anyone signed in, one ID at a time | Create only; admin for changes |
| `member_emails/{sha256(email)}` | `createdAt`. One membership per email | Admin | Create only (an existing email makes the create fail) |
| `meta/circle_stats` | `memberCount`, `updatedAt`, `bumpedAt` | Anyone signed in | +1 only, server-time stamped, at most once every 3 s |
| `requests/{id}` | Request / waitlist records | Admin | A real member whose email matches their ID |
| `confirmations/{id}` | Status updates and check-in flags, including borrower emails, `followUpRequired`, `followUpResolved` | Admin | A real member whose email matches their ID |
| `deletions/{id}` | Log of deleted books and members (`kind: "member"`) | Admin | Admin |

**Status moves allowed:** Available → Requested or Borrowed; Requested → Borrowed or
Available; Borrowed → Available. **Activity events:** `listed`, `requested`,
`waitlisted`, `borrowed`, `available` (check-in flags don't count).

## 5. Key flows

### Join (`submitInviteRequest`)
1. **Reserve the email:** create `member_emails/{hash}`. If that is refused, the site checks whether the visitor is really signed in. If they are, the email is taken and a generic "already registered" message is shown, which reveals nothing about the existing member. If they aren't, the site shows "please try again".
2. **Issue an ID:** `BC-` + the first 4 letters of the name (padded with `READ`) + the counter, padded to 3 digits (`BC-PRIY-001`; 1000 and up are fine). It bumps `meta/circle_stats` in a transaction and retries if the 3-second limit refuses it. Numbers already in use are skipped. There is **no random fallback**.
3. **Activate the ID** in `member_directory` (hash only).
4. **Send the welcome email** (EmailJS) only after the ID is active.
5. Save the full record to `members`. Log to Formspree if that's turned on.

### Add Book (`submitNewBook`)
Checks the member ID and email against the directory hash, saves the book (status
Available, `lastEvent: listed`), shows success only after the save, then shows the
share panel.

### Share from a card (`shareBookFromCard`)
Copies `?book=<id>` to the clipboard (with a fallback for older browsers) and shows
"Link copied". It never opens the system share sheet.

### Request / Waitlist (`submitBookRequest`)
Verifies member and email. **Available:** the book is set to Requested first (with
an activity stamp), then the emails go out. **Already taken:** the book stays as it
is and a `waitlisted` activity is stamped. In both cases the owner gets an email and
the requester gets a copy. A `requests` record is saved.

### Confirm Status (`submitConfirmStatus`)
Verifies member and email. **Lend** books: only the owner (matching email **and** ID)
can change the status. **Pass Along:** whoever holds the book can mark it Available,
and ownership passes to them. Borrower emails are stored **only** in `confirmations`
(admin-only); the public book always has `borrowerEmail: ""`. A "flag check-in" action
writes a confirmation with `followUpRequired: true` for the organizer.

### Saving reliably
Each form checks whether the visitor is offline first ("You seem to be offline…"),
and a save that takes more than **15 s** gives up ("…please reload the page and try
again"). Success is only shown after the database accepts the save. Errors that say
the server couldn't be reached are kept separate from "Member not found".

## 6. Organizer page (`admin.html`)

- **Look:** the same Midnight & Saffron palette and logo as the public site. Terracotta is kept only for things that need action (follow-ups, Delete, errors, "Owner removed").
- **Sign in** with Google as the circle account. The rules treat only that email as admin.
- **Summary cards:** Members, Books on the shelf, Requests and status updates, and **Needs follow-up** (red when something is open, "All clear ✓" otherwise).
- **"Needs your attention" box:** open check-in flags, each with a **Mark resolved** button.
- **Tabs:** Members · Books · Requests · Status Updates · Deleted Books · Deleted Members, with count badges.
- **Toolbar under the tabs:** a one-line description of the tab, then one row with that tab's filter on the left and **Search**, **↻ Refresh** and **Export CSV** on the right.
- **Filters:** each appears only on the tab it filters: "Follow-ups only" on Status Updates (clicking the **Needs follow-up** card turns it on) and "Inactive 60+ days only" on Books. There's a **Last Activity** column, and books idle for 60+ days get an "Inactive N days" badge.
- **Delete member:** logged in Deleted Members and frees their email. It lists the member's books and asks whether to remove them; books that are kept get an **"Owner removed"** badge.
- **Automatic tidy-up**, once per visit, with a "Housekeeping" toast:
  - rebuilds missing `member_directory` entries
  - converts old plain-email entries to hashes
  - clears old borrower emails from books
  - releases email reservations that no active member owns and that are older than 10 minutes
- **↻ Refresh button** reloads the whole page with the latest data, like a hard refresh, and you stay signed in. Footer links go to Firebase, Formspree and EmailJS.

## 7. Security model and known limits

- Everything shown on the shelf is HTML-escaped. Fallback covers come from two fixed tier styles, and Open Library cover URLs are built only from a numeric cover ID. Toasts use plain text.
- Member emails never appear in public data. The directory stores only `emailHash`, and borrower emails are admin-only.
- The rules check every request and status update: the member ID must exist **and** the email's hash must match it.
- The member counter is rate-limited and stamped with the server's time.
- **Known limit (by decision):** book **owners'** emails are readable on the public shelf, because request emails are sent from the browser. Hiding them needs a server (Firebase Cloud Functions on the Blaze plan).
- **Known limit:** there are no real member logins. Anyone who copies an owner's public email can pass the email check for that owner. The rules still block made-up IDs, invalid status moves and changes without a matching email.

## 8. Develop, deploy and publish rules

```bash
npm install
cp .env.example .env      # fill in values
npm run dev               # http://localhost:5173/book-and-chai-web/
npm run build             # type-check + production build into dist/
```

- **Deploy:** push or merge to `main`. GitHub Actions (`deploy.yml`) builds with the Actions variables and publishes to Pages. In Pages settings, the source must stay **GitHub Actions**; "Deploy from a branch" races the build and can serve raw source.
- **How changes ship:** feature branch → pull request → merge → automatic deploy.
- **Rules:** `firebase deploy --only firestore:rules`, signed in as the circle account. Publish rules **before** merging code that depends on them.
- **These Drive docs:** a copy of each lives in the repo under `docs/drive/`, and `docs/drive/SYNC.md` records the last commit they were checked against. A project skill (`.claude/skills/update-drive-docs`) re-checks them against `main` and uploads each as a new version of the same Drive file.

## 9. Not yet tested end to end

These need writes to live data:
- a full new-member join
- deleting a member who owns books
- a real request or status change appearing as activity on a card
- a book reaching 60 days without activity
- the share panel after a real Add Book
- **Show more** with more than 9 real books (tested only with a smaller page size)

## 10. Ideas for later

- Send request emails from a server so owner emails can be hidden.
- Let the organizer change the 60-day inactivity limit.
- A link-preview image (`og:image`, 1200×630 or larger) once the logo is ready; the logo could also replace the dot in the header and the favicon.
- A Japanese explainer video (add it to `LOCAL_VIDEOS.ja`, or set YouTube IDs and the channel link).
- A second cover source for books Open Library has no image for (e.g. Google Books with an API key), or owner-uploaded cover photos.
