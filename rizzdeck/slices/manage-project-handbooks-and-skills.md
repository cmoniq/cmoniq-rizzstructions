```bash
# Inspect any project directory read-only (git root, nested monorepo subdir, or plain folder)
# and print exact playbook authoring and verification commands
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Upsert or remove a project handbook
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```
