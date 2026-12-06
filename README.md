# Book & Chai

English reading circle across Japan. Static site (Vite + TypeScript + Tailwind) using Firebase, EmailJS and Formspree.

## Run locally

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:5173/book-and-chai/
```

Pages: `/book-and-chai/` (members) and `/book-and-chai/admin.html` (organizer).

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
`src/main.ts` in a simulated browser (jsdom), with Firebase, EmailJS and network calls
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
(needs Java; not run in CI).

- **Pull requests:** `.github/workflows/test.yml` runs the tests (and the build) on every PR to `main`, so a failure shows on the PR before merging.
- **Deploys:** `.github/workflows/deploy.yml` runs the tests before building. If any test fails, the build fails, the deploy is skipped, and the live site stays on the last good version.

## Deploy (GitHub Pages)

1. Repo -> Settings -> Pages -> Source: **GitHub Actions**.
2. Repo -> Settings -> Secrets and variables -> Actions -> **Variables**: add every `VITE_*` name from `.env.example`.
3. Push to `main`.

Note: `VITE_*` values are bundled into the public site, so `.env` separates environments; it does not keep values secret.

## Layout

```
index.html, admin.html     page markup
src/main.ts, src/style.css member site logic and styles
src/admin.ts, src/admin.css organizer dashboard
tests/                     unit tests for the member site's forms (Vitest + jsdom)
```
