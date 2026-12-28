```bash
# Inspect any project directory read-only (git root, nested monorepo subdir, or plain folder)
# and print exact playbook authoring and verification commands
# (also lists hook, CI and release procedures and proposes conditional instructions)
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Upsert or remove a project handbook
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```

A skill of a domain or handbook comes along with it, or it waits for its situation. Give the entry a
`situation` ("you fix a bug") and `triggers` when only a part of the work needs the skill: the rules
then list it, and it arrives when a trigger matches or the focus names it. Prefer `pathContains` and
`commandMatches`. Use `requestMatches`, the agent's own record of an open request, when no file and no
command shows the situation.
