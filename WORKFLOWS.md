# rizzstructions — Workflows

How people and agents use `rizzstructions` to write, deliver and judge the instructions of agents. [DESIGN.md](./DESIGN.md) describes the screens, and
`05_documentation/06_design/user-workflows.md` describes the form of this file.

---

## `WF-RIZ-01` — Change the rules that agents get, in the Studio

- **Kind:** `ui`
- **Traces to:** `SRQ-RIZ-002`, `SRQ-RIZ-008`, `SRQ-RIZ-025`, `SRQ-RIZ-044`
- **Actor & surfaces:** Developer · `rizzstructions ui` on Desktop (`1280px`), IDE side pane (`520px`, `/?embed=pane`), narrow touch (`375px`)
- **Trigger:** The developer wants to read, add or change a rule, a handbook or a skill
- **Interaction budget:** `1` click to choose a tab, `1` to test the draft, and `1` to save it
- **Success criterion:** The changed rule is saved, or the draft is still there with the reason why it was refused
- **Proof:** `test/ui-studio.test.ts` (`WF-RIZ-01`), `test/ui-editing.test.ts` (`WF-RIZ-01`), `test/ui-scopes.test.ts` (`WF-RIZ-01`), `test/ui-domains.test.ts` (`WF-RIZ-01`), `test/ui-skills.test.ts` (`WF-RIZ-01`), `test/studio-new-instruction.test.ts` (`WF-RIZ-01`), `test/view-only.test.ts` (`WF-RIZ-01`), `test/view-only-tabs.test.ts` (`WF-RIZ-01`), `test/ui-embed-deep-link-uilink.test.ts` (`WF-RIZ-01`)
- **Connections:** `rizzstructions -> logs (file)`
- **Map view:** `ops`

| Step | Place | Affordance (Mouse / Keyboard) | UI State & Feedback | Moment | Next Place |
|---|---|---|---|---|---|
| 1 | `/` Tabs | Open the page and choose a tab | The rules of the tab appear | 1. Author / Configure | `/` Chosen tab |
| 2 | `/` Chosen tab | Change, add, reorder or remove a rule | `unsaved edits` appears, and nothing is saved yet | 1. Author / Configure | `/` Chosen tab |
| 3 *(opt)* | `/` `Handbooks & Manuals` or `Skills` | Enter a sample prompt or path, and click `Test` or `Preview` | The page shows what an agent would get from the draft | 2. Inspect / Verify | `/` Chosen tab |
| 4 | `/` Top bar | Click `Save & Apply` | A message confirms it, and `unsaved edits` disappears | 1. Author / Configure | `/` Chosen tab |

**Variants**

| Tab or mode | What it holds |
|---|---|
| `General` | Reminders for every session |
| `Handbooks & Manuals` | The rules of one project, or the manual of one tool |
| `Craft Domains` | The rules for one kind of work |
| `Prompt Matrix` | All rules in one table; the rules of other tools are read only |
| `Skills` | Longer texts with their own triggers |
| `--view-only` | All of it to read, without a way to change it |

- **Recovery & edge branches:**
  - **The save is refused:** A red message names the rule and the field, and the draft stays → correct it and rejoin Step 4.
  - **The text of a skill cannot be written:** The message and `unsaved edits` stay → repair the cause and rejoin Step 4.
  - **The page is no longer allowed to save:** Nothing is changed → copy your text, reload the page and rejoin Step 1.

---

## `WF-RIZ-02` — Look up what the Cmoniq tools tell the agents

- **Kind:** `ui`
- **Traces to:** `SRQ-RIZ-081`, `SRQ-RIZ-082`
- **Actor & surfaces:** Developer · `rizzstructions ui` on Desktop (`1280px`), IDE side pane (`520px`, `/?embed=pane`), narrow touch (`375px`)
- **Trigger:** The developer wants to know which instructions a tool sends, and when it last did
- **Interaction budget:** `1` click to open the tab, and `1` to open an instruction
- **Success criterion:** The developer sees the text, the moment and the last delivery of the instruction
- **Proof:** `test/rizzdecks-page.test.ts` (`WF-RIZ-02`), `test/verified-pairings.test.ts` (`WF-RIZ-02`), `test/view-only-tabs.test.ts` (`WF-RIZ-02`)
- **Connections:** `rizzler -> rizzstructions (file)`, `registry -> rizzstructions (file)`
- **Map view:** `ops`

| Step | Place | Affordance (Mouse / Keyboard) | UI State & Feedback | Moment | Next Place |
|---|---|---|---|---|---|
| 1 | `/` `Rizzdecks` | Click the tab | Every tool with instructions appears | 2. Inspect / Verify | `/` `Rizzdecks` |
| 2 | `/` `Rizzdecks`, a tool | Open an instruction | Its moment, its text and its last delivery appear | 2. Inspect / Verify | `/` `Rizzdecks` |
| 3 *(opt)* | `/` `Rizzdecks`, pairings | Read which tools react to each other | Each pairing shows its direction and its gain | 2. Inspect / Verify | `/` `Rizzdecks` |

- **Recovery & edge branches:**
  - **The instruction was not delivered yet:** The page says `never` → ends here.
  - **The source of the tool is not on this machine:** Its instructions can be read but not changed → ends here.
  - **The instructions cannot be read:** An error names the reason, and the other tabs still work → reload and rejoin Step 1.

---

## `WF-RIZ-03` — Change the instructions of a tool in the Studio

- **Kind:** `ui`
- **Traces to:** `SRQ-RIZ-025`, `SRQ-RIZ-081`, `SRQ-RIZ-082`
- **Actor & surfaces:** Author of a tool or of a shared rizzdeck · `rizzstructions ui` on Desktop (`1280px`), IDE side pane (`520px`, `/?embed=pane`), narrow touch (`375px`)
- **Trigger:** The author wants to change a text, a trigger, a condition or a pairing of a rizzdeck
- **Interaction budget:** `1` click to choose the deck, `1` for the preview, and `1` to save
- **Success criterion:** The deck and its compiled files hold the change
- **Proof:** `test/ui-rizzdecks-workbench.test.ts` (`WF-RIZ-03`), `test/ui-embed-deep-link-uilink.test.ts` (`WF-RIZ-03`)
- **Connections:** `rizzler -> rizzstructions (file)`, `registry -> rizzstructions (file)`
- **Map view:** `ops`

| Step | Place | Affordance (Mouse / Keyboard) | UI State & Feedback | Moment | Next Place |
|---|---|---|---|---|---|
| 1 | `/` `Rizzdecks`, list | Filter by `Tools` or `Shared`, and choose a deck | The deck opens with its four tabs | 1. Author / Configure | `/` Deck |
| 2 | `/` Deck | Change it under `Slices & Triggers`, `Conditions` or `Pairings` | A `*` marks the deck, and nothing is saved yet | 1. Author / Configure | `/` Deck |
| 3 | `/` Deck, `Compiled Preview` | Open the tab and read the result | The page shows what the draft compiles to | 2. Inspect / Verify | `/` Deck |
| 4 | `/` Top bar | Click `Save & Apply` | The mark disappears | 1. Author / Configure | `/` Deck |

- **Recovery & edge branches:**
  - **The draft does not compile:** A red message names the reason, and nothing is saved → rejoin Step 2.
  - **The deck has no source on this machine:** It is read only → read it as in `WF-RIZ-02`, or choose another in Step 1.
  - **The Studio runs with `--view-only`:** There is nothing to edit → start it without that option and rejoin Step 1.

---

## `WF-RIZ-04` — Judge which instructions a session carries

- **Kind:** `ui`
- **Traces to:** `SRQ-RIZ-052`, `SRQ-RIZ-055`, `SRQ-RIZ-057`, `SRQ-RIZ-058`, `SRQ-RIZ-059`, `SRQ-RIZ-060`, `SRQ-RIZ-061`
- **Actor & surfaces:** Developer · `rizzstructions ui` on Desktop (`1280px`), IDE side pane (`520px`, `/?embed=pane`), narrow touch (`375px`)
- **Trigger:** An agent ignored a rule, or the developer wants to know what fills its context
- **Interaction budget:** `1` click to choose a session, and `1` to read a delivery
- **Success criterion:** The developer knows which rules the agent had at that step, and with which text
- **Proof:** `test/mix-panel.test.ts` (`WF-RIZ-04`), `test/mix-live-view.test.ts` (`WF-RIZ-04`), `test/swimlane-studio.test.ts` (`WF-RIZ-04`), `test/studio-telemetry.test.ts` (`WF-RIZ-04`), `test/studio-session-deeplink.test.ts` (`WF-RIZ-04`)
- **Connections:** `rizzstructions -> logs (file)`
- **Map view:** `turn`

| Step | Place | Affordance (Mouse / Keyboard) | UI State & Feedback | Moment | Next Place |
|---|---|---|---|---|---|
| 1 | `/` `Live Mix` | Click the tab and choose a session | Its rules appear and follow the session live | 3. Judge Live Mix | `/` `Live Mix` |
| 2 | `/` `Live Mix` | Compare the circles, the list or the timeline | A bigger circle means more weight; all three show the same rules | 3. Judge Live Mix | `/` `Live Mix` |
| 3 | `/` `Live Mix` | Click a rule, and then one of its deliveries | The panel shows the exact text and why it was sent | 3. Judge Live Mix | `/` `Live Mix` |
| 4 *(opt)* | `/` Timeline | Move the playhead to an earlier step; `Live` returns | The page shows the session as it was at that step | 3. Judge Live Mix | `/` `Live Mix` |

- **Recovery & edge branches:**
  - **The service does not answer:** The page reads the stored sessions from disk → continue with Step 2.
  - **The session of a link is unknown:** The page names it → choose another in Step 1.
  - **No session is recorded yet:** The panel is empty → start a session in an IDE, then rejoin Step 1.

---

## `WF-RIZ-05` — Work with the instructions that arrive in a session

- **Kind:** `agent`
- **Traces to:** `SRQ-RIZ-003`, `SRQ-RIZ-004`, `SRQ-RIZ-045`, `SRQ-RIZ-049`, `SRQ-RIZ-067`, `SRQ-RIZ-073`, `SRQ-RIZ-076`, `SRQ-RIZ-108`
- **Actor & surfaces:** Coding agent in OpenCode, Claude Code, Codex or Antigravity · messages of the hooks, MCP tool `focus_work`
- **Trigger:** A prompt arrives in a session of an IDE with `rizzstructions`
- **Interaction budget:** `0` calls, or `1` `focus_work` where `rattorney` is not in use
- **Success criterion:** The agent follows the rules of the project and of the current work, and no others
- **Proof:** `test/runtime-rewrite-ide-acceptance.test.ts` (`WF-RIZ-05`), `test/runtime-rewrite-resilience-acceptance.test.ts` (`WF-RIZ-05`), `test/cross-ide-delivery.test.ts` (`WF-RIZ-05`), `test/handoff-commit.test.ts` (`WF-RIZ-05`), `test/compaction-forms.test.ts` (`WF-RIZ-05`), `test/idle-skills.test.ts` (`WF-RIZ-05`), `test/expiry-and-withdrawal-policy.test.ts` (`WF-RIZ-05`), `test/focus.test.ts` (`WF-RIZ-05`), `test/mcp-focus.test.ts` (`WF-RIZ-05`), `test/quotapus-identification.test.ts` (`WF-RIZ-05`), `test/map-connections.test.ts` (`WF-RIZ-05`)
- **Connections:** `ide-adapter -> rizzstructions (hook)`, `agents -> rizzstructions (mcp)`, `rizzstructions -> quotapus (http)`, `rizzstructions -> logs (file)`
- **Map view:** `turn`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | Message with the prompt | Read the instructions that arrive, and follow them | The handbook of the project applies | Step 2 |
| 2 | `focus_work` | Without `rattorney`, name the abilities that the work needs before the first write | Writes are allowed, and the matching rules arrive | Step 3 |
| 3 | Message with a command or a file | Follow each instruction that arrives while you work | A rule arrives in full once, and later as a short reminder | Step 4 |
| 4 | Message after a summary | Read the rules again when the IDE has shortened the session | The rules that still apply are back in full | Step 3 |

- **Recovery & edge branches:**
  - **A write is refused because the session has no focus:** Nothing is written → do Step 2, then repeat the call.
  - **A message says that a rule no longer applies:** Stop following it → rejoin Step 3.
  - **A text is too long for a message:** Its short form and a file path arrive → read the file, then rejoin Step 3.
  - **The service does not answer:** The session is not blocked, but instructions can be missing → tell the developer to run `rizzstructions doctor`.

---

## `WF-RIZ-06` — Let a tool send its own instructions to the agent

- **Kind:** `dev`
- **Traces to:** `SRQ-RIZ-040`, `SRQ-RIZ-072`, `SRQ-RIZ-109`, `SRQ-RIZ-110`, `SRQ-RIZ-111`
- **Actor & surfaces:** Author of a Cmoniq tool · rizzdeck of the tool, HTTP service of `rizzstructions`
- **Trigger:** A tool knows something that the agent of a session should hear at a certain moment
- **Interaction budget:** `1` text in the rizzdeck, and `1` `POST /state` for each change of the state
- **Success criterion:** The agent gets the text once at the right moment, and no longer when the tool withdraws it
- **Proof:** `test/generic-contribution-lifecycle.test.ts` (`WF-RIZ-06`), `test/contribution-privilege-tiers.test.ts` (`WF-RIZ-06`), `test/contribution-compatibility.test.ts` (`WF-RIZ-06`), `test/contribution-per-turn-persistence.test.ts` (`WF-RIZ-06`), `test/companion-policy-boundary.test.ts` (`WF-RIZ-06`), `test/rizzplays.test.ts` (`WF-RIZ-06`). No test covers Step 1.
- **Connections:** `rattorney -> rizzstructions (http)`, `reqcoon -> rizzstructions (http)`, `quotapus -> rizzstructions (http)`, `wotter -> rizzstructions (http)`, `rizzler -> rizzstructions (file)`, `rizzstructions -> logs (file)`
- **Map view:** `turn`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | Rizzdeck of the tool | Add the text under `contributions`, and run `rizzler compile` | The compiled rizzplay holds the text | Step 2 |
| 2 | `POST /state` with `contribute` | Send the reference to the text and the facts of the session | The service accepts it, and delivers it at the next fitting moment | Step 3 |
| 3 | `rizzstructions trace --session <id>` | Check that the agent got it | The trace names the delivery and its reason | Step 4 |
| 4 | `POST /state` with `withdraw` | Withdraw it as soon as it no longer applies | The agent does not get it again | Done |

- **Recovery & edge branches:**
  - **The service refuses it (`400`):** The answer names the field, the text or the contract version → correct it and rejoin Step 2.
  - **The text is missing in the store:** `rizzstructions doctor` names the tool and the reason → repair it and rejoin Step 1.
  - **The tool is switched off on the machine:** Nothing is delivered → ends here.

---

## `WF-RIZ-07` — Give a project its handbook

- **Kind:** `dev`
- **Traces to:** `SRQ-RIZ-077`, `SRQ-RIZ-087`, `SRQ-RIZ-089`, `SRQ-RIZ-092`, `SRQ-RIZ-094`, `SRQ-RIZ-100`, `SRQ-RIZ-101`, `SRQ-RIZ-106`, `SRQ-RIZ-107`
- **Actor & surfaces:** Developer or coding agent · Terminal
- **Trigger:** `rizzstructions` is new in a project, or the rules of the project have changed
- **Interaction budget:** `1` look at the project, `1` write, and `1` check per round
- **Success criterion:** `rizzstructions onboard <dir> --check` ends with `0`
- **Proof:** `test/onboard-cli.test.ts` (`WF-RIZ-07`), `test/possible-projects.test.ts` (`WF-RIZ-07`), `test/check-onboarding.test.ts` (`WF-RIZ-07`), `test/check-rule-files.test.ts` (`WF-RIZ-07`), `test/check-places.test.ts` (`WF-RIZ-07`), `test/check-commits.test.ts` (`WF-RIZ-07`), `test/take-over-rules.test.ts` (`WF-RIZ-07`)
- **Connections:** `registry -> rizzstructions (file)`
- **Map view:** `ops`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `rizzstructions onboard <dir>` | Read the guide that it prints | It lists the rules, commands and rule files of the project, and changes nothing | Step 2 |
| 2 | `rizzstructions targets set <id> --stdin` | Write the handbook, and tie each rule to its command, path or text | The handbook is saved as a whole | Step 3 |
| 3 | `rizzstructions onboard <dir> --check` | Run the check | Exit code `0`, or each open step with its cause and the next command | Step 4 |
| 4 | Handbook or rule file | Close every open step, then repeat Step 3 | No step is open | Done |

- **Recovery & edge branches:**
  - **The folder holds several projects:** The command lists them → rejoin Step 1 with one of them.
  - **The handbook is refused:** The old one stays → correct the named field and rejoin Step 2.
  - **A rule would arrive too often:** The check shows the commits that it matches → narrow it or give a `reason`, then rejoin Step 2.
  - **The folder is not a git repository:** Rules tied to a text do not work there → tie them to a command or a path, and rejoin Step 2.
  - **The check names a step to activate the hooks:** Only the developer can do it in the IDE → then rejoin Step 3.

---

## `WF-RIZ-08` — Change and check rules from the command line

- **Kind:** `cli`
- **Traces to:** `SRQ-RIZ-044`, `SRQ-RIZ-070`, `SRQ-RIZ-071`
- **Actor & surfaces:** Developer or coding agent · Terminal
- **Trigger:** A rule has to be read, changed or checked without the Studio
- **Interaction budget:** `1` command to look, `1` to change, and `1` to check
- **Success criterion:** The rule is changed, and `rizzstructions validate` ends with `0`
- **Proof:** `test/manage-cli.test.ts` (`WF-RIZ-08`), `test/adopt-skill.test.ts` (`WF-RIZ-08`), `test/unadopt-tool.test.ts` (`WF-RIZ-08`), `test/validate-handbook-hygiene.test.ts` (`WF-RIZ-08`), `test/rizzplays-cli.test.ts` (`WF-RIZ-08`)
- **Connections:** `registry -> rizzstructions (file)`, `rizzler -> rizzstructions (file)`
- **Map view:** `ops`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `rizzstructions targets describe`, `targets test` | Read a handbook, or test which rules a sample of work would get | Nothing is changed | Step 2 |
| 2 | `rizzstructions targets set`, `skill set`, `domain set`, `reminder set` | Change one entry; `remove` deletes it | The change is saved as a whole | Step 3 |
| 3 | `rizzstructions validate --project-dir <dir>` | Check the rules against the files of the project | Exit code `0`, or the wrong path or command with the way out | Done |

**Variants**

| Job | Command |
|---|---|
| Read what a tool sends | `rizzstructions rizzplays show <tool>` |
| Let `rizzstructions` deliver an existing skill or tool | `rizzstructions adopt <path or tool>` |
| Stop that for a tool | `rizzstructions unadopt <tool>` |

- **Recovery & edge branches:**
  - **The change is refused:** The message names the entry and the field, and nothing is saved → correct it and rejoin Step 2.
  - **The check finds a path that does not exist:** Correct the rule → rejoin Step 3.
  - **The check finds a command for the whole repository after each edit:** It suggests a smaller one → rejoin Step 2.

---

## `WF-RIZ-09` — Measure whether agents follow the rules

- **Kind:** `cli`
- **Traces to:** `SRQ-RIZ-071`, `SRQ-RIZ-086`, `SRQ-RIZ-090`
- **Actor & surfaces:** Developer or audit script · Terminal
- **Trigger:** The developer wants to know whether a rule works before changing or removing it
- **Interaction budget:** `1` command
- **Success criterion:** The report shows for each rule how often it was followed, not followed or not needed
- **Proof:** `test/adherence.test.ts` (`WF-RIZ-09`), `test/adherence-checks.test.ts` (`WF-RIZ-09`), `test/opening-footprint.test.ts` (`WF-RIZ-09`), `test/history.test.ts` (`WF-RIZ-09`), `test/used-texts.test.ts` (`WF-RIZ-09`), `test/rizzstructions-logging.test.ts` (`WF-RIZ-09`)
- **Connections:** `rizzstructions -> logs (file)`
- **Map view:** `logs`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `rizzstructions adherence --since <date>` | Read the counts; `--rizz <id>` shows one rule only | Rules that cannot be measured stand apart | Step 2 |
| 2 *(opt)* | `rizzstructions trace --session <id>` | See when each rule arrived; `--opening` sums up how sessions start | The list shows moments and sizes, without the texts | Done |

- **Recovery & edge branches:**
  - **The date or the folder is wrong:** Exit code `2` and the wrong value → correct it and rejoin Step 1.
  - **Nothing is recorded yet:** The report is empty → rejoin Step 1 after some sessions.
  - **A check ended with an error:** It is counted apart and never as "not followed" → ends here.

---

## `WF-RIZ-10` — Install `rizzstructions` and keep it working

- **Kind:** `ops`
- **Traces to:** `SRQ-RIZ-068`, `SRQ-RIZ-069`, `SRQ-RIZ-078`, `SRQ-RIZ-091`
- **Actor & surfaces:** Operator of a workstation · Terminal
- **Trigger:** A new workstation, a new version, or instructions that no longer arrive
- **Interaction budget:** `1` command per step
- **Success criterion:** `rizzstructions doctor` ends with `0`
- **Proof:** `test/lifecycle-cli.test.ts` (`WF-RIZ-10`), `test/lifecycle-update.test.ts` (`WF-RIZ-10`), `test/lifecycle-uninstall.test.ts` (`WF-RIZ-10`), `test/damaged-playbook.test.ts` (`WF-RIZ-10`), `test/retired-settings.test.ts` (`WF-RIZ-10`), `test/telemetry-cli.test.ts` (`WF-RIZ-10`)
- **Connections:** `registry -> rizzstructions (file)`, `wotter -> rizzstructions (cli)`, `rizzstructions -> logs (file)`
- **Map view:** `ops`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `rizzstructions init --yes` | Install it; `rizzstructions packs` lists the starter rules to choose from | Existing rules and the other settings of the IDE stay | Step 2 |
| 2 | `rizzstructions doctor` | Check the installation | Exit code `0`, or the failing check with its repair command | Step 3 |
| 3 | `rizzstructions onboard <dir>` | Give each project its handbook as in `WF-RIZ-07` | The agents get the rules of the project | Done |

**Variants**

| Job | Command |
|---|---|
| After an upgrade | `rizzstructions update`, then Step 2 |
| Usage data, off by default | `rizzstructions telemetry status`, `preview`, `enable` or `disable` |
| Feedback | `rizzstructions feedback` shows it, and `--send` sends it |
| Remove it | `rizzstructions uninstall`; `--purge` deletes the rules too |

- **Recovery & edge branches:**
  - **`init` runs without `--yes`:** Nothing is written → repeat Step 1 with it.
  - **The rules cannot be read:** The doctor names the place of the error → repair the file, do not replace it, and rejoin Step 2.
  - **The rules hold settings that no longer exist:** The doctor lists them → remove them and rejoin Step 2.
