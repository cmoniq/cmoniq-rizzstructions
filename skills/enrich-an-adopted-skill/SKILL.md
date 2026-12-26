---
name: enrich-an-adopted-skill
description: Take a native skill file of an IDE or of a third party into the playbook of rizzstructions, and give it the brief, the nudge, the priority, and the triggers that the file itself does not answer.
license: "Apache-2.0"
---

# Enrich an adopted skill

Use this skill when the user asks to adopt a native skill of an IDE or of a third party into the
playbook, or when an adopted skill is to be made to answer the work of the session.

## Safety Invariants

- The import is deterministic: `rizzstructions adopt <path-to-SKILL.md>` copies the body of the
  file into the playbook and writes the entry of the registry. Never edit the file of the IDE or
  of the third party - the copy in the playbook is the one the sessions read.
- Never adopt a skill the user wrote himself. The playbook is his, and a skill of his is served
  already.
- Always pass `--json` and read the answer. The command refuses a file without a name in its
  front matter, an id that the playbook carries already, and `--remove-native` outside the skill
  folder of an IDE.
- `--remove-native` deletes the file of the IDE. Use it only when the user asks for it.

## 1. Read the file

Read the whole file before the import. The front matter gives the name (the id of the skill in
the playbook) and the description (the fallback brief). The body tells what the work of the
skill is, and only the body tells it: the import copies the body, it does not read it.

## 2. Write the four forms

The import writes what the file carries. The four forms below are the work of the agent - the
file of a third party rarely answers them.

| Form | The question it answers | The flag |
| :--- | :--- | :--- |
| `brief` | What is this skill for? | `--brief` |
| `nudge` | What does the agent do now? | `--nudge` |
| `priority` | How early does it come when a message has no room for every text? | `--priority` |
| `triggers` | Under which work is it needed? | `--trigger` |

- The **brief** is one sentence about the work, not about the file: "write the release notes of
  a service from its changelog", not "the skill notes-release".
- The **nudge** is the imperative of the brief: "write the release notes of the service from its
  changelog". Without a nudge the brief is the nudge, and a brief that reads like a title
  becomes a title in every session.
- The **priority** is `critical`, `high`, `normal` or `low`. A skill that every session needs is
  `high`; a skill of one kind of work is `normal`; a skill that only matters when the work is
  nearly done is `low`.
- The **triggers** are a JSON object, or a list of JSON objects, with the fields
  `tools`, `pathContains`, `commandMatches` and `promptMatches`. A trigger that is too wide
  wakes the skill in every session, and a skill that is never woken is a skill that is never
  read.

## 3. Adopt

```bash
# The general layer of the playbook
rizzstructions adopt ~/.claude/skills/release-notes/SKILL.md \
  --brief "write the release notes of a service from its changelog" \
  --nudge "write the release notes of the service from its changelog" \
  --priority normal \
  --trigger '{"pathContains":["CHANGELOG.md"],"promptMatches":"release notes"}' \
  --json

# The skill belongs to a craft domain or to a project handbook
rizzstructions adopt ~/.claude/skills/release-notes/SKILL.md --domain delivery --json
rizzstructions adopt ~/.claude/skills/release-notes/SKILL.md --target acme-api --json
```

The answer names the id of the skill, the scope it was written into and the file that holds its
body. An answer with `ok: false` says why: nothing was written.

## 4. Read the result back

```bash
rizzstructions skill list --json
```

The list shows the three forms of every skill, its priority and its triggers, and the scope it
belongs to. A skill whose forms are missing says so: an imported skill without a brief never
reaches a session.

## The tool that owns its prompts

A skill of a tool that rizzstructions governs (`rizzstructions adopt <tool>`) is read-only: the
next compilation of the deck of the tool writes its words again. The command refuses the change
and names the way out - the configuration of the tool, or `rizzstructions unadopt <tool>`.
