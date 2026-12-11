---
name: deploy
description: Ship Book & Chai changes end to end without stopping to ask. Runs the tests, publishes Firestore rules to both projects when they changed, deploys and checks the test site (book-and-chai-test.web.app), commits to a branch, opens a pull request, waits for GitHub's tests, merges, watches the automatic production deploy (book-and-chai.web.app), checks it live, deletes the branch locally and on GitHub, then updates the Notion product docs for what shipped. Use when the user says deploy, ship, release, publish, put it live, push to production or /deploy. Also handles "redeploy production" (re-runs the production deploy from main) and "deploy test only".
---

# Deploy Book & Chai

Two sites, two Firebase projects, one codebase:

| | Site | Firebase project | How it deploys |
|---|---|---|---|
| Production | https://book-and-chai.web.app | `book-and-chai` | GitHub Actions on every merge to `main` (`.github/workflows/deploy.yml`) |
| Test | https://book-and-chai-test.web.app | `book-and-chai-test` | `npm run deploy:test` from this laptop |
| Rules (both) | `firestore.rules` | both | `npm run deploy:rules` (test, then production). CI never deploys rules. |

The old address `mpriya-sathyanarayanan.github.io/book-and-chai-web/` only redirects (`redirect/`), published by the same workflow.

**The user has asked for this to run by itself.** Invoking this skill is their go-ahead to commit, push, open the PR, merge it once GitHub's tests pass, deploy, and update the Notion docs for the change. Don't stop to ask between steps. Stop only at the hard stops below, and then say exactly what failed.

Tools: `gh` and `firebase` are in `~/.local/bin` (Firebase CLI logged in as the circle's admin account, `gh` as the repo owner). Use `npm run …` scripts, never ad-hoc `firebase deploy -P prod` for hosting.

## Hard stops (report and stop, change nothing more)

- Any test, type check or build fails.
- Rules don't compile, or the rules deploy fails.
- GitHub's PR check fails, or the PR has merge conflicts.
- The production deploy workflow fails, or the live check below doesn't find the new build.
- The working tree contains something that looks like a secret (`.env`, `*.json` key files, `firestore-debug.log`) staged for commit. `.env.staging` is fine (no secrets in it).
- There is nothing to deploy (clean tree and `main` already deployed): say so and stop.

Never: deploy production hosting from a laptop (`npm run deploy:prod`) unless the user explicitly asks for it in this conversation; force-push; rewrite history; add test data to production; touch the Firebase console settings.

## 1. Look at what is being shipped

```bash
cd ~/Documents/GitHub/book-and-chai-web
git fetch -q origin
git status --short
git branch --show-current
git diff --stat origin/main...HEAD; git diff --stat
```

- Uncommitted changes on `main`: create a branch first, named for the change (`feature/…`, `fix/…`, `docs/…`), e.g. `git checkout -b fix/short-name`.
- Already on a feature branch: keep it.
- Clean tree on `main`, nothing ahead of `origin/main`: nothing to ship. If the user asked to **redeploy production**, run `gh workflow run deploy.yml --ref main` and go to step 7. Otherwise stop.
- Note whether `firestore.rules` changed (`git diff --name-only origin/main -- firestore.rules` plus the working tree). That decides step 3.

## 2. Tests and both builds

```bash
npm test
npm run build:test
npm run build
```

All must pass (hard stop otherwise). `build:test` also checks the test markers: `dist/index.html` must contain `TEST SITE` and `name="robots"`; after `npm run build` the production `dist/index.html` must **not** contain `TEST SITE`.

## 3. Rules first (only if `firestore.rules` changed)

Code that needs a new rule breaks if it goes live before the rule. Publish rules to both projects before any site deploy:

```bash
npm run deploy:rules
```

Expect "released rules" twice (test, then `book-and-chai`). Rule changes must stay backward compatible with the code that's live now (transitional rules that accept old and new data shapes, tightened in a later PR).

## 4. Test site

```bash
npm run deploy:test
curl -s https://book-and-chai-test.web.app/ | grep -o 'assets/main-[^"]*\.js\|TEST SITE'
curl -s -o /dev/null -w '%{http_code}\n' https://book-and-chai-test.web.app/admin.html
```

The main script name must match `dist/assets/main-*.js` from the `build:test` just run, `TEST SITE` must be there, admin must answer 200.

## 5. Commit, push, pull request

- Stage only the change: `git add -A`, then read `git status --short` and unstage anything from the hard-stop list. `.firebase/` and `dist/` are gitignored.
- Commit message: a one-line summary, blank line, a few `-` lines saying what changed for members / the admin page. **No attribution lines**: no `Co-Authored-By`, no "Generated with Claude Code" (the user's standing rule for this repo).
- `git push -u origin <branch>`
- If no PR exists for the branch (`gh pr list --head <branch>`), create one with `gh pr create --base main --title … --body-file -`. Body: what changed, anything already deployed (rules, test site), anything left for the user (console settings, Apps Script). Again **no** "Generated with Claude Code" line.

## 6. Wait for GitHub's tests, then merge

```bash
gh pr checks <number> --watch --interval 20
gh pr merge <number> --merge
```

Only merge when every check passed. Use a merge commit (`--merge`), as the repo's history does. Then `git checkout main && git pull`. (The branch is deleted in step 9, after the live check.)

## 7. Watch the production deploy

```bash
RID=$(gh run list --workflow deploy.yml --branch main --limit 1 --json databaseId -q '.[0].databaseId')
gh run watch "$RID" --exit-status
gh run view "$RID" --json jobs -q '.jobs[]|.name+" "+.conclusion'
```

Jobs `build` and `firebase` must both be `success` (the GitHub Pages redirect is a separate workflow, `pages.yml`, that only runs when `redirect/` changes). If `firebase` succeeded suspiciously fast, the secret `FIREBASE_SERVICE_ACCOUNT_BOOK_AND_CHAI` may be missing (`gh secret list`) and the deploy was skipped: hard stop, tell the user.

## 8. Check production live

```bash
curl -s https://book-and-chai.web.app/ | grep -o 'assets/main-[^"]*\.js'
curl -s https://book-and-chai.web.app/ | grep -c 'TEST SITE'          # must be 0
curl -s https://book-and-chai.web.app/admin.html | grep -o 'name="robots"[^>]*'
curl -sL https://mpriya-sathyanarayanan.github.io/book-and-chai-web/ | grep -o 'book-and-chai.web.app' | head -1
```

Don't compare the script's file name with a local build: CI builds with the GitHub Actions variables and the laptop with `.env`, so the hashes differ even for the same code (e.g. a laptop `.env` without `VITE_MAIL_HELPER_URL` drops the mail helper code). Instead, download the live script (`curl -s https://book-and-chai.web.app/assets/main-….js`) and check it contains a string this change added (a new message, a new option such as `keepalive`), and that the workflow run's head commit is the merge commit (`gh run view "$RID" --json headSha`). Firebase Hosting can take a minute to switch: if the string is missing, wait about a minute (use a Monitor until-loop, not sleep) and check again once before calling it a failure.

## 9. Delete the branch (local and GitHub)

Only after step 8 passed, so the change is merged and live. If anything stopped earlier, keep the branch.

```bash
git checkout main && git pull -q
git branch -d <branch>                 # -d, not -D: refuses if the branch isn't merged
git push origin --delete <branch>
git fetch -q --prune
```

Never delete `main`. If `git branch -d` refuses (the branch has commits that aren't on `main`), don't force it: leave the branch and say so in the report.

## 10. Update the Notion docs

After step 8 passed (the change is live on `main`), run the **update-notion-docs** skill for what this deploy shipped, as its "Called from /deploy" section describes:

- Only the pages the change touches (its registry says which code backs which page), a Release Notes entry for this PR, a Decision Log entry only for a real choice, Roadmap moves, and **Last checked** on each page re-checked.
- Skip it when the change is docs, skills or tests only (nothing members or the organizer see changed), and say so in the report.
- Routine edits go straight in. A structural change (a new feature page, a removed section, a new database) is done only if the change clearly needs it; otherwise list it in the report as a suggestion.
- **Not a hard stop.** If Notion isn't connected or an edit fails, the deploy still counts as done: say in the report which pages weren't updated, so the user can run the skill later.

## 11. Report

A short summary for the user:
- PR number and link, merged or not
- the branch deleted (local and GitHub), or kept and why
- what went live: test site, production, rules (each: yes / skipped and why)
- the live checks that passed
- the Notion pages updated (with links), or why the docs step was skipped or failed
- anything left for the user to do by hand (Firebase console settings, mail helper redeploy in Apps Script when `mail-helper/Code.js` changed), only if this change needs it

## Variants

- **"Deploy test only"**: steps 1–4, no commit, no PR. Say the change is only on the test site and not committed.
- **"Redeploy production"** (nothing changed, site needs a refresh): `gh workflow run deploy.yml --ref main`, then steps 7–8 (no branch to delete, no docs update).
- **Rules-only change**: steps 1–3, then 5–11 as usual (CI redeploys the same site, which is harmless).
- **Emergency rollback**: don't redeploy from a laptop. Revert the bad merge with `git revert -m 1 <merge-sha>` on a branch, PR, merge (steps 5–8). If rules were part of it, publish the previous rules with `npm run deploy:rules` from the reverted tree first.
