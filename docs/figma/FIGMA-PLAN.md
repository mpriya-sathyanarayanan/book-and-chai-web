# Figma plan — Book & Chai (handoff notes)

Started 2026-12-07. Goal: a Figma file with every feature and screen, so a newcomer can
see which components the product has and where they live in the code.

## Status

**Figma file:** https://www.figma.com/design/U8sVRtTpHokmJyVoVToyRc (Design file "Book & Chai — Design", in the team drafts).
The link first shared (`figma.com/make/x6ElvfUJ9y1p7nlFpEKoDm/Chai-Book`) is a Figma **Make** file, which the Figma tools
cannot edit, so Claude made this Design file on 2026-12-07.

To continue, tell Claude: *"Continue the Figma plan in docs/figma/FIGMA-PLAN.md"*.

- [x] Figma connector added to the Claude account (`claude mcp list` → `claude.ai Figma ✔ Connected`)
- [x] Restart Claude Code so the Figma tools load in the session
- [x] Share the Figma file link with Claude
- [x] Check what the Figma plan allows (see "Plan limits" below)
- [x] Build the **Read me** page
- [x] Build **Foundations**: 15 colour variables + 2 radius variables (collection "Book & Chai", with CSS code syntax), 3 shadow effect styles, 14 text styles, specimen sheet
- [x] Build **Components**: 17 components / component sets (list below)
- [x] Import **Screens**, part 1: English home page, logged out, at 1440 and 390 (html.to.design plugin, web address import, 2026-12-07). Section "Screens · Home" on page 3.
- [x] Screens, part 2 (built by Claude from index.html + src/main.ts, 2026-12-07, desktop 1440, English):
  section **"Screens · Pop-ups"** (11 frames: Log in, Join form, Join ID issued, Request (logged in), Request sent,
  Add a book (logged in), Add a book published + share, Report status, Book progress, Mail & Handoff, Contact) and
  section **"Screens · Logged in"** (My page: Notifications, My books, Requests, Favourites; uses `my-tabs` instances).
- Scope decided by the user: **website only, English only**. No 日本語 screens, no Admin.

### Left to do (stopped at the Figma monthly tool-call limit, 2026-12-07)

0. **"Not in this file yet" note** on the Screens page, next to "Screens note" (the user may have pasted it by hand; check first):
   home page logged in; mobile (390) pop-ups and My Page; toasts; join pop-up and empty states;
   My Page confirm steps (delete book, cancel request, "Did you send the email?"). Left out on purpose: 日本語 and Admin.
1. **Logged-in home page:** copy frame `Home · EN · Desktop (1440)` (id 9:535) into "Screens · Logged in" and change:
   header `Log in` text (9:554) → `My page` + rust `member-badge` "2"; hide `button.guest-only` (9:577) and
   `p.guest-only` (9:583); make `button.hero-add` (9:581) primary indigo; hide the fixed `Log in` ticker bar;
   on book cards set the 0.5-opacity buttons to full opacity, remove their lock icons, add the ☆ `book-fav`.
2. **Component labels must match the live site:** `book-btn` Primary → "Request →", Secondary → "Waitlist →",
   Link → "Report status"; same in `book-card` variants, and the My book card button → "Manage in My page".
   Also the Flows footer: "Confirm status" → "Report status".
3. **Blank close ✕** on the first frame of each batch (ids 17:3, 18:2, 19:3): replace the ✕ text with an icon.
4. **My page tab counts** in the 4 logged-in frames: override the `my-tabs` counts to match the cards shown (2 / 2 / 2 / 2).
5. **Read me page:** it still says the Screens page has 日本語 and Admin; change to "website, English, desktop".
- [x] Draw **Flows** (page 3, frame "Flows" right of the screens, 2026-12-07): 1 Join and log in, 2 Request and hand-off, 3 Book progress. Each step names who does it and the pop-up / CSS id
- [ ] Optional: a repo/Drive "component guide" (component → CSS class → where used), kept in sync by the `update-drive-docs` skill

### Plan limits (checked 2026-12-07)

- Starter (free) plan, **View** seat. Claude **can** write to the canvas (`use_figma` works on files in the team drafts).
- **3 pages per file** → pages are: `📖 Read me`, `🎨 Foundations + 🧩 Components`, `🖥 Screens + 🔀 Flows`.
- Figma MCP tools are capped at **20 calls a month** on View seats. Figma's docs say write tools are exempt, but in practice
  `use_figma` calls counted too: the limit was hit on 2026-12-07 after about 20 `use_figma` calls. Plan each session's calls carefully
  and batch work into few, large calls.

### What is in the file

| Page | Contents |
|---|---|
| 📖 Read me | Frame "Read me": what Book & Chai is, "the code on main wins", page guide, where things live in the code |
| 🎨 Foundations + 🧩 Components | Frame "Foundations" (x 0): colours, type, radius, shadows, focus ring. Components to its right (x 1600), each with a title + CSS class |
| 🖥 Screens + 🔀 Flows | "Screens note" + section "Screens · Home" (Home · EN · Desktop (1440), Home · EN · Mobile (390)). Layer names are HTML tags + CSS classes. Frame "Flows" to the right |

Components (Figma name → CSS class):
`btn` (Style × Size, editable Label) · `book-btn` (Primary / Secondary / Primary locked / Link / Share) · `status-dot` (Available / Requested / Borrowed) ·
`pill` · `stamp` (Pass along / Lend / My book) · `counter` (member-badge / my-tab-count) ·
`header-controls` (member-btn logged out / in, icon-btn, menu-btn, lang-toggle EN / 日本語) · `tier-btn` (Default / Active) ·
`form-field` (Input default / focus / error, Select, Textarea, Search) · `section-heading` · `book-card` (Logged out locked / Logged in / My book / Shared link) ·
`step-card` · `tier-card` (Pass along / Lend) · `pledge-card` · `faq-item` (Open No / Yes) · `my-tabs` (4 active states) · `lock-pop`

Not yet drawn as components: `site-header` and `site-footer` as whole bars, `hero`, `handoff-card`, `filter-bar`, `shelf-pager`,
`login-ticker`, `join-popup`, toasts, the 9 pop-ups, Admin. These are easier to get from the imported screens.

## Approach

1. **Don't redraw by hand.** The live site is the real design. Import it with the Figma plugin
   **html.to.design**: desktop width (1440) and mobile width (390), in EN and 日本語, plus each
   pop-up opened one at a time.
2. Clean up: turn repeated pieces into Figma **components** and colours into **variables**.
3. **The code on `main` wins.** If Figma and the site disagree, the site is right; update Figma.
4. Name each Figma component after its CSS class (e.g. `book-card`) so it is easy to find in the code.

## File structure

| Page | Contents |
|---|---|
| 📖 Read me | What Book & Chai is, how the file is organised, "code on `main` wins" |
| 🎨 Foundations | Colours, fonts, radius, shadows, focus ring |
| 🧩 Components | Every reusable piece with its states and CSS class name |
| 🖥 Screens | Home page, the 9 pop-ups, My Page tabs, Admin — desktop and mobile |
| 🔀 Flows | Join → get ID → log in → request book → hand-off |

On the free plan (limited pages per file): put Foundations + Components on one page and Screens + Flows on another.

## Foundations (from `src/style.css`, `tailwind.config.js`)

| Name | Hex | CSS variable |
|---|---|---|
| Ink | `#161B26` | `--bc-ink` |
| Text | `#3B4252` | `--bc-text` |
| Muted | `#5F6577` | `--bc-muted` |
| Line | `#E4E6EE` | `--bc-line` |
| Soft background | `#F6F7FA` | `--bc-soft` |
| Indigo (main) | `#1E2A4A` | `--bc-green` |
| Indigo dark | `#121A2E` | `--bc-green-dark` |
| Indigo tint | `#ECEFF6` | `--bc-green-tint` |
| Saffron | `#E0A526` | `--bc-gold` |
| Saffron text | `#8A5A00` | `--bc-gold-ink` |
| Saffron tint | `#FBF3DF` | `--bc-gold-tint` |
| Rust (accent) | `#B4532F` | `--bc-rust` |
| Rust tint | `#FBEEE8` | `--bc-rust-tint` |

(The `--bc-green*` names hold the indigo colour since the "Midnight & Saffron" redesign.)

- **Fonts:** Inter for English text, Noto Sans JP for Japanese, Newsreader only for the "Book & Chai" wordmark
- **Radius:** 16px (`--bc-radius`)
- **Shadows:** `--bc-shadow-sm`, `--bc-shadow`
- **Focus ring:** 2px indigo outline, 3px offset

## Component list (from `index.html`, `src/style.css`, `src/main.ts`)

**Basic pieces**
- **Buttons:** `btn` (primary / outline / light; `btn-sm` / `btn-lg`), `icon-btn`, `menu-btn`, `tier-btn`, book-card buttons (`book-btn-primary` / `-secondary` / `-link` / `-share`), `text-link`, `link-quiet`
- **Labels & counters:** `pill` + `status-dot` (Available / Requested / Borrowed), `member-badge`, `my-tab-count`
- **Form fields:** text input, select, textarea, inline error, hint text

**Page sections** (in page order)
- **Header** (`site-header`): logo (`brand-mark`), Log in button with badge (`member-btn`), Log out, Contact, EN/日本語 switch (`lang-toggle`)
- **Small messages:** `login-ticker`, `join-popup` (lower-right join pop-up for visitors), toast messages
- **Hero** (`hero`, `hero-ctas`, video slot `video-slot`)
- **Section heading:** `eyebrow`, `section-title`, `section-intro`
- **How it works:** `step-card`
- **Two tiers:** `tier-card` (Lend / Pass along, with `stamp-lend` / `stamp-pass`)
- **Shelf / catalog:** `book-card` (normal, locked `is-locked` + `lock-pop`, favourite `book-fav`), `filter-bar` (search + status filter), `shelf-pager`, empty state, shared-book banner, `shelf-add` button
- **Pledge:** `pledge-card`
- **Hand-off:** `handoff-card`
- **FAQ:** `faq-item`
- **Footer:** `site-footer`

**Pop-ups (9)**
1. Request book (`request-modal`)
2. Add book (`add-book-modal`), plus the "share" success view
3. Join / Invite (`invite-modal`), plus the "here is your ID" view
4. Confirm status (`confirm-status-modal`)
5. Log in (`login-modal`)
6. My Page (`my-page-modal`), with tabs Notifications / My books / Requests / Favourites (`my-tabs`, `my-card`, delete confirm)
7. Progress (`progress-modal`: `progress-steps`, `progress-history`)
8. Mail options (`mail-modal`: `mail-opt`)
9. Contact (`contact-modal`)

**Admin (`admin.html`, `src/admin.ts`)**
- Organizer sign-in (`gate-screen`)
- Dashboard (`dashboard`)
- Follow-up panel, test books, data table, toast

## Screens to capture

- Home page: desktop + mobile × EN + 日本語 × logged out + logged in
- Each of the 9 pop-ups (and their success / error states)
- My Page: each of the 4 tabs
- Admin: sign-in + dashboard
