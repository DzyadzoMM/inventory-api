# inventory-api

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for DzyadzoMM/inventory-api, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

- After `/implement` finishes a ticket, the ticket waits for the user's review. Do not mark it done.
- Mark a ticket done only after the user says the review passed. This approval also means: commit and push without asking which branch or whether to push. Then:
  1. Create a new branch from `main` for the ticket and switch to it. Name it after the ticket: `ticket/01-register` for a markdown-file ticket, `ticket/12-register` for GitHub issue #12. All commits for this ticket go on this branch.
  2. Commit all uncommitted changes that belong to the ticket.
  3. Markdown-file ticket: set `Status: done` in the ticket file, commit this change, then push the commits.
  4. GitHub issue: push the commits first (`git push -u origin <branch>`), then close the issue (`gh issue close <number> --comment "..."`).
- Commit messages: English, Conventional Commits.
- Every commit for a ticket names the ticket:
  - Markdown-file ticket: its number and name, for example `feat: add user registration (01-register)`.
  - GitHub issue: the issue number, for example `feat: add user registration (#12)`.
