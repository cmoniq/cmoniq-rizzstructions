```bash
# Upsert or remove a project handbook
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```
