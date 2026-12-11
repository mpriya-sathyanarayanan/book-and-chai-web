---
name: update-notion-docs
description: Keep the Book & Chai product docs in Notion ("Book & Chai — Product Docs") up to date with the code on main. Checks every feature page, the How it works reference pages, Technical Docs and QA & Testing against origin/main and the PRs merged since the last sync, rewrites what is stale, adds release notes, decision-log entries and roadmap moves, and sets each page's "Last checked". Use when the user asks to update, sync, refresh or check the docs / Notion / product docs / wiki, or after a batch of PRs has merged.
---

# Update the Book & Chai product docs (Notion)

Goal: the Notion docs describe what is **actually on `main`** today. The code is the
source of truth. PR descriptions and change notes only say *where* to look.

The registry (page and database IDs, what each page covers, which code backs it) is in
[notion-registry.md](notion-registry.md). Read it first.

The Google Drive docs (Technical Guide, Home Wiki) were **frozen on 2026-12-11**: they
say "Moved to Notion" at the top. Never update them again unless the user asks.

## 1. Gather what changed

```bash
git fetch origin main
git log -1 --format='%h %cs %s' origin/main
git log --oneline <last>..origin/main            # <last> = "Last synced with main" on the top page
gh pr list --state merged --base main --limit 50 --json number,title,mergedAt,body
```

The last synced commit is the **"Last synced with main: `<sha>`"** line at the top of the Notion top page (see the registry). Keep the PRs merged after it. Read the code on main, not the working tree:
`git show origin/main:<path>`, `git grep -n "<text>" origin/main -- src mail-helper`.

Skip docs-only PRs (they change nothing members see).

## 2. Decide which pages each PR touches

Use the "Backed by" column in the registry. Typical mapping:

| Change in | Pages to check |
|---|---|
| `src/i18n.ts` (wording) | every feature page that quotes that text (search Notion for the old wording) |
| `mail-helper/Code.js`, `src/mail.ts`, `src/emailSwitchList.ts` | Email guide, Emails & email switches, the feature that sends it |
| `firestore.rules` | Who can do what, Technical Docs → Data model, the feature's Data & permissions |
| a limit or timing constant | Limits & timings + the feature page |
| `admin.html`, `src/admin/` | Admin page |
| status / history logic | Statuses, Book status & handoff, My Requests |
| a new feature | a new Features page (copy the template below) |

## 3. Read before editing

Fetch each affected page with the Notion `fetch` tool. Sort every statement into
✅ current · ✏️ stale · ❌ gone · ➕ missing · ❓ not code (community, roadmap ideas,
people: leave alone unless the user says otherwise). Verify with `git grep` on
`origin/main`, never from memory.

## 4. Edit in Notion

- Make the smallest edit (`update-page` with `update_content`).
- **Write for a non-technical reader** (the user asked for this on 2026-12-11). Pages
  are plain-language **tables**, built around situations ("when this happens… who
  sees what… who gets an email"), not BR-n lists or code terms. Feature page layout:
  1. a blue callout: what it is, in two sentences;
  2. tables such as *How it works* (step / does / sees / email), *Who sees what*
     (columns per person: requester, owner, visitor, member, organizer), *Visitor vs
     member*, *Messages you might see*, *Emails* (email / who gets it / circle copy /
     switch), *Common questions* (question / answer);
  3. a short numbered **Rules** list in plain words;
  4. two toggles at the end: **✅ How to check it works (for testing)** (Given / When /
     Then table) and **🔧 For developers** (file names, collections, keys, constants).
     Code words go **only** in the developer toggle.
- Quote on-screen text **exactly** as `src/i18n.ts` (English) has it.
- When a change touches a request's steps, also update **How it works → A book
  request, step by step** (requester vs owner at each step).
- On every page you re-checked, set the properties `Last checked` (short sha of
  origin/main) and `Last checked on` (today). For plain pages, update the
  "Checked against code …" line.
- **Never** write `.env` values, secrets, or real members' names, emails, phone numbers
  or Member IDs. Test values (BC-TEST-…, +readerN aliases) are fine.

## 5. Planning & history

- **Release Notes:** one entry per release (a group of related PRs merged together):
  title, Date, PRs, Area, What changed (plain words), Organizer to-do (rules to publish,
  mail helper to redeploy, settings).
- **Decision Log:** only for a real choice (a service, a rule, a trade-off): context,
  decision, consequences, alternatives.
- **Roadmap:** move items to Shipped when they're on main; add shipped tech work.
  Never change community items (members, meetups, Instagram) without asking.

## 6. Show the user

The docs are the circle's shared reference. Before large rewrites (a page's structure,
deleting a section, a new database), describe the change and wait for a yes. Routine
syncs (wording, new rules, new release notes, Last checked) need no extra approval
once the user asked for a sync.

## 7. Record

Update the **"Last synced with main: `<short sha>` (<date>)"** line at the top of the
Notion top page. The sync record lives in Notion, so a sync needs no commit or PR.

## Called from /deploy

The deploy skill runs this after production is live. Then:

- Scope it to the PR just shipped (its diff and description), not a full audit. Still
  read the code on `origin/main` for every claim.
- Don't stop to ask: routine edits go straight in. Structural changes (new feature
  page, removed section, new database) only when the PR clearly needs them; otherwise
  hand them back to the deploy report as suggestions.
- Skip docs-, skill- or test-only PRs.
- Return a short list of the pages changed (with links) for the deploy report. If
  Notion isn't reachable, return that instead; the deploy still counts as done.

## New feature page template

Create it in the Features database (data source in the registry) with properties
Status, Area, Users, Sends email, Summary, Key PRs, Code, Last checked, Last checked on,
and the layout described in step 4. Then add it to the Email guide / Statuses /
Who can do what / Limits & timings where it applies.

## When Notion isn't reachable

If the Notion tools are missing, ask the user to check `/mcp` (Notion connector, signed
in as the Book & Chai Notion account) and restart the session. Don't fall back to Drive.
