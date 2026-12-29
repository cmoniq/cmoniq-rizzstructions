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

# Check deterministic instruction adherence (`followed`, `not-followed`, `not-needed`, `unmeasurable`) across session histories and archive, plus per-author-session adherence-check results from `cmon-logging` archives (`checks` in JSON, `Adherence checks:` in text)
rizzstructions adherence --json
rizzstructions adherence --since 2026-12-26 --json
```

The `Adherence checks` section (`checks` array in `--json`) reads check results from the `cmon-logging` archives (honouring `--since` and `--rizz`) and reports for each check (`check`, `rizzId`, `where`):

- `failed` (`delivered` / `notDelivered`): author sessions with at least one `failed` result (even if a later retry passed), split by whether the rizz was delivered in that author session before the first counted result.
- `passed` (`delivered` / `notDelivered`): author sessions with a `passed` result and no `failed` result, split the same way (multiple runs on one landing count once per author session).
- `errors`: count of `error` check results (never counted as `failed`).
- `noAuthorSession`: count of `passed`/`failed` check results without an `author_session`. `not-applicable` results are ignored.
