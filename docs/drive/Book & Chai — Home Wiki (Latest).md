# ☕ Book & Chai — Circle Home Wiki (Latest)

> **Last synced with main:** `fc4ff1d` (2026-12-07, after PRs #62–#69: faster forms, one waitlist entry per round, Formspree removed, status message conversations, wider My page)
> This is the current wiki. The older *Home Wiki (Notion/Confluence Template)* is kept
> for history. For full technical detail, see **Book & Chai — Technical Guide (Latest)**
> in *01 — Architecture & Tech Stack*.

**Status:** 🟢 LIVE · **Scope:** Nationwide across Japan · **Shared with:** bookandchai.circle@gmail.com

## 📌 Quick Links & Dashboards

| Resource | Link / Identifier | Purpose |
|---|---|---|
| Live website | https://book-and-chai.web.app | The real site, for real members only: public bookshelf, Join the Circle, member Log in and My page, requests, status updates |
| Admin page | https://book-and-chai.web.app/admin.html | Members, books, requests, follow-ups, email switches (Google sign-in as the circle account) |
| Test website | https://book-and-chai-test.web.app (admin: `/admin.html`) | A separate copy with its own data, for trying things out. It shows a **TEST SITE** bar, isn't listed by search engines, and sends no emails unless they're switched on (mail helper emails from it start with **[TEST]**) |
| Old address | https://mpriya-sathyanarayanan.github.io/book-and-chai-web/ | Only forwards to the same page on book-and-chai.web.app, so old shared links still work |
| GitHub repo | https://github.com/mpriya-sathyanarayanan/book-and-chai-web | Source code (Vite + TypeScript); every merge to `main` goes live on the real site automatically |
| Firebase console | https://console.firebase.google.com (projects `book-and-chai` for the real site and `book-and-chai-test` for the test site) | Databases, sign-in, security rules, hosting |
| EmailJS dashboard | https://dashboard.emailjs.com | Welcome email, plus one generic template for the requester's copy of their request, Contact form messages and the notes to the circle inbox (2 templates and 200 emails/month free) |
| Mail helper (Apps Script) | https://script.google.com (signed in as the circle Gmail) | Sends the owner's request / waitlist alerts, "available again" and cancel emails from the circle Gmail (about 100 a day free), for both the real and the test site. Setup: `mail-helper/README.md` in the repo |
| Circle Gmail | bookandchai.circle@gmail.com | Central inbox with Book&Chai labels; also the only admin account |
| Instagram | @bookandchai.circle | Community updates, book highlights, meetup invites |
| Figma design file | https://www.figma.com/design/U8sVRtTpHokmJyVoVToyRc | Every screen and component of the website, named after the CSS classes; for newcomers. Plan and to-do: `docs/figma/FIGMA-PLAN.md` |
| Design backups | GitHub tags `ui-v1-classic` (old green & cream) and `ui-v2-midnight-saffron` (current) | Either design can be restored with one pull request |

---

## 📑 Tab 1: Vision & Circle Rules

### Why Book & Chai exists
English books in Japan are precious: often carried across oceans in suitcases or ordered
at high import costs. Book & Chai is a small, vouched, closed-circle English reading
community across Japan, open to every open-minded book lover, wherever they're from.

### The Two-Tier Shelf

| Stamp | Duration | Best for | Care standard |
|---|---|---|---|
| 🟢 **Pass Along** (`pass-along`) | Permanent (no deadline) | Finished paperbacks, airport reads, duplicate copies | Gentle reading wear; keep it or re-list it for the next reader |
| 🔵 **Lend · 30 Days** (`lend`) | 30 days (renewable if nobody is waiting) | Hardcovers, tech/reference books, personal favourites | Strict bookmarks-only; return in original condition |

**Who can update a book's status:** for **Lend** books, only the owner (their email *and*
Member ID must match), on **My page**. For **Pass Along** books, whoever has the book can mark it
Available again on My page, and it becomes theirs to pass on. A member who requested or is
waiting for a book can **Report status** if it looks wrong: that starts a conversation with the
owner and the organizer (see Tab 2).

### The Book Lovers' Pledge
1. **Bookmarks Only:** Never fold page corners or crack spines flat.
2. **Dry & Chai-Safe:** Carry and mail books in a protective sleeve; keep drinks aside while reading.
3. **30-Day Return Check-In:** Return Lend books within 30 days, or check in early with the owner if you need more time.
4. **Quick Handoff Photo:** Share a cover snapshot at handoff so the condition stays clear for everyone.

### Membership
- **One membership per email.** Each member gets a Member ID like `BC-PRIY-001`: the first 4 letters of their name, then a number. The ID arrives in a welcome email.
- **Members Log in** with their Member ID and the email they joined with (no password). A login lasts 30 days on that device, or until they Log out.
- **Adding a book, requesting, joining a waitlist, reporting a status and starring a favourite need a login.** Visitors who aren't logged in see these buttons locked, with a Log in popup.
- **Members' emails, phone numbers and Member IDs are private.** Since 7 Dec 2026 a book's owner email and Member ID can be read only by that owner. Owners see who asked for their book by **name** (plus handoff and station), and the requester's email only while that request is the live one, so they can arrange the handoff. Nobody sees another member's Member ID. Emails to other members are sent from the circle Gmail by the mail helper.

---

## 📑 Tab 2: How the Site Works & Admin Runbook

### How everything connects
- **Two sites (since 7 Dec 2026):** the **real site** (book-and-chai.web.app) is for real members only, and the **test site** (book-and-chai-test.web.app) is a separate copy with its own database for trying things out. All the earlier test members and test books were moved to the test site on 7 Dec, so the real site started empty. Members have to join again on the real site.
- **Firebase Hosting** serves both sites. Every merged pull request goes live on the real site automatically in a few minutes; the test site is updated by hand before merging. The old GitHub Pages address only forwards to the real site.
- **Firebase Firestore** stores books, members, requests, status updates and status message conversations, plus each book's private owner details, member logins and each book's progress history (steps and times only). Visitors sign in anonymously behind the scenes; a member login is added on top when they Log in. The **security rules** (`firestore.rules`) decide what anyone can read or change, and they're published separately with the Firebase command-line tool.
- **EmailJS** sends the **welcome email** (with the Member ID, the only email that ever contains one), the **requester's copy** of their request, and what goes to the circle inbox: **Contact form** messages (reply goes to the visitor) and short notes when a book is added or a status is reported or changed.
- **Mail helper** (a small Google Apps Script run from the circle Gmail) sends the emails that go to *other* members: the owner's **request** or **waitlist** alert (reply goes to the requester), the **"available again"** email to a book's waitlist, and the notice when a request is **cancelled**. Members' browsers never see those addresses. It serves both sites; emails from the test site start with **[TEST]**.
- **Formspree** is no longer used (removed 7 Dec 2026); the account can be closed.
- **Email switches** on the admin page turn each email on or off, separately for the real site and the test site. A switched-off email isn't sent and doesn't use up any EmailJS or Gmail quota.
- **Look:** since 5 Dec 2026 the site uses the "Midnight & Saffron" design: white pages, indigo buttons, saffron-gold accents, terracotta for Lend books and errors. The same look is used on the admin page.
- **Homepage, top to bottom:** hero with the 29-second intro video (English and Japanese versions) and the Join the Circle, Browse the Shelf and **+ Add a book** buttons → How it works → Two-Tier Shelf → Community Bookshelf → Book Lovers' Pledge → Mail & Handoff → FAQ → footer. The header has no Menu (since 7 Dec): it shows Log in or My page, **Log out** (members), **Contact us**, and the EN / 日本語 switch in the top-right corner.
- **Logged out vs logged in:**
  - **Visitors** see Join the Circle, **Log in** and **Contact us**, and a bar at the bottom: "Already a member? Log in to add, request and waitlist books, and track them on My page." with a Log in button (it scrolls on phones and stays still on computers). Once they scroll down, a **Join the Circle** pop-up appears in the lower-right corner (it replaced the old banner near the bottom); closing it hides it for the rest of the visit.
  - **Members** don't see Join the Circle, Log in or the bar. Their header has **My page** (with a count of new notifications), **Log out** and **Contact us**. Their own books on the shelf show a gold **My book** badge and **Manage in My page**; other books show a ☆ to save them to Favourites. A book they asked for shows **✓ Requested**, **✓ With you** or **✓ On waitlist** instead of the button, so they can't ask twice; a waitlist opens again for them once the book has been back on the shelf and is taken again.
- **My page** has four tabs on one row, with a count on each. On computers it opens as a large window with two cards per row.
  - **Notifications:** all of them, newest first: requests and waitlist joins for your books (with an **Email {name}** button for the live request and "Did you send it?"), status messages about your books (from "Member", never by name, with a reply box and **Mark fixed**), and updates on books you asked for, including **Request now** when a waitlisted book is available again.
  - **My books:** each book's progress (Listed → Requested → Handed over → Returned or Passed along, then listed again), "Waitlist: N", and the buttons **Mark as handed over**, **Request fell through** and **Mark as returned**. Books that need you come first. A book can be **deleted** while it's Available.
  - **Requests:** the books you asked for or are waiting for, with their progress and what's happening now. **Cancel request** until the book is handed over (the book goes back on the shelf and the owner is told), or **Leave waitlist**. A status message you sent shows under its book, with its progress (Reported → In progress → Fixed) and any replies.
  - **Favourites:** the books you starred, with **Remove from favourites**.
  - My books, Requests and Favourites show 6 books a page, with page numbers when there are more.
- **Book covers** come from **Open Library** automatically when it has the book. Books without a cover show an indigo (Pass Along) or terracotta (Lend) block.
- **Sharing:** every book card has a share icon that copies the book's link. After adding a book, the member also gets a link to copy (or, on phones, a **Share…** button) and posts it wherever they like: LINE, a group chat, social media. Links show a title and description preview, but no image yet.
- **Contact:** the header's **Contact us** button, the FAQ box and the footer open the contact form, which emails the circle inbox; the footer also shows the circle email and Instagram.

### Member journey
1. **Join the Circle** → fill in the form → the Member ID appears on screen and arrives by email (if the welcome email is off, the screen asks them to copy the ID instead) → **Log in with this ID**.
2. **Log in** (Member ID + email) → **My page**.
3. **+ Add a book** → choose Pass Along or Lend → share the link with friends (or later, from the share icon on the book card).
4. **Request** (if Available) or **Waitlist** (if taken) → "Request submitted" shows at once, owner and requester get emails, and the owner sees it on My page (if someone else requested it a moment earlier, the site says so and offers the waitlist) → the owner taps **Email {name}**, then **Yes, I sent it** → arrange a handoff.
5. **Mark as handed over**, then **Mark as returned** (Lend) or the reader passes it on (Pass Along), on My page. When a book is available again, its waitlist is emailed. A requester can **cancel** from My page → Requests until the book is handed over. A member who requested or is waiting for a book can **Report status** if it looks wrong: they write a message, and the owner (on My page, without the member's name) and the organizer (on the admin page) can reply, mark it fixed, or (organizer) fix the status and close it. One open message per book at a time.

Every book card shows recent activity, e.g. *"Added 3 days ago · Requested 2 hours ago"*. The shelf shows 6 books a page, with page numbers underneath (e.g. "Books 7–12 of 100"). Logged-in members can also filter the shelf to **My books**, the books they listed.

### Admin page: what's there
- **Header:** an **Admin View** badge and a **Test / Production** switch. Clicking the other one opens that site's admin page, so the address always shows which data you're looking at (a dark blue line under the header for Test, terracotta for Production).
- **Summary cards:** Members, Books, Requests & status updates, and **Needs follow-up** (red when something is open).
- **Needs your attention:** each open status message, with who sent it, its progress (Reported → In progress → Fixed) and the conversation. Buttons: **Send reply** (to the member and the owner), **Mark fixed**, and **Fix status & close** (sets the book's correct status, closes it and tells the member and the owner).
- **Tabs:** Members · Books · Requests · Status Updates · Deleted Books · Deleted Members.
- **Inactive books:** books with no activity for **60+ days** get an "Inactive N days" badge; filter with "Inactive 60+ days only" on the Books tab.
- **Filters and tools:** each tab's filter sits on the left under the tabs (Books: *Inactive 60+ days only*; Status Updates: *Follow-ups only*), with **Search**, **Refresh** and **Export CSV** on the right.
- **Search:** type anything (a Member ID, an email, a name, a book title, a date like 2026-12-07). Every word must match. Each tab shows how many records match (e.g. *Requests 9/13*), and an empty tab offers buttons to jump to the tabs that do. Esc clears it.
- **Email switches:** one row per email (welcome email, request copy, owner alerts, "available again", cancel notices, Contact form, Add Book note, Status note), with an on/off switch for **Production** and for **Test**, and **All on / All off**. Changes apply at once. The other site's column needs one extra Google sign-in (**Connect**). Members whose email was switched off show **Email off** in the tables.
- **Test books:** add books marked [TEST] under chosen members to see how the shelf and My page look with many books (no emails are sent), then **Remove all test books** in one step. They show on the public shelf until removed, without the [TEST] label.
- **Delete member:** frees their email so they can rejoin, and asks whether to remove their books. Kept books show **"Owner removed"**.
- **Deleted Books** also lists books that owners deleted themselves, marked "By the owner on My page".
- **Automatic housekeeping** each visit: repairs missing member IDs, hides old emails, frees unused email reservations, moves owner details of older books off the public shelf, and moves older requests and status reports into the private layout. A toast says what it did.
- **Organizer's member account:** the organizer also has a normal member account ("Book & Chai"), made with Join the Circle and the circle email, to list books and use My page.

### Admin routine & maintenance checklist
- **Weekly:**
  - Open the admin page and answer or close the status messages under **Needs your attention**.
  - Check *Book&Chai / Contact & Inquiries* in Gmail and reply to members.
- **Monthly:**
  - Check the **Inactive 60+ days** filter; ask those owners whether the book is still available, then update or remove it.
  - Look for books stuck in **Requested**.
  - Check the EmailJS quota (200 emails/month free). While the circle is still testing, switch off the emails you don't need in **Email switches** to save quota.
  - If owners say request emails stopped, open the mail helper in Apps Script (Executions) as the circle Gmail and check for errors.
- **When someone leaves:** delete them on the admin page, and decide whether their books stay on the shelf.
- **Changing the site:** feature branch → try it on the **test site** → pull request → merge, and it goes live on the real site automatically. If the database rules change, publish them to **both** sites (`npm run deploy:rules`) **before** merging the code that needs them.
- **Never add test members or test books to the real site**; use the test site.
- **Firestore rules:** permanent rules are in place and kept in the repo, so there's no Test Mode expiry to worry about.

---

## 📑 Tab 3: Japan Post & Handoff Playbook

### Exchange options
- **Local station handoff (¥0):** free meetup at a major station ticket gate (e.g. Yokohama, Tokyo, Kawasaki, Osaka).
- **Nationwide Japan Post mail (receiver pays):** flat-rate envelopes that drop into any red postbox.

| Service | Cost | Limits | Tracking | Printer needed? |
|---|---|---|---|---|
| Click Post（クリックポスト） | ¥185 | Up to 3 cm thick / 1 kg | Yes | Yes (home or konbini) |
| Smart Letter（スマートレター） | ¥210 | A5, up to 2 cm thick / 1 kg | No | No (pre-paid envelope) |
| Letter Pack Light（レターパックライト） | ¥430 | A4, up to 3 cm thick / 4 kg | Yes | No (pre-paid envelope) |

*Prices are as shown in the site's Mail & Handoff guide (the homepage itself shows no prices). Check Japan Post's official pages if they change.*

### How receiver-paid postage works
These services are prepaid by the sender (no cash-on-delivery), so the receiver covers postage in one of two ways:
- **Method A (PayPay / bank):** the sender pays ¥185–¥430 upfront and sends a photo of the label; the receiver pays back the exact amount by PayPay or bank transfer.
- **Method B (Click Post PDF):** the receiver pays ¥185 on clickpost.jp and sends the PDF label to the sender to print and attach.

---

## 📑 Tab 4: Meetup & Growth Roadmap

| Initiative | Status | Target / notes |
|---|---|---|
| Launch bookshelf & sequential Member IDs | 🟢 DONE | Live on GitHub Pages + Firebase |
| Automated welcome & request emails | 🟢 DONE | EmailJS |
| Gmail auto-labeling (Book&Chai) | 🟢 DONE | 5 sub-labels + auto-filters |
| Move to Vite + TypeScript, automatic deploys | 🟢 DONE | Dec 2026 |
| Admin page (follow-ups, inactive books, member deletion) | 🟢 DONE | Dec 2026 |
| Security review: private member emails, rules-checked updates | 🟢 DONE | 9 issues fixed, Dec 2026 |
| Share a book (copy link, phone share menu) | 🟢 DONE | PR #13; simplified in PR #17, Dec 2026 |
| Share button on every book card | 🟢 DONE | Copies the book's link; PR #19, Dec 2026 |
| Site redesign ("Midnight & Saffron") | 🟢 DONE | PR #19, Dec 2026; old design kept as `ui-v1-classic` |
| Explainer video in the hero | 🟢 DONE | English (PRs #20, #25) and Japanese (PR #26) intro videos, Dec 2026 |
| Automatic tests before every deploy | 🟢 DONE | Unit tests for every form, plus Firestore rules tests; PR #23, Dec 2026 |
| Owner emails off the public shelf | 🟢 DONE | Private owner records; PR #27, Dec 2026 |
| Favourites, My requests (cancel / leave waitlist), Report status | 🟢 DONE | PRs #48, #50, #52, Dec 2026 |
| Member emails and Member IDs private, emails via the mail helper | 🟢 DONE | PR #49, Dec 2026 |
| Numbered pages on the shelf and My page; test books for the organizer | 🟢 DONE | PRs #47, #53, Dec 2026 |
| "My books" filter on the shelf; filters on one row on phones | 🟢 DONE | PR #56, Dec 2026 |
| Site code split into one file per feature | 🟢 DONE | Easier to change and review; PR #59, Dec 2026 |
| Real site and test site (book-and-chai.web.app / book-and-chai-test.web.app) | 🟢 DONE | Separate data; test data moved off the real site; old address forwards; admin Test / Production switch and search; PR #60, Dec 2026 |
| Email switches, TEST SITE bar, automatic deploys to the real site | 🟢 DONE | Turn each email on or off per site from the admin page; PR #61, Dec 2026 |
| Faster forms; one waitlist entry per member per round | 🟢 DONE | "Request submitted" shows before the emails go; PRs #63, #65, Dec 2026 |
| Formspree removed; Contact form via EmailJS; mail helper for the test site | 🟢 DONE | PR #66; Request and Join boxes only say what happened, PR #67, Dec 2026 |
| Status messages as conversations (member, owner, organizer); larger My page | 🟢 DONE | Reported → In progress → Fixed; PRs #68, #69, Dec 2026 |
| Figma design file (Read me, colours & type, components, screens, flows) | 🟡 IN PROGRESS | Website in English; most screens done Dec 2026 (PR #57), the rest in Jan 2027 |
| Member login, My page & book progress | 🟢 DONE | Log in, notifications, My books, timeline, own-book delete, waitlist "available again" emails; PRs #28–#35, review fixes in PRs #40, #42 and #44, Dec 2026 |
| First 15 vouched members across Kanto & Kansai | 🟡 IN PROGRESS | Share invite link in local reader circles; share book links to grow the circle |
| Book & Chai logo + link-preview image | ⚪ PLANNED | Needed for the `og:image` preview (1200×630) |
| First offline Chai & Book Swap meetup | ⚪ PLANNED | Yokohama / Minatomirai weekend café meetup |
| Instagram feature series (@bookandchai.circle) | ⚪ PLANNED | Weekly "What's on the Shelf" spotlight posts |
