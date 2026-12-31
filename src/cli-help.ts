/**
 * The usage of the tool: the text that the root level prints.
 *
 * The help text is the one place that names every command of the tool, so it lives beside the
 * version it carries and not in the tree of the commands.
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"
import { INSTRUCTION_EVENTS } from "./cli-instruction-events.js"
import { CONFIG_DIR_ENV, LEGACY_RULES_FOLDER, PLAYBOOK_FOLDER } from "./config-dir.js"

/** How far above this module package.json may lie (source, dist/src, or dist/build-<id>/src). */
const MAX_PACKAGE_LEVELS_UP = 5

/** Read the package version from the nearest package.json above this module. */
function readPackageVersion(start: string = dirname(fileURLToPath(import.meta.url))): string {
  let current = start
  for (let level = 0; level <= MAX_PACKAGE_LEVELS_UP; level += 1) {
    const candidate = join(current, "package.json")
    if (existsSync(candidate)) {
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as { version?: unknown }
      if (typeof parsed.version === "string" && parsed.version.length > 0) {
        return parsed.version
      }
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  throw new Error(`ERROR: package.json with a version field was not found above ${start}.`)
}

/** The version of rizzstructions, read from package.json so one file holds it. */
export const VERSION: string = readPackageVersion()

/**
 * The paths of the default folders, in the form the help text shows them.
 *
 * The code resolves the folders from the environment of the machine (`$XDG_CONFIG_HOME`, else
 * `$HOME/.config`); the help text is static and shows the form that is written by hand.
 */
const CONFIG_HOME_PATH = "~/.config"
const PLAYBOOK_PATH = `${CONFIG_HOME_PATH}/${PLAYBOOK_FOLDER}`
const LEGACY_RULES_PATH = `${CONFIG_HOME_PATH}/${LEGACY_RULES_FOLDER}`

export const HELP_TEXT = `rizzstructions ${VERSION} — conditional-instruction-injection CLI

Usage:
  rizzstructions version
  rizzstructions ui [--host <h>] [--port <p>] [--config <dir>] [--no-open] [--view-only]
  rizzstructions serve [--host <h>] [--port <p>] [--config <dir>]
  rizzstructions mcp [--config <dir>]
  rizzstructions ide <mcp|tools|settings> <command> [options]
  rizzstructions focus --session <id> --abilities <name> [--abilities <name>...] [--requests <id>]
  rizzstructions trace [--session <id>] [--tail <n>] [--history <dir>] [--opening] [--json]
  rizzstructions adherence [--rizz <id>] [--since <YYYY-MM-DD>] [--history <dir>] [--config <dir>] [--json]
  rizzstructions init [--dir <path>] [--packs <id1,id2>] [--ide auto|${AGENTIC_IDES.join("|")}|none]
                    [--yes] [--force] [--json]
  rizzstructions update [--config <dir>] [--json]
  rizzstructions doctor [--config <dir>] [--json]
  rizzstructions uninstall [--purge] [--config <dir>] [--json]
  rizzstructions telemetry [status|preview|enable|mute|disable|reset-id] [--json]
  rizzstructions feedback [--rating 1-5] [--category <cat>] [--summary <text>] [--origin human|agent_assisted] [--dry-run|--send] [--json]
  rizzstructions packs [--json]
  rizzstructions onboard [dir] [--id <project-id> | --check] [--config <dir>] [--json]
  rizzstructions validate [--config <dir>] [--file <path>] [--project-dir <dir>] [--check-briefs] [--json]
  rizzstructions reminder list|enable|disable|set|remove [<id>] [--config <dir>] [--json]
  rizzstructions domain list|enable|disable|set|remove [<id>] [--config <dir>] [--json]
  rizzstructions skill list|set|remove [<id>] [--config <dir>] [--json]
  rizzstructions adopt <path-to-SKILL.md> [--domain <id> | --target <id>] [--brief <text>] [--nudge <text>]
                       [--priority low|normal|high|critical] [--situation <text>] [--trigger <json>]
                       [--remove-native] [--json]
  rizzstructions adopt <tool> [--json]
  rizzstructions unadopt <tool> [--ide auto|<ide>[,<ide>]] [--json]
  rizzstructions targets list|test|describe|set|remove [<id>] [--config <dir>] [--json]
  rizzstructions rizzplays list [--json]
  rizzstructions rizzplays show <tool> [--surface tools+cli|cli] [--json]
  rizzstructions hook --event <${INSTRUCTION_EVENTS.join("|")}> [--tool <name>] [--path <file>] [--command <line>]
                    [--prompt <text>] [--repo <name>] [--cwd <dir>] [--config <dir>] [--stdin] [--json]
  rizzstructions help

The conditional instruction command answers with the instructions that apply to one moment of a session.
  --event      the moment: pre-tool, post-tool or prompt
  --stdin      read the payload of the hook from stdin
  --json       print { event, matched: [...] }

The lifecycle commands install rizzstructions on a machine, bring it up to date and check it.
  init         write the starter playbook, register the tool, install the plugin slot of an IDE
  --dir        the folder of the playbook (default: ${PLAYBOOK_PATH})
  --packs      the starter packs to write, separated by commas
  --ide        the IDEs whose plugin slot is installed: auto, none or the names of the IDEs
  --yes        the confirmation that the command may change the machine
  --force      replace an existing targets.json
  update       re-apply the IDE wiring and the tools-registry entry of the installation, without
               touching the playbook or its rules files: a machine that is up to date writes nothing
  --config     the folder of the playbook the command works on (default: the playbook of the
               installation)
  doctor       check the playbook, the tool registry, the plugin slots and the service
  uninstall    take the entry of the tool out of the registry of the tools of the machine
  --purge      remove the folder of the playbook as well
  packs        print the catalogue of the starter packs
  onboard      inspect a directory read-only and print the guide for the handbook of its project, or the possible projects in it (--check lists what is still open; exit code 0 means nothing)

Every command of the lifecycle prints a JSON document on stdout with --json; the notes of the run
stay on stderr.

The commands on the registry work on the playbook of a config dir. They share the validation and
the write path of the studio, so the command line and the studio write the same registry.
  validate     check the registry of the config dir, or the file given with --file (pass --project-dir <dir> to verify cited repo paths and block whole-repo post-edit bloat; --check-briefs checks brief commands)
  reminder     the rules that hold in every session
  domain       the overlays that cross project boundaries
  skill        the skills of the registry and the bodies they are read from
  targets      the project handbooks of the registry
  enable       switch a reminder on, or add a starter domain or reminder to the registry
  disable      switch a reminder off, or take a domain out of the registry
  set          write the document of the resource into the registry
  remove       take the resource out of the registry

Every command of the registry prints a JSON document on stdout with --json; the notes of the run
stay on stderr. The set commands take the document to write with --json <json> or --stdin, and
they always answer with a JSON document.

The rules are read from --config, else $${CONFIG_DIR_ENV}, else ${PLAYBOOK_PATH}
when it holds a targets.json, else ${LEGACY_RULES_PATH}.

The adopt command takes a native skill file into the playbook, or the skills of a tool into the
hands of rizzstructions.
  adopt        take the SKILL.md of an IDE (or of a third party) into the playbook
  --domain     the craft domain the skill belongs to (else the general layer)
  --target     the project handbook the skill belongs to (else the general layer)
  --brief      the brief of the skill (else the description of the file)
  --nudge      the nudge of the skill (else the brief)
  --priority   the priority of the skill: low, normal, high or critical
  --situation  when a domain or a handbook needs the skill: the end of "You need this skill when ..."
  --trigger    the conditions under which the skill is needed, as JSON
  --remove-native  delete the file that was taken, when it lies in the skill folder of an IDE
  adopt <tool>   let rizzstructions deliver the skills of the tool: its rizzplay is compiled and
               the native skills it had written are deleted
  unadopt      give the skills of a tool back to the tool itself: its standalone skills are
               written into the skill folders of the IDEs and its rizzplay is taken out
  --ide        the IDEs the skills are written for: auto, none or the names of the IDEs
A skill of the general layer joins a session when one of its triggers answers the work: give it
with --trigger. A skill of a domain or of a project handbook is served where it belongs: with
--situation the domain or the handbook only lists it, and its trigger brings it.
The rizzplays are the compiled prompts of the tools whose rizzdeck rizzstructions governs.
  list        compile the rizzplays of the governed tools and list them
  show        print the stored rizzplay of a tool
  --surface   the surface of the rizzplay: tools+cli or cli
`
