# Book & Chai — Technical Guide (Latest)

> **⚠️ Moved to Notion on 11 Dec 2026. This doc is no longer updated.** The current docs are **Book & Chai — Product Docs** in the Book & Chai Notion workspace: https://app.notion.com/p/4330a8b24ca381a79cc7d3d3baec3ca1 (ask the organizer for access). This copy describes the site as of `9b58c63` and is kept for history.

> **Last synced with main:** `9b58c63` (2026-12-11, after PRs #124–#132: My request cards wait for the book's history and get an **In progress** tag, conversations show the round's steps and a **Mark as returned** button, ended requests say **Fell through / Cancelled / Removed**, CI on Node 24, a new email design with the site logo, **every email now sent by the mail helper** (EmailJS removed), and an **Emails sent** count per day on the admin page)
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

- **Look (since PR #19, "Midnight & Saffron").** White pages with indigo `#1E2A4A` as the main colour, saffron gold `#E0A526` for accents and terracotta `#B4532F` for Lend and errors. Text is Inter / Noto Sans JP; Newsreader is only used for the "Book & Chai" wordmark (the two-dot wordmark also appears in form confirmations and the Contact / Log in success messages, PR #96). A blurred book illustration (`public/hero-books-background.jpg`) sits behind the public site (PR #93). A new logo was tried in PR #94 and reverted in PR #95, so the original wordmark, favicon and sharing image are still in use. The earlier green-and-cream design is saved as the git tag and GitHub release `ui-v1-classic`; the redesign is tagged `ui-v2-midnight-saffron`.
- **Three pages in one site (PR #99).** `index.html` serves three routes, switched by `showSiteRoute` in `src/siteRoutes.ts` without reloading: **`/`** the homepage (hero → How it works → Two-Tier Shelf → Book Lovers' Pledge → Mail & Handoff → FAQ → footer), **`/bookshelf`** the Community Bookshelf, and **`/my-page`** My page. `firebase.json` rewrites `/bookshelf` and `/my-page` to `index.html`. Old links (`/#catalog`, `/?book=…`) are moved to `/bookshelf` on load.
- **Hero.** The headline and intro text, with the intro video beside them on wide screens. The English page plays the 29-second animated intro hosted with the site (`public/video/book-and-chai-intro-en.mp4`, narrated, with a poster frame and English captions); the Japanese page plays `book-and-chai-intro-ja.mp4`. A YouTube ID set in `VIDEO_IDS` (in `src/video.ts`) takes priority over the hosted video; `YOUTUBE_CHANNEL_URL` adds a YouTube link to the footer. Both are empty today. On phones under 640 px the headline and buttons are centred (PR #101).
- **Hero buttons.** Visitors see **Join the Circle** and **Browse Shelf** (equal width, PR #99) and "Already a member? Log in". Everyone sees **Watch the tutorial** (PR #103), which opens a popup with a screen-recorded walkthrough: English or Japanese, and a **mobile** (under 768 px) or **desktop** recording (`public/video/book-and-chai-tutorial-{en|ja}-{mobile|desktop}.mp4`, `renderTutorial` in `src/video.ts`). There is no "+ Add a book" in the hero any more; **+ Add Book** is on the Bookshelf page.
- **Bookshelf preview (PRs #100, #103).** Visitors who aren't logged in see up to **3 Available books** under the hero; each links to `/bookshelf?book=<id>`. Logged-in members see **Your activity** instead, with **Notifications** and **Conversations** buttons and their counts, only while there is something new (`renderMemberNav` in `src/login.ts`).

- **Two-tier shelf.** Owners list a book as **Pass Along** (a permanent handoff with no return date) or **Lend · 30 Days** (a loan, bookmarks-only care, renewable if nobody is waiting).
- **Join the circle.** Members get an ID like `BC-PRIY-001` by email (sent by the mail helper from the circle Gmail since PR #131, with a copy to the circle inbox). The success screen has a **Log in with this ID →** button that opens the login screen with the new ID and email filled in. If no welcome email went out (switched off or failed), it says "Copy your Member ID now and keep it safe: you'll need it with your email to log in." instead of "check your inbox" (PR #67).
- **Member login (since PR #28).** Members **Log in** with their Member ID and the email they joined with. There is no password: the site checks the email against the ID, then records a session for this browser that lasts **30 days** (or until **Log out**). Any form that checks an ID and email also logs the member in. The login screen reminds people to Log out on a shared computer.
- **Logged in vs logged out (PRs #29–#31, #33–#35, #46).**
  - The `body.is-member` class hides everything marked `guest-only` (Join the Circle, Log in) and shows everything marked `member-only` (My page, Log out).
  - **Header buttons (PRs #46, #99, #100):** visitors see **Log in**, **Contact us** and **EN / 日本語**; members see **My page** (with a count of new notifications and unread conversations), **Bookshelf** and **Log out**. For members the language switch moves into the footer and **Contact us** is in the footer and on My page (PR #100). On phones (under 640 px) the buttons are round icons with translated `aria-label`s, and Log in / My page stay visible (PR #92). The buttons are wired by a click listener on `data-nav` (`contact`, `logout`).
  - **Adding a book, requesting, joining a waitlist, messaging an owner and starring a book need a login.** **Log out** also empties the Join, Log in, Request and Add Book forms, so the next person on the browser starts fresh (PR #77). While logged out these buttons look locked (lock icon, "Log in to use this" / "Log in to add a book" tip). Tapping one opens a small popup with a **Log in** button; after logging in, the action carries on.
  - **Signed-in identity is read-only (PR #116).** In the Request / Waitlist, Add Book and Contact forms, a logged-in member's name, Member ID and email are filled in and locked, and the site sends the logged-in identity, not what's in the fields (`prefillMemberFields` in `src/login.ts`). To change their email a member uses **Contact us** ("Need help with your account details?" under their name on My page).
  - **No login bar any more:** the fixed "Already a member? Log in…" bar at the bottom was removed in PR #93; the hero's "Already a member? Log in" link and the locked buttons remain.
  - **Join pop-up (PR #44):** once a visitor who isn't logged in scrolls past the first screen, a dark card pops up at the lower right: "Your next English book is closer than you think." with **Join the Circle** and **Browse Shelf**. On phones it is smaller and hides the description (PR #110), and it keeps clear of the footer links. Its × closes it for the rest of the visit (`sessionStorage` key `bc_join_popup_closed`); members never see it. Logic: `renderJoinPopup` in `src/join.ts`.
- **My page (`/my-page`, four tabs on one row: Notifications, My books, Requests, Conversations; PRs #81, #99).** It is its own page now, with the member's name and Member ID at the top right and a "Need help with your account details? **Contact us**" line. My books and Requests show a small grey count of their books, Notifications and Conversations a red count of new items. My books and Requests show **6 books a page with page numbers** (numbers appear only above 6 books), with **two cards per row** on computers. Favourites are on the Bookshelf (PR #81).
  - **Notifications:** every notification, newest first, with "({n} in all, newest first)": requests and waitlist joins for your books, and updates on books you asked for. Each one's first line is a bold header; **Progress →** is a button (PR #81). New items get a "New" label and a count on the header button; what counts as seen is kept in the browser (`localStorage` key `bc_notif_seen_v1`).
    - A request for your book has a **Message {name}** button (PR #81). It opens the conversation of **that exact request** (PR #119), empty until someone writes, so the owner can write first. The button is compact, the same size as on My request cards (PR #118). The owner's first message records a *contacted* step ("✓ Messaged" in the progress) and a follow-up "Did you hand over … ?" appears with **Mark as handed over** and **Request fell through**. Waitlist entries show the member's name and handoff choice, never an email.
    - Books you asked for: your request, then what happened to **that** request, from its own round in the book's history (`roundSteps`, PR #121): "handed over", "was marked as returned" (Lend, kept alongside "handed over") or "available again". A request that fell through never shows a later handover to another member. If you were only on the **waitlist**, you see "available again" with a **Request now** button (first come, first served), or "another member requested it first"; you don't see a handover to someone else. **Progress →** opens the Requests tab at that book, highlighted.
  - **My books:** each of your books (or Pass Along books you hold), books that need you first (asked for, then lent out, then Available, newest first in each group), with its progress timeline, "Waitlist: N", who requested it with **Message {name}** beside it (not on your own request), and **Mark as handed over**, **Request fell through** or **Mark as returned**; buttons keep their natural width and the same height (PR #81). After a return or pass-along the timeline simply starts again at "Listed · just now" (the "listed again" note was removed, PR #81). While a book is **Available** it can be **deleted**, after a second "Yes, delete" tap. **Manage in My page** on a shelf card opens the page holding that book and scrolls to it. Cards are collapsible; an incoming request card, when expanded, shows the book details, when it was requested, the handoff choice and the progress (PR #117).
  - **Pass Along moves to its reader (PRs #71, #103, #105).** When the owner marks a Pass Along book handed over, the book records which request it went to (`book_contacts.handoverRequestId`). The reader's site then claims it (`claimHandedToMe` in `src/myrequests.ts`): the private owner record names the reader and gets a `holderSince` server time, the book's display name changes, and it leaves the giver's My books and appears in the reader's, with **I've finished: pass it to the next reader**. Claims are tracked per request and member; temporary errors are retried a few times, and again when the browser comes back online (PR #105). Only that reader can claim it or relist it (rules, PR #103).
  - **Requests:** every book you requested or are waiting for, with its timeline and what's happening now ("Waiting for {owner} to arrange the handoff", "Handed over to you", "You're on the waitlist", "This request has ended"). A waitlist card shows only that you're waiting, without the book's status or someone else's progress (PR #76), plus "Another copy of this book is available on the shelf. Please check the shelf." when another member's copy is Available (PR #79). An ended request offers **Request again** (Available) or **Join waitlist** (taken) (PR #72); its line says "Your request fell through. The book is available again, so you can request it again **here**." (or "…join the waitlist here.") and the buttons open the form on My page instead of sending you to the bookshelf (PR #128); after **Request again** the page opens the newest request and its own new conversation, while the older chat keeps its history (PR #119). **Message owner / Conversation →** opens the request's conversation in Conversations. A Lend book with you has **I've returned it**, which sends that as a message in the chat (the owner then marks it returned; PR #70, chat since #81). **Cancel request** (second tap to confirm) until the book is handed over: the book goes back to Available with a *cancelled* step, and the owner sees it on My page (no email), and the waitlist gets "available again" from the mail helper (PR #121). **Leave waitlist** takes you off a waitlist; an ended request can be removed from the list. While a book's history is still loading, a card says "Checking the latest status…" with **no tag** instead of guessing (PRs #121, #124); a failed history read is not taken as "nothing happened" but tried again on the next render and by itself after 2, 4 and 6 seconds (PR #124), and the requester's page watches the history live while a request or waitlist entry is open (when that listener stops, the history is read again next time). Line 2 of a card never shows a time (PR #128): "You returned it. Thanks for reading!", "Passed along to you.", "Cancelled" (also when only the book's history shows the cancel, matching the owner's card), "This request fell through.", "Removed: this book is no longer on the shelf." The tab also lists **incoming requests** ("Incoming request from {name}") for books you hold, each saying where it stands (Requested, Handed over, Returned, Passed along); one that ended without a handover says **Fell through** (the book was put back), **Cancelled** (the requester cancelled) or **Removed** (the book was deleted) (PR #127). A finished round is tagged **Completed**, one that ended without a handover **Ended** (PR #121), and one still waiting for the owner, or a Lend book still with the reader, **In progress** (PR #124). Requests made to you stay there after a Pass Along book moves on to its reader (PR #122); only a request made to you while you hold the book counts as live or offers a new conversation.
  - **Conversations (PR #81):** an inbox of chats, one per **request**, between the member who asked and the book's owner; either may write first. The list shows each chat's book, who it's with, the last message, the time, a gold dot for unread, and a label for where the round stands (**Requested, On waitlist, Borrowed, Passed along, Returned, Passed on, Ended**, and **Left waitlist** once the member left, PR #121). Opening one shows **← All conversations** above a framed panel: the book and who it's with, the request's progress steps (Listed → Requested → Handed over → Returned / Passed along, PR #124), then the messages with the round's steps between them ("{name} requested this book", "Handed over to {name}", "{name} returned the book", …, taken from the book's history, nothing saved for them), then the reply box. The member's box has **The status looks wrong?** (it starts a message about the status, tagged "About the status"); **I've returned it** messages are tagged "Returned" and show "Waiting for {owner} to mark it as returned"; the owner gets a **Mark as returned** button in that message, and afterwards it says "✓ Marked as returned · {time}" (PR #124). A step such as "{name} returned the book" no longer shows above the message that asked for it when the phone's and server's clocks differ. Chats are never deleted. Only the two of them can read a chat, not the organizer. Messages send no email at once, but the mail helper sends **one daily email at 19:00 (Japan time)** to each member with unread messages from the last day: book titles and who wrote, never the text or a Member ID (switch `helper_chat_digest`, PR #85). Code: `src/chat.ts`.
- **Book progress.** Every book has a timeline: **Listed → Requested → Handed over → Returned** (Lend) or **Passed along** (Pass Along); after the last step the next request starts a new round, and a cancelled request takes the book back to Listed. It is shown only on My page (and in its Progress window), not on the public cards. Logic: `src/progress.ts`; one member's round (`roundSteps`, `myRoundProgress`) in `src/history.ts`.
- **Shelf (`/bookshelf`, PR #99).** Its own page, with **+ Add Book** at the top. It updates live, 6 books a page with page numbers (‹ 1 2 3 … 17 ›) and "Books 7–12 of 100"; changing a filter goes back to page 1, and a shared link opens the page holding that book. **Filters (PR #81), two rows:**
  - **Row 1, logged-in members only:** **My books** and **★ Favourites**, each a toggle (tap again for every book). Favourites are the books starred with the ☆ on a card (stored per member in `favorites`). Log out clears them.
  - **Row 2, everyone:** search (title, author, owner or city; about 22rem wide on computers), then **All · Pass along · Lend · 30d · Book status ▾**. Pass along / Lend are toggles; **All** also clears row 1. They combine with row 1, e.g. My books + Pass along. On phones row 1 splits the width, search takes its own row, and the chips scroll sideways if needed ("Lend · 30d" shows as "Lend").
  - The empty shelf says why: "No favourites yet…", "None of your favourites match these filters.", "You haven't listed any books yet.", "None of your books match these filters.", "No books match these filters.", or "No books on the shelf yet…" only when it really is empty; the page numbers disappear with it.
  - A logged-in member's own books show a gold **My book** badge and a **Manage in My page** button instead of Request / Waitlist; other books show a ☆, and **Message owner** once the member has requested or is waiting for the book. A member can't request or waitlist their own book: if a visitor starts one and then logs in as its owner, they're taken to My books; the form and the rules refuse it too ("You can't request or join the waitlist for your own book.", PR #102).
  - **Passed-along books are dimmed (PR #84).** A Pass Along book that is Borrowed and isn't yours shows faded, with a note instead of Waitlist / share / Message owner. The reader who has it sees "With you. When you've finished, pass it on from My page." The organizer's test books are saved as "[TEST] Title" but the site hides that prefix everywhere, so covers are found by the real title.
- **Book covers.** Each card looks up a cover on **Open Library** by main title and cleaned first author, and only uses a result whose title and author match. Covers are remembered in the visitor's browser (`localStorage` key `bc_covers_v2`); books without a cover are retried every 3 days, and an unreachable Open Library is retried after an hour. Without a cover, the card shows a block in the tier colour (indigo for Pass Along, terracotta for Lend). The footer credits Open Library.
- **Request / Waitlist.** A logged-in member requests an Available book or joins the waitlist for one that's taken. The box shows **Request Logged · ✓ Request sent for "…"** (or "You're on the waitlist for …") as soon as it's saved, with "The owner will message you in Conversations on My page to arrange the handover. You can message them there too." The owner gets an alert email from the **mail helper** (circle Gmail; Reply-To is the requester; since PR #82 it also says they can message the requester in Conversations) and sees it on My page. The requester gets **no email** (their copy was removed, PR #81). If another member requested the same book a moment earlier, the site says so and the member can join the waitlist instead. Joining a waitlist while another member's copy of the same book is Available shows "Another copy of this book is available on the shelf. Please check the shelf." at the top of the form (PR #79); joining is still possible. Instead of postage notes inside the form, a **Mail & Handoff Across Japan** link opens the guide, and closing it brings back the form with its choices (PR #91). The form's pledge checkbox covers the four Book Lovers' Pledge points (PR #90).
- **One request or waitlist entry at a time (PRs #65, #68).** After asking, the member's own card shows a disabled **✓ Requested** (their live request), **✓ With you** (handed over to them) or **✓ On waitlist**, and the form refuses a second request or waitlist entry for the same book. Everyone else still sees **Waitlist →**. A waitlist "round" ends once the book has been Available again (returned, passed along, fell through or cancelled); if it's then taken again, **Waitlist →** comes back. While the book is only handed over, the member stays on the waitlist. Logic: `myRequestOn` and `onWaitlistFor` in `src/myrequests.ts`. The rules also enforce one waitlist entry per member per round (`waitlist_marks/{bookId}_{memberId}`, PR #74) and refuse a second request for a book that was just requested. Members arrange the handoff in **Conversations** on My page or by email. They can meet for free at a station they both agree on or use nationwide Japan Post delivery with the receiver covering postage. The **Mail & Handoff guide** and the Request and Waitlist form show the same prices (Click Post ¥185, Smart Letter ¥210, Letter Pack Light ¥430). The sender pays upfront and the receiver reimburses them by PayPay or bank transfer. Only for Click Post can the receiver instead pay online and send the PDF label for the sender to print and attach (PR #90).
- **Available again.** When a book goes back to Available (returned, passed along, a request fell through or was cancelled), it gets an `availableAt` time (a new waitlist round starts), and everyone on its waitlist gets an email from the mail helper and a **Request now** button on My page.
- **One listing per member per book; second copies welcome (PRs #78, #79).** Add Book refuses a book the same member already lists ("You've already listed "…" on the shelf, so it can't be added again."). Another member's copy of the same book is fine. "Same book" means the same main title (before a subtitle, without "The / A / An", case, accents, punctuation or `[TEST]`) and a shared author name of 2+ letters (title alone if an author is blank); not "title contains", so "It" doesn't match "It Ends with Us". Code: `src/bookMatch.ts`; checked in the browser only.
- **Report status was folded into the chat (PR #81).** There is no Report status form any more: a member writes to the owner in Conversations, with **The status looks wrong?** for status problems. The organizer no longer sees these (chats are private); the admin page still reads the older status messages (`reports`) and their follow-up tools, but the member site no longer creates them.
- **Share a book.** Every book card has a share icon that **copies the book's link** (`https://book-and-chai.web.app/bookshelf?book=<id>`; older `/?book=<id>` links still work) and shows "Link copied". Shared links show a preview picture (`public/og-image.png`, 1200 × 630, with `og:image`, `og:image:secure_url`, `og:image:type` and `twitter:card` = `summary_large_image`; PRs #86, #88; its editable source is `design/og-image.html`). After adding a book, the member also gets a share panel with **Copy link** and, where the browser supports it (most phones, Safari), a **Share…** button for the device's share sheet. The link opens the shelf at the page holding that book, scrolls to it, highlights it in gold and shows a "Join the Circle" note.
- **Activity times on each card.** For example, "Added 3 days ago · Requested 2 hours ago". Times use the server's clock and refresh every minute.
- **Contact.** **Contact us** (header for visitors, footer, My page, and the FAQ's "Still have a question?" box) opens the contact form. Since PR #131 the **mail helper** sends it from the circle Gmail to the circle inbox, with Reply-To set to the sender (PR #66) and the Member ID when a logged-in member sends it (PR #116). A **logged-in member** also gets a **copy of their message** in their language, at the address they log in with (PR #107). **Visitors who aren't logged in get no copy** ("We'll reply to the email address you gave."), so nobody can use the form to email someone else's address. It has **daily limits**: 3 messages per browser sign-in and 20 per site (Japan time); past that, the sender is asked to try again tomorrow or email the circle, and the message stays in the form. If the send fails or the **Contact form** switch is off, they're asked to email the circle instead of seeing "Message Sent". Error messages include a "Contact us →" link that opens it already filled in. The footer also shows the circle email and Instagram.
- **FAQ.** Six questions (cost, who can join, borrowing, Pass Along vs Lend, extending a loan, mailing), in English and Japanese. On phones the "Still have a question?" card comes after the last question (PR #108).
- **Wording.** Log in, Log out, My page and Join the Circle are spelled the same everywhere (PR #33).

## 2. Tech stack

| Layer | What | Where in the code |
|---|---|---|
| Build | Vite 5 + TypeScript 5 + Tailwind 3 (PostCSS) | `package.json`, `vite.config.ts` (`base: /`, two pages: `index.html`, `admin.html`; `--mode staging` builds the test site and adds its markers) |
| Member site | Plain TypeScript, no framework | `index.html`; `src/main.ts` is only the entry point (wires the handlers `index.html` calls by name and starts the page). Since PR #59 each feature has its own module in `src/` (forms: `join.ts`, `addbook.ts`, `requests.ts`, `status.ts`, `contact.ts`; My page: `mypage.ts`, `myrequests.ts`, `notifications.ts`, `history.ts`, `chat.ts` (Conversations, PR #81); `bookMatch.ts` (same-book check, PR #78); shelf: `shelf.ts`, `covers.ts`, `favorites.ts`, `share.ts`, `video.ts`; pages: `siteRoutes.ts` (`/`, `/bookshelf`, `/my-page`, PR #99); plus `config.ts`, `state.ts`, `firebase.ts`, `i18n.ts`, `member.ts`, `login.ts`, `mail.ts`, `progress.ts`, `util.ts`, `ui.ts`; the README has the full table). `src/style.css` holds the colour tokens in `:root` |
| Static files | Favicon, link-preview image, background illustration, the email logo, the intro videos and the four tutorial videos | `public/favicon.svg`, `public/og-image.png`, `public/hero-books-background.jpg`, `public/email-logo.png` (the header wordmark as an image, 489 × 108, shown at 196 × 43 in emails, PR #129), `public/video/` |
| Book covers | Open Library search and covers APIs (no key) | `findCoverId`, `loadCovers` in `src/covers.ts` |
| Video | Hosted MP4 with `<video>`, or YouTube (privacy-enhanced `youtube-nocookie.com`) once an ID is set | `renderVideo`, `LOCAL_VIDEOS`, `VIDEO_IDS` in `src/video.ts` |
| Admin page | Plain TypeScript. Since PR #87 `src/admin.ts` is a short entry file and the rest is in `src/admin/`: `context.ts` (Firebase, data store, helpers), `listeners.ts` (live listeners), `housekeeping.ts`, `records.ts` (inactive / orphaned / follow-up checks), `kpis.ts` (summary cards), `table.ts` (tabs, search, tables, CSV), `reports.ts` (follow-ups, status fixes), `actions.ts` (edit, delete, undo), `testTools.ts` (test users, test books, clear test database) | `admin.html`, `src/admin.ts`, `src/admin/`, `src/adminEmailSwitches.ts`, `src/admin.css` |
| Database & sign-in | Firebase 11: Firestore + Auth | Member site signs visitors in **anonymously**; a member **login** is a `member_sessions/{uid}` record on top of that (no Firebase password accounts). Admin page uses **Google sign-in** in a separate Firebase app (`"admin-production"` or `"admin-test"`), so the two pages never sign each other out; the Email switches panel opens a third one (`"admin-switches-<other site>"`) for the other project's column |
| Two sites (PR #60) | Production and test are separate Firebase projects with their own databases, built from the same code | `src/environments.ts` (both projects' public web settings, `SITE_ENV`, `SITE_URLS`), `.env.staging` (test build), `.firebaserc` aliases `prod` / `test` |
| Emails | The **mail helper** sends **every** email since PR #131 (EmailJS and `@emailjs/browser` were removed). **Five email switches (PR #85)** | The site asks the mail helper (`callMailHelper` in `src/mail.ts`) for: the **welcome** email on join (`welcome`), the **Contact form** to the circle inbox and the member's copy (`contact`), the owner's **request / waitlist alert** (`request`), **"available again"** to a waitlist (`available`, and `cancelled` after a requester's cancel since PR #121). The mail helper also sends the **daily Conversations digest** by itself. Removed in PR #81: the requester's copy, the owner's cancellation notice, the Add Book note and the Status note (all shown on My page or in Conversations). No email except the welcome email contains a Member ID. **One design for all emails (PRs #129–#131):** the site logo (`email-logo.png`), a heading, an intro, a saffron box of small uppercase labels with values, a divider and a footer note, in the Midnight & Saffron colours (`emailShell`, `emailHtml`, `welcomeHtml` in `mail-helper/Code.js`); every value is HTML-escaped. Every send is checked against its **email switch** first (see section 5) |
| Mail helper (PR #49) | A Google Apps Script web app run as the circle Gmail (free, about 100 emails a day) | `mail-helper/Code.js`, `mail-helper/appsscript.json`, `mail-helper/README.md` (setup). Called by `callMailHelper` in `src/mail.ts` with the member's Firebase ID token (with `keepalive`, PR #63); a server error is retried once after a second (PR #105). It serves **both** sites (PR #66): `CONFIG.PROJECTS` lists `book-and-chai` and `book-and-chai-test`, each call uses the project in the caller's sign-in and test emails' subjects start with `[TEST] `; any other project is refused. It checks the caller's `member_sessions` (or, for `welcome` and `contact`, just that the sign-in token is real, since the caller may not be a logged-in member), reads Firestore as the project owner, and only sends: the **welcome** email to the address whose SHA-256 is in a `member_directory` entry created in the last 15 minutes, once per Member ID, BCC the circle inbox (`welcome`, PR #131); the **Contact form** to the circle inbox and a copy only to a logged-in member's own address, within the daily limits `CONFIG.CONTACT_PER_SENDER` (3) and `CONFIG.CONTACT_PER_DAY` (20), counted in the script's properties (`contact`, PR #131); Gmail's remaining daily allowance for the organizer (`quota`, admin token only, PR #132); the owner alert for the caller's own request from the last 15 minutes (`request`), "available again" for a book the caller owns that just became Available (`available`), and "available again" after the organizer's status fix (`available_admin`, admin token only). and "available again" after the caller cancelled their own live request (`cancelled`, PR #121; same switch, no email to the owner). **Every email is counted (PR #132):** `sendMail` adds to `email_counts/{yyyyMMdd}` (Japan time) in that site's database, with atomic Firestore increments (`documents:commit` field transforms); a failed count never stops an email. Each email is reserved once in `mail_log`; the reservation is released if the send fails, so a retry can send it, and waitlist emails are tracked **per recipient**, so a retry skips anyone already emailed (PR #105). **Daily jobs (PRs #85, #89)**, set up once with `setupDailyJobs()`: `dailyChatDigest` at 19:00 JST (switch `helper_chat_digest`) and `dailyBackup` at 03:00 JST, which saves the **production** database (all collections except `member_sessions` and `mail_log`) as JSON in the circle Drive folder "Book & Chai — Database backups" and keeps 14 days. Scopes include `drive.file` (via the Drive web API, no full Drive access) and `script.scriptapp`. **A change to `Code.js` takes effect only once it's pasted into Apps Script and deployed as a new version** |
| Hosting | **Firebase Hosting** (PR #60): `book-and-chai.web.app` (production, deployed by GitHub Actions on every merge to `main`) and `book-and-chai-test.web.app` (test, `npm run deploy:test`). GitHub Pages only serves `redirect/`, which sends the old address to production | `firebase.json` (`hosting`: `dist`, rewrites `/my-page` and `/bookshelf` to `index.html`, no-cache HTML, long-cached `assets/`), `.github/workflows/deploy.yml`, `.github/workflows/pages.yml` + `redirect/` (PR #122) |
| Tests | Vitest + jsdom for the member site and admin page (and the mail helper against fake Apps Script and Firestore); `@firebase/rules-unit-testing` with the Firestore emulator for the rules, also run in CI (PR #85) | `tests/`, `rules-tests/`, `vitest.config.ts`, `.github/workflows/test.yml` |
| Database rules | `firestore.rules`, the same file for both projects, published with the Firebase CLI (`npm run deploy:rules`) | `firebase.json`, `.firebaserc` |
| Email hashing | SHA-256 of the lowercased, trimmed email | `src/emailKey.ts`, mirrored in the rules with `hashing.sha256` |

## 3. Configuration

All settings are `VITE_*` build variables. Locally they live in `.env` (copy from
`.env.example`). For the production deploy they are GitHub **Actions variables** (Settings → Secrets
and variables → Actions → Variables) that the deploy workflow passes to the build.

The **test site** is built with `--mode staging`, which loads `.env.staging` on top of `.env`
(committed; nothing secret in it): `VITE_SITE_ENV=test` switches the site to the test project
(its web settings are in `src/environments.ts`). The mail helper URL comes from `.env`, the
same as production (the helper reads the test database for test-site calls, PR #66), but every
email starts **off** on the test site (Email switches).

The deploy workflow also needs the Actions **secret** `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI`
(made by `firebase init hosting:github`: a service account of `book-and-chai` that can only manage
Hosting). Without it the production deploy step is skipped.

| Variable | Used for |
|---|---|
| `VITE_APP_ID` | Firestore data root (`book-and-chai-japan`) |
| `VITE_FIREBASE_*` (API key, auth domain, project ID, storage bucket, sender ID, app ID, measurement ID) | Firebase connection |
| `VITE_SITE_ENV` | `test` in `.env.staging` only: use the test project. Unset = production |
| `VITE_CIRCLE_EMAIL` | Fallback contact address. The admin's **Test users** also build their `+readerN` Gmail aliases from it (it must be a Gmail address) |
| `VITE_ADMIN_EMAIL` | Organizer address shown on the admin page |
| `VITE_MAIL_HELPER_URL` | The mail helper's web-app URL (set as a GitHub Actions variable). Without it, no email goes out (welcome, Contact form, owner alerts, "available again"); everything still shows on My page |

Formspree was removed in PR #66, with its two variables (`VITE_FORMSPREE_ENDPOINT`,
`VITE_ENABLE_FORMSPREE_OTHER_FORMS`); the matching GitHub Actions variables can be deleted.
EmailJS was removed in PR #131, with its four variables (`VITE_EMAILJS_PUBLIC_KEY`, `_SERVICE_ID`,
`_TEMPLATE_ID`, `_REQUEST_TEMPLATE_ID`); their GitHub Actions variables were deleted on 11 Dec.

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
| `books/{bookId}` | Shelf listings: title, author, tier, genre, city, owner (**display name only**), status, coverBg (still saved, no longer used for display), note, createdAt, `lastEvent`, `lastEventAt`, `availableAt` (server time it last became Available: a new waitlist round, PR #74); test books also `isTest: true` | **Anyone** | Create: a logged-in member, starting Available, in one batch with its `book_contacts` record; the organizer only for marked test books (`test-…` ID, `[TEST] ` title, `isTest`). Update: status, activity stamp and (Pass Along handover) holder name, along valid moves; the activity stamp only changes with a real status move and must name it. **Lend** (`lendMoveAllowed`) and, since PR #103, **Pass Along** (`passAlongMoveAllowed`) are each checked: moving to Requested needs the member's new request in the same batch, linked through `book_request_links` (PR #104); back to Available needs the owner or the requester's cancel (`request_cancels`); Requested → Borrowed only by the owner, recording a new `handoverRequestId`; a Pass Along Borrowed → Available only by the reader it was handed to. Delete: admin, or the owner while Available (with its contacts, history and a log entry) |
| `books/{bookId}/events/{id}` | The book's history: `type` and `at` only, no personal details | **Anyone** | A logged-in member, in the same batch as the book change it records; a `checkin` with its status report and a `waitlisted` step with the member's own waitlist request (each under the same ID); `cancelled` with a cancel. `contacted` and `confirmed` only by the owner. The organizer may add steps to test books. Delete: admin, or with the book |
| `book_contacts/{bookId}` | **Private** owner details: `ownerMemberId`, `ownerEmail`, `updatedAt`, `holderSince` (server time the current holder got a Pass Along book, PR #103), and `handoverRequestId` (the live request the book was handed over to, PR #71; also set by the organizer's fix to Borrowed, PR #76) | **Only that book's owner** and the admin (PR #49). The rules still use it to know who owns a book | Created with the book, naming yourself (a Pass Along book also with `holderSince`). The owner records `handoverRequestId` at handover (checked against the live request). Only the reader named by it can then claim the book (owner record → the reader, new `holderSince`, PRs #71, #103) |
| `book_request_links/{bookId}` | `requestId` only: which request moved the book to Requested (PR #104) | Rules only | A logged-in member, in the same batch as their new Request and the book going Available → Requested; delete: admin |
| `member_sessions/{uid}` | A login: `memberId`, `email`, `verifiedAt` | That visitor and the admin | That visitor, only with a matching ID + email; deleted on Log out |
| `members/{memberId}` | Full member record (name, email, phone, city, vouch, book idea, welcome-email flags; older records may still have `formspreeLogged`). Admin-made **test users** are `BC-TEST-nnn`, named "[TEST] Test Reader n", with `isTest: true`, phone `0000000000` and city `Japan` (PRs #111–#115) | Admin | Create: anyone signed in (ID must match), or the admin. Change/delete: admin |
| `member_directory/{memberId}` | `memberId`, `name`, `emailHash`, `createdAt`, used to verify IDs | Anyone signed in, one ID at a time | Create only; admin for changes |
| `member_emails/{sha256(email)}` | `createdAt`. One membership per email | Admin | Create only (an existing email makes the create fail) |
| `meta/circle_stats` | `memberCount`, `updatedAt`, `bumpedAt` | Anyone signed in | +1 only, server-time stamped, at most once every 3 s |
| `meta/test_user_counter` | `last`: the last test-user number given out, so a removed test user's ID is never reused (PR #112) | Admin | Admin |
| `meta/email_switches` | One `true` / `false` per email switch: `join_welcome`, `helper_request`, `helper_available`, `helper_chat_digest` (PR #85), `contact` (saved values for the four emails removed in PR #81 are ignored), `updatedAt`, `updatedBy` | Anyone signed in (the site watches it live from sign-in) | Admin only, and only those keys (the rule still accepts the old `fs_*` names) |
| `requests/{id}` | The full request / waitlist record: requester's Member ID, email and name, handoff, station, type, `createdAt` (device time), `requestedAt` (server time), `cancelledAt`. Never the owner's email or ID (PR #49) | Admin and the requester | The requester, with their own session's ID and email, in one batch with `owner_requests/{id}` (and, for a Request, the book moving to Requested, `book_request_links/{bookId}` naming this request, and `request_contacts/{id}`). **Never for a book the requester owns** (PR #102). The requester may set `cancelledAt` once |
| `owner_requests/{id}` | What the owner sees: book, type, requester's **name**, handoff, station, times, `cancelledAt`, and `ownerKey` (SHA-256 of the lowercased Member ID of the holder the request was made to, PR #122). No email or Member ID | The book's current owner / holder, the member whose `ownerKey` it carries (so a Pass Along holder keeps the requests made to them after the book moves on), and the admin | Copied from the new request in the same batch; marked cancelled with it; stamped once with `ownerKey` by the holder it was made to (they hold the book, and for Pass Along it came after their `holderSince`) |
| `request_contacts/{id}` | The requester's email, for a Request only (never a waitlist) | The owner, one at a time, **only while it's the book's live request** (book Requested, `lastEventAt` = this request's time); admin | Written with the request |
| `request_cancels/{bookId}` | The last cancel of a book's live request: request ID, requester's name, time | Admin (the rules and the mail helper use it) | The requester, in the same batch that cancels the request and puts the book back to Available |
| `confirmations/{id}` | Status changes (and older status reports): who sent them (Member ID, email), `followUpRequired`, `followUpNote`, `followUpResolved`, and any borrower email | **Admin only** (PR #49) | A logged-in member with their own ID and email; a borrower email only by the book's owner |
| `checkin_notes/{id}` | *(archived, older records only since PR #81)* A copy of a status report: book and note, never who sent it | **Admin only** (PR #104; owners no longer read them) | With its `confirmations` record (same ID, same batch) |
| `my_reports/{id}` | *(older records only since PR #81)* The sender's own link to their status message: `bookId`, `bookTitle`, `memberId`, `note`, `at` (PR #68) | That member and the admin | That member, with its `confirmations` record (same ID, same batch); a message is required |
| `reports/{id}` | *(older records only since PR #81; the admin page still shows them)* The status message conversation: `bookId`, `bookTitle`, `state` (`open` / `resolved`), `messages` (`from`: member / owner / admin, `text` up to 1000 characters, `at`), `createdAt`, `updatedAt`, `seenByOwnerAt`, `seenByAdminAt`, `resolvedAt`, `resolvedBy`, `fixedStatus`. **No Member ID** (PR #68) | The member who sent it (one at a time, via `my_reports`) and the admin; **the book's owner no longer has access** (PR #104). Only the admin can list them | Created with `my_reports/{id}` (same ID). While open, the member may append messages of their own (never edit) and mark it fixed; the admin may do anything |
| `favorites/{memberId}_{bookId}` | A member's starred book (`memberId`, `bookId`, `createdAt`) | That member and the admin | That member (create / delete) |
| `chats/{requestId}` | A conversation (PR #81), one per request: `bookId`, `bookTitle`, `memberName` (the requester's name, **never a Member ID**), `ownerKey` (SHA-256 of the owner's lowercased Member ID, stamped once by the owner so a Pass Along chat stays with them after the book moves on; replaced `ownerMemberId` in PR #85 so the requester never sees the owner's ID), `messages` (`from`: member / owner, `text` up to 1000 characters, `at`, optional `kind`: `status` / `returned`; up to 300), `createdAt`, `lastAt`, `lastFrom`, `memberSeenAt`, `ownerSeenAt` | The member who made that request (checked through `requests/{chatId}`) and the owner: the stamped `ownerKey`, or, before it's stamped, whoever held the book when the request was made (for Pass Along, `requestedAt` ≥ `holderSince`, PR #103). Owners list their chats with `ownerKey ==`. **Not the admin** (except on the test project, below) | Created by either of them with the first message. Messages are only appended, each by its sender; each side stamps its own "seen" time; the owner stamps `ownerKey` once. Admin may delete |
| `waitlist_marks/{bookId}_{memberId}` | A member's waitlist entry for the current round (`requestId`, `at`, PR #74) | Rules only | With the member's waitlist request; replaced only once the round is over or they left |
| `report_marks/{bookId}_{memberId}` | *(older)* A member's open status message for a book (PR #74) | Rules only | With the status message |
| `email_counts/{yyyyMMdd}` | Emails sent that day (Japan time) by the mail helper on this site (PR #132): `emails`, `recipients` (To + Cc + Bcc, what Gmail's daily quota counts; a welcome email is 2) and `kinds.{welcome, contact, contact_copy, request, waitlist, available, chat_digest, other}`, `updatedAt` | **Admin only** | Only the mail helper (as the project owner); nobody from a browser |
| `mail_log` | What the mail helper has sent (or is sending), so each email goes once; waitlist emails and digests have one entry per recipient (PR #105) | Nobody from the site (only the mail helper) | The mail helper; it deletes its own reservation when a send fails |
| `deletions/{id}` | Log of deleted books and members (`kind: "member"`), with a `snapshot` of what was deleted so the admin can **Undo** (PR #75; `restoredAt` once undone); owner deletions are `{bookId}_owner` with `deletedVia: "My page"` and `deletedAtServer` (server time) | Admin | Admin; a logged-in owner deleting their own book |

**Test project only:** the organizer may read and delete **everything** under the data root (`{document=**}`), for the admin's **Clear test database** (PR #82). The rule checks the login's project (`request.auth.token.aud == 'book-and-chai-test'`), so it never applies to production.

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
4. **Send the welcome email** through the mail helper (`callMailHelper("welcome", { memberId, email })`, PR #131) only after the ID is active, and only if the `join_welcome` switch is on. If the helper refuses or can't be reached, the record gets `welcomeEmailError: "Mail helper: <error>"`; if the switch is off, the record gets `welcomeEmailError: "Turned off in admin (Email switches)"` and the admin page shows **Email off**.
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
Needs a login. Checks the member ID and email, then refuses a book this member already lists
(`findCopies` + `ownsBook`, PRs #78, #79). Saves in **one batch**: the book (status Available,
`lastEvent: listed`, owner display name only), its `book_contacts` record and a `listed` history
step. Shows success only after the save, then the share panel. No email (the Add Book note was
removed, PR #81).

### Share from a card (`shareBookFromCard`)
Copies `?book=<id>` to the clipboard (with a fallback for older browsers) and shows
"Link copied". It never opens the system share sheet.

### Request / Waitlist (`submitBookRequest`)
Needs a login. Uses the logged-in identity (PR #116) and refuses the member's own book
(`ownsBook`, PR #102). Then saves in **one batch** (PR #49):
`requests/{id}` (full record), `owner_requests/{id}` (the owner's view) and, for a
**Request**, `request_contacts/{id}` (the requester's email) and `book_request_links/{bookId}`
(PR #104) with the book moving to Requested and a `requested` history step; for a **waitlist**, a `waitlisted` step under
the same ID (the book itself doesn't change). If the rules refuse a Request because
another member requested the book a moment earlier (`bookWasTaken`), the form says so
and nothing is sent. A member who already has a live request or an open waitlist entry for the
book is refused before anything is saved (PR #65); a waitlist join also writes
`waitlist_marks/{bookId}_{memberId}`, which the rules use to allow one entry per round (PR #74).
Once saved, the box shows "Request sent for …" at once; in the background the site asks the mail
helper to alert the owner (`callMailHelper("request", …)`, switch `helper_request`). The requester
gets no email (PR #81).

### Conversations (`src/chat.ts`, PR #81)
`chats/{requestId}`: the member's **Message owner** (shelf or Requests card) opens the chat of
their newest request for the book (`myChatIdFor`, PR #119); the owner's **Message {name}** (My books or
Notifications) opens the chat of that exact request (`openOwnerChat`). The first message from either side creates the chat
(`sendChatMessage`); later ones are `arrayUnion` appends with `lastAt` / `lastFrom` at server
time. The member's own chats are found by one document listener per own request (the chat holds no
Member ID); the owner's by a query on `ownerKey ==` (their hashed Member ID) for chats they stamped, plus
the chats of requests for books they hold (PR #85). Opening a chat stamps the reader's "seen" time; unread chats count in the header and on
the tab. The owner's first message on the book's live request also writes a `contacted` step, so
"Did you hand it over?" follows (`noteContacted`). **I've returned it** is a chat message with
`kind: "returned"` (`tellOwnerReturned`). The steps between the messages come from the book's
history (`chatEvents` → `roundSteps`), and the list's label from the latest of them.

### My page buttons (`onMyPageAction`, `applyStatusChange`)
Status changes happen only on **My page**, through
`applyStatusChange`. A change to the status the book already has is refused
("already {status}") and nothing is saved. **Lend** books: only the owner (from
`book_contacts`) can change the status. **Pass Along:** at handover the owner records the request
it went to (`handoverRequestId`); the reader then claims it (`claimHandedToMe`, PR #71) and later
marks it Available to pass it on. Each change saves the book (with `availableAt` when it becomes
Available) and a history step (`handed_over`, `returned`, `passed_along` or `available`) together,
then a `confirmations` record. The change is confirmed at once; "We emailed N member(s) on the
waitlist" arrives as a second message when the mail helper is done. Borrower emails are stored
**only** in `confirmations` (admin-only). No circle-inbox note any more (PR #81).

### Cancel / leave (My page → Requests)
**Cancel request** (until the book is handed over) saves in one batch: `cancelledAt` on
`requests/{id}` and `owner_requests/{id}`, `request_cancels/{bookId}`, the book back to
Available (`lastEvent: available`) and a `cancelled` history step. The owner and the waitlist
see it on My page; the owner gets no email, and the site asks the mail helper
(`callMailHelper("cancelled", …)`) to email the waitlist "available again" (PR #121). **Leave waitlist**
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

### Contact us (`submitContactForm`)
Checks the `contact` switch, makes sure the visitor is signed in (anonymously is enough) and asks
the mail helper to send it (`callMailHelper("contact", …)`, PR #131) with the name, email, topic,
message and the copy's wording in the sender's language. A logged-in member's name, email and
Member ID come from their login; the helper sends their copy to the address in their login, never one
typed in the form. The toast says "We sent a copy" (member), "We'll reply to the email address you
gave." (visitor), or, over the daily limit, "try again tomorrow" (the message stays in the form).

### Email switches (`emailOn`, PR #61)
Every email has a switch, listed in `src/emailSwitchList.ts`: **five since PR #85**
(`join_welcome`, `helper_request`, `helper_available`, `helper_chat_digest`, `contact`; the
Contact form's copy to the sender uses `contact`). The mail helper reads `helper_chat_digest` itself
before the daily digest. From sign-in on, the site
**watches** its own database's `meta/email_switches` live (`watchEmailSwitches` in
`src/emailSwitches.ts`), so `emailOn` answers at once, a change on the admin page still applies
within a second, and a switched-off email uses no Gmail quota. If the switches haven't
loaded yet, `emailOn` waits up to 5 s. `callMailHelper` maps its actions to the switches:
`request` → `helper_request`, `available` / `cancelled` → `helper_available`, `welcome` → `join_welcome`,
`contact` → `contact`. If a switch was never saved or can't be read, production sends and the test
site doesn't. A new email needs one line in `emailSwitchList.ts`, `emailOn("<key>")` before
sending, and the key added to the rule.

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
- **"Needs your attention" box (PR #68):** for **older** status messages only (the member site no longer creates them since PR #81): each open status message, with who sent it (Member ID and email), the progress bar (Reported → In progress → Fixed) and the conversation. Opening the page marks it seen (*In progress*). Buttons: **Send reply** (to the member and the owner), **Mark fixed**, and **Fix status & close** (pick the correct status: sets the book's status, closes the conversation with "Fixed the status: it's now …" and tells the member and the owner on My page). A follow-up drops off once its conversation is fixed.
- **Tabs:** Members · Books · Requests · Status Updates · Deleted Books · Deleted Members, with count badges. The Books tab joins each book with its private `book_contacts` record, so the owner's email and ID still show there.
- **Edit, delete and undo (PR #75):** **Edit** on members, books, requests and status updates opens a form for their main fields (e.g. a member's email: the new lookup records are written and the old ones freed; their books follow). **Delete** on requests and status updates. **Deleted Books** and **Deleted Members** have **Undo**, which restores the saved snapshot (the entry is then marked restored).
- **Fix status (PRs #74, #76):** the organizer's status fix now records a real change (activity stamp, history step, `availableAt`, waitlist email when Available); a fix from Requested to Borrowed also records the live request as the one the book went to, so the requester sees "✓ With you".
- **Members tab (PR #114):** Email and Phone have their own columns (test users show phone `0000000000` and city `Japan`).
- **Export CSV** writes cells that start like a spreadsheet formula (`=`, `+`, `-`, `@`, …) as text, so opening the file in Excel or Sheets can't run anything (`csvCell` in `src/admin/table.ts`, PR #103).
- **Toolbar under the tabs:** a one-line description of the tab, then one row with that tab's filter on the left and **Search**, **↻ Refresh** and **Export CSV** on the right. On **Test** only, the left side also has the red **Clear test database** button (PR #82): its tooltip explains it, you type **CLEAR** to confirm, and it deletes every record in the test database (books with their history, members, logins, requests, conversations, logs, the member counter) except the Email switches, then reloads. It never shows on Production, and the rule refuses it there anyway.
- **Search (PR #60):** matches any value in a record (Member ID, email, name, title, status, note, station, a date like `2026-12-07`), never the field names; every word typed must appear. While searching, each tab shows `matches/total` (saffron when it has matches), and a tab with none says "No match in this tab. Found in: …" with buttons to jump there. Esc clears it.
- **Filters:** each appears only on the tab it filters: "Follow-ups only" on Status Updates (clicking the **Needs follow-up** card turns it on) and "Inactive 60+ days only" on Books. There's a **Last Activity** column, and books idle for 60+ days get an "Inactive N days" badge.
- **Delete a book** also removes its `book_contacts` record and its history. **Deleted Books** shows how each was deleted, e.g. "By the owner on My page".
- **Emails sent (PR #132):** a card above Email switches with a **date picker** (today by default, Japan time; it can't go past today). It shows that day's **emails** and **recipients** for this site and a chip per kind (Welcome, Contact form, Contact copy to member, Request alert, Waitlist alert, Available again, Daily messages email), or "No emails sent on this day." For today it also asks the mail helper (`quota`) for **"Gmail allowance left today: N (both sites)"**: Gmail's own number, shared by both sites and everything the circle Gmail's scripts sent, reset on Gmail's rolling schedule rather than at midnight. Counting started with PR #132 (11 Dec, about 3 pm), so earlier days show 0. Code: `src/admin/emailCounts.ts`.
- **Email switches (PRs #61, #66, #81, #85):** a collapsible panel with one row per email (service column: **Mail helper** for every row since PR #131; **five rows**: Join welcome, owner's request alert, available again, daily Conversations digest, Contact form) and a **Production** and a **Test** column of on/off switches, with **All on / All off** per column (turning all of production off asks first). The summary reads e.g. "Production 5/5 on · Test 0/5 on"; `*` marks a switch not saved yet (showing the default: production on, test off). Since the mail helper serves the test site too, its rows have a Test switch as well. This page's own column works after sign-in; the other site's column needs **Connect** (one more Google sign-in to that project, which needs the page's domain in that project's authorized domains; the panel says what's missing). Code: `src/adminEmailSwitches.ts`. Members and requests whose email was switched off show **Email off** instead of **Email failed** (the badges read "Email sent ✓" / "Email failed" since PR #131).
- **Test tools panel (PR #113):** one collapsible panel, on **both** the Production and Test admin pages, with **Test users** above **Test books**.
- **Test users (PRs #111, #112, #114, #115):** **Add** 1–50 test members at a time (default 2). Each gets the next `BC-TEST-nnn` ID from `meta/test_user_counter` (a removed ID is never reused), the name "[TEST] Test Reader n", and a `+readern` alias of the circle Gmail (e.g. `circle+reader3@gmail.com`), so their mail lands in the circle inbox. Member, directory and email-reservation records are written in one transaction, which fails without adding anyone if an ID or alias is already taken. No email is sent. Log in as one with the Member ID and email from the Members tab. **Remove all test users** (after a confirm naming the environment) deletes their member, directory and email records, logs them in Deleted Members ("Admin Dashboard") and stops their logins; their books and activity are kept.
- **Test books (PR #47):** a box that adds books marked **[TEST]** (`test-…` IDs, `isTest`) under the members chosen in the **Members** dropdown (tick boxes with **Select all**, PR #82), a chosen number each, with no emails; each member gets titles they don't list yet, starting at different titles (PR #79), to see how the shelf and My page look with many books. **Remove all test books** deletes every one with its history, requests and status updates. Real books are not touched. Test books show on the public shelf until removed.
- **Delete member:** logged in Deleted Members and frees their email. It lists the member's books and asks whether to remove them; books that are kept get an **"Owner removed"** badge.
- **Automatic tidy-up**, once per visit, with a "Housekeeping" toast:
  - rebuilds missing `member_directory` entries
  - converts old plain-email entries to hashes
  - releases email reservations that no active member owns and that are older than 10 minutes
  - moves owner emails and Member IDs from older books into `book_contacts` and removes them (and any old borrower emails) from the public books
  - moves older requests into the private three-record layout (`requests`, `owner_requests`, `request_contacts`) and removes owner Member IDs from older status updates (PR #49)
- **↻ Refresh button** reloads the whole page with the latest data, like a hard refresh, and you stay signed in. Footer links go to Firebase and the **Mail helper** (Apps Script); the EmailJS history link was removed (PR #131).
- **Organizer as a member:** the organizer also has a normal member account ("Book & Chai"), made with Join the Circle and the circle email, to list books and use My page like anyone else.

## 7. Security model and known limits

- Everything shown on the shelf and My page is HTML-escaped, including the details box in emails. Fallback covers come from two fixed tier styles, and Open Library cover URLs are built only from a numeric cover ID. Toasts use plain text.
- **Member emails and Member IDs are private (PRs #27, #49).** Public books carry only the owner's display name. Owner emails and IDs are in `book_contacts`, readable only by that owner. Owners see a requester's name, handoff and station (`owner_requests`), and the email only for the live request (`request_contacts`). A request is tied to the holder it was made to only by `ownerKey`, a hash of their Member ID (PR #122), so the requester never sees the holder's ID. Nobody sees another member's Member ID, and status reports reach owners without the sender. Emails to other members go through the mail helper, so browsers never hold their addresses. Book history holds only step types and times.
- **Book history can't be invented (PR #40).** Each step is saved with the change it records, and a member can change a book's activity stamp only with a real status move. This also refuses a second request for a book that was just requested.
- **Conversations are private (PRs #81, #85, #103).** A chat holds the requester's name but never their Member ID, and the owner is stored only as a hash of their Member ID (`ownerKey`), so neither side sees the other's ID (ID + email is a login). Only the requester (checked through the request) and the owner can read it; for an unstamped Pass Along chat only whoever held the book when the request was made. The organizer can't, except when clearing the test database.
- **Archived status reports (PR #104).** Older `reports` are readable only by the member who sent them and the organizer, and `checkin_notes` only by the organizer. Owning the book no longer gives access.
- **Requests are tied to the book change (PRs #102, #104).** A book can only move to Requested together with the requester's own new request, linked in `book_request_links`; nobody can request or waitlist their own book.
- **Spreadsheet-safe CSV (PR #103):** the admin export writes formula-like cells as text.
- Member emails never appear in public data. The directory stores only `emailHash`, and borrower emails are admin-only.
- Every member action is checked by the rules against a session made with a matching ID + email, and every request and status update also checks the email's hash against the ID.
- The member counter is rate-limited and stamped with the server's time.
- **Test and production are separate projects (PR #60).** Each site only reads its own database; test activity can't touch real members. The test build is `noindex`, its titles start with `[TEST]`, and the member site shows a TEST SITE bar linking to production. The mail helper checks which project each call's sign-in comes from: test-site calls only read the test database, link to the test site and are marked `[TEST]`, and any other project is refused.
- **Firebase web API keys are public by design** (they're in every visitor's download), so GitHub's secret-scanning alert on `src/environments.ts` is expected. What protects data is the rules. Restricting each key to the sites' domains in Google Cloud → Credentials is recommended.
- **Known limit:** the login has no password. Anyone who knows a member's ID **and** email can log in as them, and IDs follow a guessable pattern (name letters + a running number), so a member's email is effectively their password. PR #49 keeps emails private except for the one exchange a handoff needs (the owner sees the live requester's email; the requester learns the owner's when the owner replies). Sessions last 30 days on a device, so members should Log out on shared computers. A real fix (sign-in by an emailed link) is planned for later.
- **Known limit:** the mail helper runs on the circle Gmail's free quota (about 100 emails a day) and now sends **every** email; if it isn't reachable, the welcome email, Contact form, owner alerts, "available again" emails and the daily digest don't go out (the welcome screen then says to copy the Member ID, the Contact form asks to email the circle), but everything still shows on My page. The nightly backup also depends on it. If the circle outgrows that quota, the next step is a real email service (e.g. Firebase's Trigger Email extension).
- **Contact form abuse is limited (PR #131).** Visitors who aren't logged in get no copy, so the form can't be used to email strangers; and each site accepts at most 3 messages per browser sign-in and 20 in total a day. A determined sender with many anonymous sign-ins could still use up the 20 for that day.
- **Known limit:** **Test users** can also be added on the Production admin page. They are marked `[TEST]` and `isTest`, but they'd be on the real site; the circle's rule is to use the test site for test members.
- **Known limit:** the test database holds copies of earlier test details (now stored in Tokyo); don't put new real members' data there.
- **Known limit:** "one live request per book" is checked in the browser (the rules refuse a second request only right after one); one waitlist entry per round is enforced by the rules (PR #74). The Add Book duplicate check (PRs #78, #79) is browser-only: two people adding the same new book at the same moment could both get through.
- **Known limit:** each request has its own conversation, so a member who requests the same book again in a later round starts a new chat (the site opens the new one, PR #119); the old one stays in the list with its label.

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

- **Tests:** unit tests in `tests/` load the real `index.html` and `src/main.ts` in jsdom, with Firebase, the mail helper and network calls replaced by in-memory fakes (`tests/fakes.ts`). They cover every form, member login, My page, the progress timeline, Conversations (`tests/chat.test.ts`), the shelf filters and pages (`tests/shelf-pages.test.ts`), the duplicate check (`tests/book-match.test.ts`) and the videos (`tests/video.test.ts`). The mail helper has its own tests (`tests/mail-helper.test.ts`, including the test project, retries, the daily jobs, the welcome email and the Contact form's limits). The admin page has `tests/admin-email-switches.test.ts` (also the Emails sent panel), `tests/admin-reports.test.ts`, `tests/admin-records.test.ts` (edit / delete / undo) and `tests/admin-clear-test.test.ts` (Members dropdown, test users, Clear test database). Rules tests in `rules-tests/` run against the Firestore emulator. As of 11 Dec (`9b58c63`): **254 unit tests pass** (`tests/request-status.test.ts` covers the PR #121 fixes; `tests/member.test.ts` the PR #124/#127/#128 status lines), and there are **79 rules tests** (now also covering `email_counts` (PR #132), `owner_requests.ownerKey`, `chats`, `waitlist_marks`, own-book requests, `book_request_links`, Pass Along moves and archived reports); they still don't cover `meta/email_switches`, `meta/test_user_counter` or the test-only clear rule.
- **Pull requests:** `.github/workflows/test.yml` runs the unit tests and the build, and in a second job the **Firestore rules tests** on the emulator (Java 21), on every PR to `main` (PR #85). All workflows run on **Node 24** (`node-version: 24`, PR #126) with the Node 24 versions of the GitHub actions (`checkout` / `setup-node` v7, `setup-java` v6, `upload-artifact` v7, `download-artifact` v8, Pages actions v5; PR #125).
- **Deploy production:** merge to `main`. GitHub Actions (`deploy.yml`) runs the unit tests, builds with the Actions variables, deploys to **book-and-chai.web.app** with `FirebaseExtended/action-hosting-deploy` (secret `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI`; skipped while it's missing), Its concurrency group `deploy-production` doesn't cancel a deploy that's running: a new merge waits. Since PR #122 the GitHub Pages redirect has its own workflow, `.github/workflows/pages.yml`: it publishes `redirect/` (so the old address keeps working, `?book=` and `#` kept) only when `redirect/` or that workflow changes, or when run by hand from the Actions tab, uploading and deploying in separate jobs and retrying the deploy once after 30 s. If a test fails, nothing is deployed and the live site stays as it was. In Pages settings, the source must stay **GitHub Actions**. PR #61 was the first automatic production deploy.
- **Deploy test:** `npm run deploy:test` from a laptop (the Firebase CLI signed in as the circle account). CI never deploys the test site.
- **How changes ship:** feature branch → try it on the test site → pull request → merge → automatic production deploy. Don't run `deploy:prod` from an unmerged branch.
- **`/deploy` (PRs #62, #64):** a Claude Code project skill (`.claude/skills/deploy/SKILL.md`) that runs that whole path by itself: tests and both builds, rules to both projects when they changed, the test site (checked live), commit on a branch, pull request, merge once GitHub's tests pass, then it watches the automatic production deploy and checks the live script contains the change. It never deploys production hosting from a laptop.
- **Rules:** `npm run deploy:rules` publishes `firestore.rules` to test, then production, so the two databases never run different rules. CI never deploys rules. Publish rules **before** merging code that depends on them.
- **Mail helper changes:** paste `mail-helper/Code.js` and `appsscript.json` into Apps Script and deploy a new version of the web app, **before** rolling out site code that relies on it (PR #105). The daily jobs need `setupDailyJobs()` run once (it replaces old triggers).
- **Change notes:** a plain-language summary per day lives in `docs/changelog/` (`2026-12-06.md`, `2026-12-07.md`; none written since), with the organizer's to-do steps.
- **Design file (Figma):** https://www.figma.com/design/U8sVRtTpHokmJyVoVToyRc (PR #57). Plan, status and what is left: `docs/figma/FIGMA-PLAN.md`. Three pages (the free Figma plan allows 3): **Read me**; **Foundations + Components** (colour, radius and shadow variables named after the `--bc-*` CSS variables, text styles, and 17 components named after their CSS classes, e.g. `btn`, `book-card`, `my-tabs`, `form-field`); **Screens + Flows** (the English home page at 1440 and 390 wide, imported from the live site; the 11 pop-ups and the 4 My page tabs at desktop width; and the Join → request → hand-off flows). Scope: the website in English only (no 日本語 screens, no admin page). The code on main wins: if Figma and the site disagree, update Figma. Still to do (planned for January 2027, after the Figma plan's monthly limit resets): the logged-in home page, matching the card button labels to the live site ("Request →", "Waitlist →", "Message owner"), the new shelf filters and the Conversations tab, and a few small fixes.
- **These Drive docs:** a copy of each lives in the repo under `docs/drive/`, and `docs/drive/SYNC.md` records the last commit they were checked against. A project skill (`.claude/skills/update-drive-docs`) re-checks them against `main` and uploads each as a new version of the same Drive file.

## 9. Not yet tested end to end

These need writes to live data:
- deleting a member who owns books, and **Undo** on a deleted member or book
- a book reaching 60 days without activity
- the mail helper's emails from the live production site (welcome, Contact form, owner alert, "available again"); all were checked on the test site on 11 Dec (PRs #130, #131), production emails are still switched off
- the latest mail helper (retries and per-recipient waitlist emails, PR #105; the waitlist email after a cancel without an owner email, PR #121) running live: `mail-helper/Code.js` has to be pasted into Apps Script and deployed as a new version
- the daily Conversations digest arriving for a real member (the nightly backup ran once on 8 Dec, PR #89)
- Request again → the new conversation opens (PR #119), and an older chat keeping its history
- Pass Along handover with the stricter rules (PR #103): claim, relist, and the chat staying with the right owner
- a previous Pass Along holder keeping the requests made to them (PR #122): seen working on the test site on 11 Dec; the wrong **Ended** tags and the badge that came and went were fixed in PR #124 (cards wait for the history), not rechecked since
- Test users: adding, logging in as one, and **Remove all test users** on the test site
- the tutorial popup and Bookshelf preview on real phones (iOS Safari, Android Chrome)
- a full request round between two real members: request → **Message {name}** (owner writes first) → handed over → **I've returned it** → returned, or a Pass Along moving to its reader and on to the next
- Conversations between two real members on production: unread counts, the steps and labels, "The status looks wrong?", and a Pass Along chat staying with the owner after the book moves on
- cancelling a request and leaving a waitlist between two real members
- "available again" emails to a real waitlist, and Request now from My page
- deleting your own book from My page
- a login running past 30 days
- the first real member joining on production (welcome email from the mail helper)
- Email switches on the live sites (five rows now), and **Connect** for the other site's column
- **Clear test database** on the live test site
- the Contact form on production, and its daily limits on the live site (checked on the test site on 11 Dec)
- the daily Conversations digest in the new email design

## 10. Ideas for later

- Sign-in by an emailed link (Firebase email-link sign-in), so a Member ID and email are no longer enough to log in as someone.
- Let the organizer change the 60-day inactivity limit.
- A new logo for the header and favicon (tried in PR #94, reverted in PR #95). The link-preview image is done (PRs #86, #88).
- Show the Test tools panel only on the Test admin page.
- A second cover source for books Open Library has no image for (e.g. Google Books with an API key), or owner-uploaded cover photos.
