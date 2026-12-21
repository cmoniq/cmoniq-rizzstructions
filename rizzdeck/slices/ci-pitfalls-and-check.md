- **Do not treat conditional instructions only as negative warnings.** Pre-command *"don't do X"* guards help for destructive or wrong-tool reflexes, but the highest leverage comes from `tool.after` + `outputMatches` transitions that explain the current state and next step.
- **Do not leave windows open past their step.** Match `until` to the completing command/phase or `"step-end"`/`"turn-end"`; an instruction left open for `"scope-end"` behaves like always-on ballast.
- **Do not omit `fullFile`, `brief`, or `nudge`.** All three forms are required and must state the same facts at different lengths — `brief` names the state and next action in one sentence; `nudge` stays around ten words.
- **Validate and compile after every edit:**
  ```bash
  rizzler validate
  rizzler compile
  rizzler compile --check
  rizzstructions validate --json
  ```
  Fix any missing `files/<id>.md`, unknown condition name, or drift until every check exits `0`.
