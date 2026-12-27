```bash
# List registered project handbooks
rizzstructions targets list --json

# Describe one handbook
rizzstructions targets describe <id> --json

# Dry-run deterministic routing for a prompt, edited path, or repo name
rizzstructions targets test --text "<prompt>" --path "<relative/path>" --repo "<repo>" --json

# Validate targets.json (or a specific file with --file)
rizzstructions validate --json

# Inspect recent delivery traces
rizzstructions trace --tail 20 --json

# Check deterministic instruction adherence across session histories and archive (optionally scoped by date)
rizzstructions adherence --json
rizzstructions adherence --since 2026-12-26 --json
```
