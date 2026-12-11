# Book & Chai

English reading circle across Japan. Static site (Vite + TypeScript + Tailwind) using Firebase, plus the circle's mail helper (Google Apps Script), which sends every email from the circle Gmail.

## Run locally

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:5173/
```

Pages: `/` (members) and `/admin.html` (organizer). The **Test / Production** toggle in the admin header opens the other site's admin page (on `npm run dev` it switches the database in place).

## Build

```bash
npm run build && npm run preview
```

## Tests

```bash
npm test               # run once
npm run test:watch     # re-run on every change
```

Unit tests in `tests/` cover every form on the member site: Join the Circle, Add Book,
Request / Waitlist, Confirm Status and Contact. They load the real `index.html` and
`src/main.ts` in a simulated browser (jsdom), with Firebase, the mail helper and network calls
replaced by in-memory fakes (`tests/fakes.ts`). Nothing touches the real database or
sends real emails. Each test checks which collections a form writes to, what it saves,
which emails it sends and what the visitor sees; for example, Add Book must only ever
write to `books`.

Also covered: member login (Member ID + email), My page (notifications, My books,
Requested & borrowed, and the "Mark as handed over" / "Mark as returned" buttons) in
`tests/member.test.ts`, and the book progress timeline in `tests/progress.test.ts`.

`mail-helper/` is the circle's mail helper, a small Google Apps Script run from the circle
Gmail that sends the emails needing another member's address (request alerts to owners and
"available again" to waitlists). Setup steps are in `mail-helper/README.md`; its tests are in
`tests/mail-helper.test.ts`.

`npm run test:rules` checks `firestore.rules` against the local Firestore emulator
(needs Java). CI runs them too, on every pull request (`.github/workflows/test.yml`).

- **Pull requests:** `.github/workflows/test.yml` runs the tests (and the build) on every PR to `main`, so a failure shows on the PR before merging.
- **Deploys:** `.github/workflows/deploy.yml` runs the tests before building. If any test fails, the build fails, the deploy is skipped, and the live site stays on the last good version.

## Sites and deploys (Firebase Hosting)

| Site | Firebase project | Data | Emails |
|---|---|---|---|
| **Production**: https://book-and-chai.web.app | `book-and-chai` | real members only | on |
| **Test**: https://book-and-chai-test.web.app | `book-and-chai-test` | test members and test books | off |

- Production builds from `.env` (or the GitHub **Variables**); test builds with `--mode staging`, which adds `.env.staging` (the test project's settings, emails off).
- `npm run deploy:test` / `npm run deploy:prod` run the tests, build, and deploy the site and `firestore.rules` to that project (Firebase CLI logged in as the circle's admin account).
- Push to `main`: `.github/workflows/deploy.yml` tests and builds, deploys production if the repo secret `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI` is set (made by `firebase init hosting:github`). Production deploys run one at a time, in merge order.
- `.github/workflows/pages.yml` publishes `redirect/` to GitHub Pages, so the old address `mpriya-sathyanarayanan.github.io/book-and-chai-web/` sends people to the same page on book-and-chai.web.app. It runs only when `redirect/` (or the workflow) changes, or by hand from the Actions tab, and retries the Pages deploy once if GitHub can't find the upload yet.
- The test build is hidden from search engines (`noindex`), its titles start with `[TEST]`, and the member site shows a TEST SITE bar linking to production (`vite.config.ts`). The admin page is `noindex` on both sites.
- `npm run deploy:rules` publishes `firestore.rules` to both projects (test first, then production), so the two databases never run different rules. Use it after any rules change; `deploy:test` / `deploy:prod` also publish the rules to their own project.
- Try changes on the test site first. Never add test books or test members to production.
- The data that was on production until 2026-12-07 is all test data. It was copied to the test project, and production was emptied.

Note: `VITE_*` values are bundled into the public site, so `.env` separates environments; it does not keep values secret.

## Layout

```
index.html, admin.html     page markup
src/main.ts                member site entry point: wires index.html's handlers, starts the page
src/*.ts                   member site modules, one per feature (see below)
src/style.css              member site styles
src/admin.ts, src/admin/, src/admin.css organizer dashboard (entry + parts)
tests/                     unit tests for the member site's forms (Vitest + jsdom)
```

Member site modules in `src/`:

| Module | What it holds |
|---|---|
| `config.ts` | settings from `.env` / GitHub variables |
| `state.ts` | `appState`: the few values more than one module changes (books, My page tab...) |
| `firebase.ts` | Firebase connection, sign-in, live book list |
| `i18n.ts` | all English and Japanese text, `t()` and `setLanguage()` |
| `util.ts`, `ui.ts` | small helpers; modals, inline errors, toasts |
| `member.ts`, `login.ts` | Member ID check, saved session, live listeners; log in / out, lock on buttons |
| `shelf.ts`, `covers.ts`, `favorites.ts`, `share.ts`, `video.ts` | the bookshelf and what's on its cards; the intro video |
| `requests.ts`, `join.ts`, `addbook.ts`, `status.ts`, `contact.ts` | the forms: request, join, add book, report status, contact |
| `mypage.ts`, `myrequests.ts`, `notifications.ts`, `history.ts` | My page and its tabs; book history and progress |
| `mail.ts` | the mail helper call (every email) |
| `progress.ts`, `emailKey.ts` | book timeline steps; hashing an email for lookups |

`index.html` calls handlers by name (`onclick="openModal(...)"`); `main.ts` puts those on `window`.
