1. Run `rizzstructions validate --json` (and pass `--project-dir <dir>` when authoring or editing a project handbook to verify cited repo paths exist and post-edit hooks/briefs stay free of unfiltered whole-repo commands) and confirm `ok: true`.
2. Run `rizzstructions targets test --text "..." --path "..." --json` to verify expected routing.
3. For visual inspection without editing risk, launch `rizzstructions ui --view-only`.
