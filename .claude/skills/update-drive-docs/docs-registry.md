# Drive docs registry

Workspace folder: **Book & Chai — Workspace**
`https://drive.google.com/drive/u/0/folders/1zLNFtZbffh9SO332vjIL-C6NkgEgrQ88`

| Subfolder | Folder ID | Contents (2026-12-05) |
|---|---|---|
| (workspace root) | `1zLNFtZbffh9SO332vjIL-C6NkgEgrQ88` | Home Wiki (Latest), old Home Wiki |
| 01 — Architecture & Tech Stack | `1Vi8YAEvaqHXcxxVgxz4BTvHyeS1aSpRR` | Technical Guide (Latest), old Architecture Guide |
| 02 — Community Operations & Playbooks | `1RlHTnWcE4_t-pxZ565ggPo6FV57a9kMf` | empty |
| 03 — Growth, Branding & Meetups | `1zcdf61oqKaJqPGd1DUIcPrldm6cAvwhs` | empty |

If a new doc appears in any of these folders, ask the user before adding it here.

---

## Maintained: Technical Guide (Latest)

- **Drive file name:** `Book & Chai — Technical Guide (Latest).md`
- **File ID:** `18ujaIXg-MeqyuySDdxQnFjPDHdkk_6cD`, in folder 01
- **Read:** open `https://docs.google.com/document/d/18ujaIXg-MeqyuySDdxQnFjPDHdkk_6cD/edit` once, then `/mobilebasic`
- **Local copy:** `docs/drive/Book & Chai — Technical Guide (Latest).md` (the file to edit and upload)
- **Created:** 2026-12-05 from main `c89bf13`
- **Audience:** whoever maintains the site. Every section is code-backed.

| Section | Check against |
|---|---|
| Header table (URLs, repo, Firebase project, data root) | `vite.config.ts` `base`, `index.html` `og:url`, `git remote -v`, `.firebaserc`, `VITE_APP_ID` in `.env.example` |
| 1. What the site does | `index.html`, `src/i18n.ts` (strings), `src/shelf.ts` (`renderBooks`), `src/requests.ts`, `src/status.ts`, `src/share.ts`, mail modal prices in `index.html` |
| 2. Tech stack | `package.json`, `vite.config.ts`, Firebase init in `src/firebase.ts` / `src/admin.ts`, email switches (`src/emailSwitchList.ts`); Formspree was removed in Dec 2026 |
| 3. Configuration | `.env.example` and the `env:` block of `.github/workflows/deploy.yml`. **Names only, never values** |
| 4. Data model | `firestore.rules` (collections, who reads/writes, `validMove`, allowed `lastEvent` values), field lists in the `src/*.ts` modules that write them |
| 5. Key flows | `submitInviteRequest`, `claimMemberEmail`, `issueFreeMemberId`, `submitNewBook`, `submitBookRequest`, `submitConfirmStatus`, `withTimeout` / `SAVE_TIMEOUT_MS` |
| 6. Organizer page | `admin.html`, `src/admin.ts` + `src/admin/*.ts` (tabs, cards, `INACTIVE_DAYS` in records.ts, housekeeping.ts, delete member in actions.ts) |
| 7. Security model | `firestore.rules`, `src/emailKey.ts`, `escapeHtml` in `src/util.ts`; known limits from the latest `CHANGES-*.md` |
| 8. Develop & deploy | `README.md`, `package.json` scripts, `deploy.yml`, `firebase.json` |
| 9. Not yet tested / 10. Ideas | latest `CHANGES-*.md`; drop an item once main or the user shows it's done |

Bump the `Last synced with main:` line on every update.

---

## Maintained: Home Wiki (Latest)

- **Drive file name:** `Book & Chai — Home Wiki (Latest).md`
- **File ID:** `1TMoKyN4P8glcDcydxFzYa4xlyHUc1GHq`, in the workspace root
- **Read:** open `https://docs.google.com/document/d/1TMoKyN4P8glcDcydxFzYa4xlyHUc1GHq/edit` once, then `/mobilebasic`
- **Local copy:** `docs/drive/Book & Chai — Home Wiki (Latest).md`
- **Created:** 2026-12-05 from main `c89bf13`, as the successor to the old Home Wiki
- **Audience:** organizers. Plain language, no code detail; it links to the Technical Guide for that.

| Section | Check against | Rule |
|---|---|---|
| Quick links | `vite.config.ts` base, `index.html` `og:url`, `git remote -v`, services in use | code-backed |
| Tab 1: Two-tier shelf, pledge | `tier_*` and `pledge_*` strings in `src/i18n.ts` (English) | code-backed; "Why Book & Chai exists" is not code, so leave it |
| Tab 1: Who can update / Membership | `submitConfirmStatus`, `verifyExistingMember`, `claimMemberEmail` | code-backed |
| Tab 2: How it works, member journey, organizer page, admin routine | `src/*.ts` member site modules, `src/admin.ts` + `src/admin/`, `firestore.rules`, `deploy.yml` | code-backed; routine items about Gmail/EmailJS quota are not code, so keep them |
| Tab 3: Japan Post playbook | `mail_*` strings in `src/i18n.ts`, mail modal in `index.html` | prices follow the site; real-world price changes are the user's call |
| Tab 4: Roadmap | merged PRs, latest `CHANGES-*.md` ("Ideas for later") | add 🟢 DONE rows for shipped tech work, and move PLANNED tech items to DONE once on main. **Never** change community items (members, meetups, Instagram) without asking |

Bump the `Last synced with main:` line on every update.

---

## Frozen: do not edit, rename, move or delete

The user asked (2026-12-05) to leave these exactly as they are. They describe the
earlier single-file site and stay for history. Don't read them during a sync, except
when the user asks for something from them.

| Doc | File ID | Folder |
|---|---|---|
| `Book & Chai — Project Documentation & Architecture Guide.md` | `1ZQBrWiKg84X4tJU-8LTbrwMW4Aod9Vq_` | 01 |
| `Book & Chai — Home Wiki (Notion/Confluence Template).md` | `13Bd3BcKCZCxyb17ecGYmyBslOv4xHNc0` | workspace root |
