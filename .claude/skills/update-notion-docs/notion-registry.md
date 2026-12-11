# Notion docs registry

Workspace: **Book & Chai Circle's Space** (Notion account bookandchai.circle@gmail.com).
Top page: **Book & Chai — Product Docs** `4330a8b24ca381a79cc7d3d3baec3ca1`.
Built 2026-12-11 from main `8f5fd53`.

**Sync marker:** the line "Last synced with main: `<sha>` (<date>)" near the top of the top page. Read it to find what changed; update it after every sync.

## Databases

| Database | Database ID | Data source (for new rows) |
|---|---|---|
| Features | `4330a8b24ca381c6b5a2cdb4c523cc61` | `collection://4330a8b2-4ca3-81fa-aae4-000b0c5bab16` |
| Roadmap | `4330a8b24ca3819da68ff662d7d47326` | `collection://4330a8b2-4ca3-81f8-8cbb-000b95bb95ae` |
| Release Notes | `4330a8b24ca3817da3dcd2a575de5482` | `collection://4330a8b2-4ca3-8125-a7d7-000b5b9114ca` |
| Decision Log | `4330a8b24ca3819eb7d9f1875cc47be3` | `collection://4330a8b2-4ca3-8169-ad6b-000ba3e116b8` |

## Feature pages (Features database)

| Page | ID | Backed by |
|---|---|---|
| Join the Circle | `4330a8b24ca381ffad15f3fea6f301e9` | `src/join.ts`, mail-helper `welcome`, `inv_*` strings, rules for `members`, `member_directory`, `member_emails`, `meta/circle_stats` |
| Log in & Log out | `4330a8b24ca38129abe0e960c46765f3` | `src/login.ts`, `src/member.ts`, `login_*` / `err_*` strings, `member_sessions` rule |
| Bookshelf | `4330a8b24ca381e5a106c42900710fe1` | `src/shelf.ts`, `src/covers.ts`, `src/share.ts`, `src/siteRoutes.ts`, shelf strings |
| Add a book | `4330a8b24ca381ff9871df13464c313a` | `src/addbook.ts`, `src/bookMatch.ts`, `add_*` strings, `books` / `book_contacts` rules |
| Requests & Waitlist | `4330a8b24ca38128afa7cfb53878f705` | `src/requests.ts`, mail-helper `request`, `req_*` strings, `requests` / `owner_requests` / `request_contacts` / `waitlist_marks` rules |
| Book status & handoff | `4330a8b24ca3814c9d3df864cae18421` | `src/status.ts`, `src/progress.ts`, `src/history.ts`, mail-helper `available` / `cancelled`, `lendMoveAllowed` / `passAlongMoveAllowed` in rules |
| My page | `4330a8b24ca38106b0a7ea0114a2eeee` | `src/mypage.ts`, `src/notifications.ts` |
| My Requests | `4330a8b24ca3812e9e5efba200ff53dd` | `src/myrequests.ts`, `src/member.ts`, `my_req_*` strings |
| Conversations | `4330a8b24ca381cb83abd4fb7b5e8a53` | `src/chat.ts`, mail-helper `dailyChatDigest`, `chats` rule |
| Favourites & sharing | `4330a8b24ca381fc94deeb17a2b741c1` | `src/favorites.ts`, `src/share.ts`, `favorites` rule |
| Contact form | `4330a8b24ca3812e8d26e5466f21518e` | `src/contact.ts`, mail-helper `contact` (`CONTACT_PER_SENDER`, `CONTACT_PER_DAY`), `contact_*` strings |
| Emails & email switches | `4330a8b24ca381eb945cf0a51c8c12aa` | `src/mail.ts`, `src/emailSwitches.ts`, `src/emailSwitchList.ts`, `src/adminEmailSwitches.ts`, `src/admin/emailCounts.ts`, mail-helper `sendMail` / `countEmail` / daily jobs |
| Admin page | `4330a8b24ca381d99c01c7f36f62b90c` | `admin.html`, `src/admin.ts`, `src/admin/*.ts` |
| Homepage & tutorials | `4330a8b24ca38171939dcb840fd57007` | `index.html`, `src/video.ts`, `renderJoinPopup` in `src/join.ts`, `pledge_*` / FAQ strings |
| Languages (English / 日本語) | `4330a8b24ca3812b8402caef3724c005` | `src/i18n.ts` |
| Real site vs test site | `4330a8b24ca3813e8a7cef74335f67ff` | `src/environments.ts`, `.env.staging`, `firebase.json`, test-only rule |

## Other pages

| Page | ID | Backed by |
|---|---|---|
| Product Overview | `4330a8b24ca38187870ed9b807bd1b25` | mostly not code (vision, goals); glossary follows the features |
| How it works | `4330a8b24ca38116b958f066c8721796` | parent of the seven pages below |
| ↳ A book request, step by step | `4330a8b24ca381dd91ffc706bcb6ac60` | requester vs owner at every step: `my_req_*`, `my_notif_*`, `chat_ev_*` strings, `src/myrequests.ts`, `src/status.ts`, `src/requests.ts` |
| ↳ Email guide | `4330a8b24ca3817aa97ccabb81b41a9e` | every `subject:` in `mail-helper/Code.js`, `HELPER_SWITCH` in `src/mail.ts`, `src/emailSwitchList.ts`; Gmail labels are the circle Gmail's filters (not code) |
| ↳ How emails are sent (the mail helper) | `4330a8b24ca381b3a56fd2c19796b003` | `mail-helper/Code.js` (`CONFIG`, `handle` actions, `sendOnce`, `countEmail`, triggers), `mail-helper/README.md`, `callMailHelper` in `src/mail.ts` |
| ↳ Statuses | `4330a8b24ca381e1a05bd03d4c6cf809` | `validMove` and `lastEvent` values in `firestore.rules`, `src/progress.ts`, `src/history.ts`, `my_req_*` and chat label strings |
| ↳ Who can do what | `4330a8b24ca381af94bddbd8e76909e9` | `firestore.rules` |
| ↳ Limits & timings | `4330a8b24ca381c2b3c1c99ccaff3b19` | constants in `src/*.ts` and `mail-helper/Code.js` (session days, timeouts, limits, job times) |
| ↳ Handoff & postage | `4330a8b24ca3812ba35fc9c737252535` | `mail_*` strings and the mail modal in `index.html`; real-world prices are the user's call |
| Technical Docs | `4330a8b24ca381aa9e6df47a0c02bc93` | `package.json`, `vite.config.ts`, `.env.example` (names only), `firestore.rules`, `firebase.json`, `.github/workflows/*.yml`, README |
| QA & Testing | `4330a8b24ca3816e9fb9c87fb839a9ff` | `tests/`, `rules-tests/`, test counts from `npm test`; "Not yet tested" follows what the user has checked |

## Not part of the docs

Notion's own starter pages ("Welcome to Notion", "Notes", "Tasks", "Meetings") are not
docs; leave them alone. The starter "Docs" and "Projects" databases were moved to Trash
on 2026-12-11 at the user's request.
