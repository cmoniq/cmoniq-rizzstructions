Commands resolve the playbook directory in this order:
1. `--config <dir>`
2. `$RIZZSTRUCTIONS_CONFIG_DIR`
3. `~/.config/rizzstructions` (when it contains `targets.json`)
4. `~/.config/opencode`

Always pass `--json` on read/mutation commands to receive machine-readable JSON on stdout while keeping human notes on stderr.
