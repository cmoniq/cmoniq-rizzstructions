```bash
rizzstructions reminder list --json
rizzstructions reminder enable <id> --json
rizzstructions reminder disable <id> --json
rizzstructions reminder set <id> --stdin <<'JSON'
{
  "title": "SHORT TITLE",
  "enabled": true,
  "priority": "normal",
  "forms": {
    "full": "Full instruction text read once on entry.",
    "brief": "Short version for a text that no message can hold.",
    "nudge": "One-line nudge."
  }
}
JSON
rizzstructions reminder remove <id> --json
```

`reminder enable <id>` activates an existing reminder or installs a starter pack reminder (such as `simplicity-first` or `delete-superseded-code`).
