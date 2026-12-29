1. Run `rizzstructions validate --json` (and pass `--project-dir <dir>` when authoring or editing a project handbook to verify cited repo paths exist and post-edit hooks/briefs stay free of unfiltered whole-repo commands) and confirm `ok: true`.
2. After a change of a project handbook, run `rizzstructions onboard <dir> --check` until it ends with exit code 0; every open step comes with its cause and the next command.
3. Run `rizzstructions targets test --text "..." --path "..." --json` to verify the routing of a prompt or a path.
4. For visual inspection without editing risk, launch `rizzstructions ui --view-only`.
