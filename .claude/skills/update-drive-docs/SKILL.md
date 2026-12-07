---
name: update-drive-docs
description: Keep the Book & Chai "Technical Guide (Latest)" and "Home Wiki (Latest)" docs in the Google Drive "Book & Chai — Workspace" folder up to date with the code on main. Reads the Drive docs through Claude in Chrome, checks every claim against origin/main (plus any CHANGES-*.md notes and merged PRs since the last sync), rewrites what is stale, and uploads the result as a new version of the same Drive file. Use when the user asks to update, sync, refresh or check the Drive docs / wiki / architecture guide, or after a batch of PRs has merged.
---

# Update the Book & Chai Drive docs

Goal: the docs in Drive describe what is **actually on `main`** today. The code is
the source of truth. Change notes (`CHANGES-*.md`) and PR descriptions are hints
about *where* to look, never proof on their own.

The docs registry (Drive IDs, what each doc covers, which code backs each section)
is in [docs-registry.md](docs-registry.md). The browser recipes for reading and
uploading are in [drive-browser.md](drive-browser.md). Read both before starting.

## 1. Gather what changed

```bash
git fetch origin main
git log -1 --format='%h %cs %s' origin/main
cat docs/drive/SYNC.md 2>/dev/null           # last synced commit, if any
```

- If `docs/drive/SYNC.md` names a commit, list what landed since:
  `git log --oneline <last>..origin/main` and
  `gh pr list --state merged --base main --limit 50 --json number,title,mergedAt,body`
  (keep PRs merged after the last sync).
- Read any `CHANGES-*.md` in the repo root that is newer than the last sync
  (on the first run, read all of them).
- Read the code on main, not the working tree: `git show origin/main:<path>`.
  Key files: `src/main.ts` and the member site modules it imports (`src/*.ts`, listed
  in README.md), `src/admin.ts`, `src/emailKey.ts`, `index.html`,
  `admin.html`, `firestore.rules`, `firebase.json`, `.env.example`,
  `.github/workflows/deploy.yml`, `package.json`, `README.md`.

## 2. Read the current Drive docs

Only the docs under **Maintained** in the registry are synced. The **Frozen**
docs (the old Architecture Guide and Home Wiki) are never edited, renamed,
moved or deleted.

For each maintained doc, fetch its text with the `/mobilebasic` recipe in
[drive-browser.md](drive-browser.md). Save what you read to
`docs/drive/<file>.before.md` in the scratchpad (not the repo) so you can diff.

Also list the workspace folders: if a new doc has appeared that is not in the
registry, tell the user and ask whether the skill should maintain it.

## 3. Audit claim by claim

Walk through each doc and sort every factual statement into:

| Verdict | Meaning | Action |
|---|---|---|
| ✅ current | Matches main | keep the wording |
| ✏️ stale | Code now does something else | rewrite from the code |
| ❌ gone | Feature/file/service removed | delete or mark as history |
| ➕ missing | On main, important, not in the doc | add it in the right section |
| ❓ not code | Community rules, meetups, roadmap, people | leave alone unless the user says otherwise |

Verify with `git grep` on `origin/main` (e.g. `git grep -n "template_" origin/main -- src`),
not from memory or the change notes. Rules claims come from `firestore.rules`.
Deployment claims come from `deploy.yml` and the README.

## 4. Write the new version

- Keep each doc's own structure, headings, tone and emoji style. Edit sections in
  place; don't turn a wiki into a changelog.
- Write Markdown (the Drive files are `.md`).
- Put a one-line `Last synced with main: <short sha> (<date>)` under the title.
- **Never** copy values from `.env` or any secret into a doc. Public identifiers
  already in the bundle (Firebase project ID, EmailJS public key/service/template
  IDs, Formspree form ID) may stay. Never add member names, emails or phone numbers.
- Start from the local copy in `docs/drive/`, but if the Drive text differs from
  it (someone edited the doc in Drive), keep their edits and tell the user.
- Save the new versions to `docs/drive/<exact Drive file name>` in the repo.
  The file name must match the Drive file name exactly, because the upload keeps it.

## 5. Show the user before uploading

These docs are **shared**, so uploading changes what other people see. Before
uploading, give the user:

- per doc: a short list of the main changes (stale → fixed, added, removed);
- anything marked ❓ that you think may be out of date but did not touch;
- the paths of the new files so they can read them.

Wait for a clear yes. Approval covers the docs shown, in this run only.

## 6. Upload as a new version

Use the **Manage versions → Upload new version** recipe in
[drive-browser.md](drive-browser.md). This keeps the same file, link and sharing,
and Drive keeps the old version, so it can be rolled back. Never delete a Drive
file or create a duplicate copy instead.

If the browser upload is refused (the extension is disconnected, or `file_upload`
rejects the path), stop and tell the user which file to upload by hand and where.

## 7. Verify and record

- Re-read each uploaded doc through `/mobilebasic` and check the new
  "Last synced" line appears.
- Update `docs/drive/SYNC.md`:

  ```
  Last synced commit: <full sha of origin/main>
  Date: <YYYY-MM-DD>
  Docs updated: <list>
  Sources used: <CHANGES files, PR numbers>
  ```

- Close the browser tabs you opened.
- Offer to commit `docs/drive/` on a branch and open a PR (follow the repo's
  usual branch → PR flow; don't commit to main directly).

## When the browser won't connect

`tabs_context_mcp` saying the extension is not connected: ask the user to run
`/chrome` and retry. After 2–3 failures, stop. Do steps 1, 3 and 4 from the local
mirror in `docs/drive/` and hand the user the files to upload.
