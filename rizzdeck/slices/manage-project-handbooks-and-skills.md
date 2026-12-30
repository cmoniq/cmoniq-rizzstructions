```bash
# Print the read-only guide for the handbook of a project (git root, nested monorepo subdir, or plain
# folder): its procedures, its rule files and the exact commands that write and verify.
# A directory that only holds projects gets the list of them instead
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Check what is still open: a handbook matches, its paths exist, every placeholder of the templates is
# replaced, every section of a rule file has a quote or a reason, every quote occurs in its file, every
# file, folder and command at which a rule may belong has a quote or a reason, every rule that would have
# shown up at many of the last commits has a reason, and every conditional instruction arrives for its
# `example`; exit code 0 means that nothing is open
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
one place: `{ "file": "AGENTS.md", "quote": "<the rule>", "path": "<file or folder>" }`, or `"command"` or
`"text"` in place of `"path"`. A `"text"` is for a rule about what an agent writes: characters that stand in every
forbidden line and in no allowed one. The quote then arrives after a call has written them, and only in a git
repository. `targets set` writes the conditional instruction that shows the quote there, and it completes a quote
that begins or ends inside a sentence or a table row. A section without such
a rule gets `{ "file": "AGENTS.md", "section": "<the heading>", "reason": "<why>" }`; a file without a heading,
or a folder whose rule files hold no such rule, gets the same without `"section"`. Once every section has its
answer, `--check` asks about the files, folders and commands at which no rule shows up. Read the sections that it
names again. Then add the rule that belongs there, or `{ "path": "<file or folder>", "reason": "<why>" }`, or the
same with `"command"` in place of `"path"`.

A rule belongs to one step of the work, such as running a command or writing a text. When a rule would have shown
up at many of the last commits, `--check` asks for that step. Give the rule the `command`, the `path` or the `text`
of the step. If every change at its place needs the rule, keep the place and add `"reason": "<why>"` to the rule.

Give every other conditional instruction of a handbook that waits for a command, a path or a written text the
case at which it has to arrive: `"example": { "command": "npm run migrate" }`,
`"example": { "path": "src/api/orders.ts" }` or `"example": { "text": "const id = value as any" }`. `--check` tries the conditional instruction with it.

A skill of a domain or handbook comes along with it, or it waits for its situation. Give the entry a
`situation` ("you fix a bug") and `triggers` when only a part of the work needs the skill: the rules
then list it, and it arrives when a trigger matches or the focus names it. Prefer `pathContains` and
`commandMatches`. Use `requestMatches`, the agent's own record of an open request, when no file and no
command shows the situation.
