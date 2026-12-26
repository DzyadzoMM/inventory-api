# inventory-api

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for DzyadzoMM/inventory-api, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

- Ticket branch: every ticket gets its own branch, created from `main`. Name it after the ticket: `ticket/01-register` for a markdown-file ticket, `ticket/12-register` for GitHub issue #12. All commits for this ticket go on this branch, never on `main`. The user merges ticket branches into `main`; never merge them yourself.
- `/implement`: before you start, create the ticket branch and switch to it. When `/implement` says to commit, commit to the ticket branch without asking which branch. Do not push.
- After `/implement` finishes a ticket, the ticket waits for the user's review. Do not mark it done.
- Mark a ticket done only after the user says the review passed. This approval also means: commit and push without asking which branch or whether to push. Then:
  1. Switch to the ticket branch. Create it from `main` only if it does not exist yet.
  2. Commit all uncommitted changes that belong to the ticket.
  3. Markdown-file ticket: set `Status: done` in the ticket file, commit this change, then push the commits.
  4. GitHub issue: push the commits first (`git push -u origin <branch>`), then close the issue (`gh issue close <number> --comment "..."`).
- Do not read the specs of finished features: closed spec issues on GitHub, or a markdown feature folder whose tickets all have `Status: done`. They describe past work and can be out of date. For the current state, read the code, `GLOSSARY.md` and `docs/adr/`. Read such a spec only when the user asks.
- Commit messages: English, Conventional Commits.
- Every commit for a ticket names the ticket:
  - Markdown-file ticket: its number and name, for example `feat: add user registration (01-register)`.
  - GitHub issue: the issue number, for example `feat: add user registration (#12)`.
