# inventory-api

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for DzyadzoMM/inventory-api, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

- Ticket branch: every ticket gets its own branch. Its base branch depends on the spec:
  - A single ticket, or a spec whose tickets go to `main` one by one: the base branch is `main`.
  - A spec whose tickets go to `main` together: the base branch is the feature branch `feature/<spec number>-<name>`, for example `feature/15-stock-accounting`. Create the feature branch from `main` before its first ticket.
- Name the ticket branch after the ticket: `ticket/01-register` for a markdown-file ticket, `ticket/12-register` for GitHub issue #12. All commits for this ticket go on this branch, never on `main` or directly on the feature branch. Only the user merges into `main`, both ticket branches and feature branches; never do it yourself.
- One ticket at a time: start the next ticket only after the review of the previous one has passed and it is closed. Create the next ticket branch from the up-to-date base branch, which must already contain the previous ticket if the next one depends on it.
- `/implement`: before you start, create the ticket branch from its base branch and switch to it. When `/implement` says to commit, commit to the ticket branch without asking which branch. Do not push.
- `/implement-spec`: implement one ticket, then stop and wait for the user's review. Continue with the next ticket only after the user says the review passed and the issue is closed.
- After `/implement` finishes a ticket, the ticket waits for the user's review. Do not mark it done.
- Mark a ticket done only after the user says the review passed. This approval also means: commit and push without asking which branch or whether to push. Then:
  1. Switch to the ticket branch. Create it from its base branch only if it does not exist yet.
  2. Commit all uncommitted changes that belong to the ticket.
  3. Markdown-file ticket: set `Status: done` in the ticket file, commit this change, then push the commits.
  4. GitHub issue: push the commits first (`git push -u origin <branch>`), then close the issue (`gh issue close <number> --comment "..."`). Close each issue right after its own review, never several at once at the end. The comment says that the review passed and names the commit.
  5. If the base branch is a feature branch: merge the ticket branch into it (`git merge --no-ff`) and push the feature branch.
- Do not read the specs of finished features: closed spec issues on GitHub, or a markdown feature folder whose tickets all have `Status: done`. They describe past work and can be out of date. For the current state, read the code, `GLOSSARY.md` and `docs/adr/`. Read such a spec only when the user asks.
- Commit messages: English, Conventional Commits.
- Every commit for a ticket names the ticket:
  - Markdown-file ticket: its number and name, for example `feat: add user registration (01-register)`.
  - GitHub issue: the issue number, for example `feat: add user registration (#12)`.
