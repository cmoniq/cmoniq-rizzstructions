```bash
# Print the read-only guide for the handbook of a project (git root, nested monorepo subdir, or plain
# folder): its procedures, its rule files and the exact commands that write and verify.
# A directory that only holds projects gets the list of them instead
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Check what is still open: a handbook matches, its paths exist, every placeholder of the templates is
# replaced, every section of a rule file has a quote or a reason, every quote occurs in its file, and
# every conditional instruction arrives for its `example`; exit code 0 means that nothing is open
rizzstructions onboard <dir> --check [--config <dir>] [--json]

# Write or remove a project handbook; `targets set` replaces the whole handbook, so change a part of
# one in the `targets.json` of the playbook and run `rizzstructions onboard <dir> --check`
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```

A rule that the project already has goes into the list `ruleFiles` of the document, word for word and with
one place: `{ "file": "AGENTS.md", "quote": "<the rule>", "path": "<file or folder>" }`, or `"command"` in place
of `"path"`. `targets set` writes the conditional instruction that shows the quote there. A section without such
a rule gets `{ "file": "AGENTS.md", "section": "<the heading>", "reason": "<why>" }`; a file without a heading,
or a folder whose rule files hold no such rule, gets the same without `"section"`.

Give every other conditional instruction of a handbook that waits for a command or a path the case at which
it has to arrive: `"example": { "command": "npm run migrate" }` or
`"example": { "path": "src/api/orders.ts" }`. `--check` tries the conditional instruction with it.

A skill of a domain or handbook comes along with it, or it waits for its situation. Give the entry a
`situation` ("you fix a bug") and `triggers` when only a part of the work needs the skill: the rules
then list it, and it arrives when a trigger matches or the focus names it. Prefer `pathContains` and
`commandMatches`. Use `requestMatches`, the agent's own record of an open request, when no file and no
command shows the situation.
