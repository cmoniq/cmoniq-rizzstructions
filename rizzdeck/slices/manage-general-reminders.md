```bash
rizzstructions reminder list --json
rizzstructions reminder enable <id> --json
rizzstructions reminder disable <id> --json
rizzstructions reminder set <id> --stdin <<'JSON'
{
  "title": "SHORT TITLE",
  "enabled": true,
  "priority": "normal",
  "situation": "you commit a change",
  "triggers": [{ "commandMatches": "git commit" }],
  "forms": {
    "full": "Full instruction text read once on entry.",
    "brief": "Short version for a text that no message can hold.",
    "nudge": "One-line nudge."
  }
}
JSON
rizzstructions reminder remove <id> --json
```

`situation` and `triggers` are optional and belong together. With them, the reminder comes when one of the triggers matches or when the focus names it; without them, it comes with the first message and stays whatever the focus names. `"contractPhases": ["working"]` stands for the start of the work on a request.

`reminder enable <id>` activates an existing reminder or installs a starter pack reminder (such as `simplicity-first` or `delete-superseded-code`).
