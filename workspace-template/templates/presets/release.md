---
label: Generate release info
when: Merged: find what the release needs.
---
Write this ticket's RELEASE INFO. Read CLAUDE.md, REPOS.md, the plan {{planPath}} and templates/release-info.md (the rules and what each line covers) in {{hq}} first.
{{branches}}
Find what the release needs from the ticket's merged work: git log and diff of each branch against its base (or of its merge into the base), and its pull request.
Look for: new or changed configuration and environment variables (in every place the services read them), secret references, database migrations and seed data, runtime data and scripts, search index mappings or data formats, library and API or event version changes, and deploy order.
Read {{key}} with {{trackerTools}} too, including comments, for manual steps already mentioned.
Write {{releasePath}} in {{hq}}: first the RELEASE INFO block exactly as in the template, every line filled and "none" where nothing applies, never a secret value (name the secret's path and where the value comes from).
Below it, an "Evidence" list: for each line that is not none, the repo, file:line or commit it comes from; and "Open" for anything you could not decide.
Change no code and do not post to {{tracker}}; show me the block and ask before posting it as the RELEASE INFO comment.
