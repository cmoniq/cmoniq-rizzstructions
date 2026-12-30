- **Do not treat conditional instructions only as negative warnings.** Pre-command *"don't do X"* guards help for destructive or wrong-tool reflexes, but the highest leverage comes from `tool.after` + `outputMatches` transitions that explain the current state and next step.
- **Do not leave windows open past their step.** Match `until` to the completing command/phase or `"step-end"`/`"turn-end"`; an instruction left open for `"scope-end"` behaves like always-on ballast.
- **Do not use CLI-moment aliases in `on` or unnested predicates on `trigger`.** Always use canonical engine events (`tool.before`, `tool.after`, `session.created`, etc. — never `pre-tool`/`post-tool`) and nest `tools`, `pathContains`, `namesPath`, `addsText`, `commandMatches`, `outputMatches`, `promptMatches`, and `contractPhases` inside `trigger.when`.
- **Do not cite playbook-internal paths inside `forms`.** Referencing `targets/<id>/AGENTS.md`, `domains/<id>/AGENTS.md`, or `~/.config/rizzstructions/...` is refused by `rizzstructions validate` so agents never search user repos for playbook config files.
- **Do not omit `fullFile`, `brief`, or `nudge`.** All three forms are required and must state the same facts at different lengths — `brief` names the state and next action in one sentence; `nudge` stays around ten words.
- **Validate and compile after every edit:**
  ```bash
  rizzler validate
  rizzler compile
  rizzler compile --check
  rizzstructions validate --json
  ```
  Fix any missing `files/<id>.md`, unknown condition name, or drift until every check exits `0`.
