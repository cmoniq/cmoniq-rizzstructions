```bash
rizzstructions domain list --json
rizzstructions domain enable <id> --json
rizzstructions domain disable <id> --json
rizzstructions domain set <id> --stdin <<'JSON'
{
  "description": "Cross-project craft domain summary.",
  "rules": "domains/<id>/AGENTS.md",
  "rulesBrief": "Compressed rules.",
  "rulesNudge": "Short nudge.",
  "match": { "keywords": ["keyword-one", "keyword-two"] }
}
JSON
rizzstructions domain remove <id> --json
```

`domain enable <id>` materializes starter craft domains (`general-development`, `testing-and-reliability`, `requirements-engineering`, `technical-writing`, `web-design`) together with their `AGENTS.md` rule files.
