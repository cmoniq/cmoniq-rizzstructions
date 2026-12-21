# Minimal Consumer Example

A self-contained neutral example workspace demonstrating `rizzstructions` routing with zero external dependencies.

## Layout

- `playbook/targets.json` — minimal registry with `breath-and-align` enabled and one sample project handbook (`acme-api`).
- `playbook/targets/acme-api/AGENTS.md` — concise rules for the sample service.
- `services/acme-api/README.md` — placeholder service file that triggers path-based matching.

## Try It Cold-Start

```bash
# Validate the example playbook
rizzstructions validate --config ./playbook --json

# Test deterministic routing against the sample service
rizzstructions targets test \
  --config ./playbook \
  --path "services/acme-api/README.md" \
  --text "update billing endpoint" \
  --json
```
