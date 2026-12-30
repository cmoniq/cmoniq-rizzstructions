/**
 * The authoring rules of the guide that `rizzstructions onboard` prints (`SRQ-RIZ-077`).
 *
 * A rule about source code, tests, builds or contribution guides stands in the guide only when the
 * scan found what the rule speaks about, so that the guide fits every kind of directory.
 */
import { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL } from "../tools/fill-message.js"
import type { ProjectInspection } from "./inspect.js"

const PROMPT_ROOM_LABEL = ROOM_AT_PROMPT.toLocaleString("en-US")
const TOOL_CALL_ROOM_LABEL = ROOM_AT_TOOL_CALL.toLocaleString("en-US")

/** True when the scan found source code; the lines about code, tests and builds depend on it. */
export function holdsSourceCode(info: ProjectInspection): boolean {
  return info.signals.languages.length > 0
}

const RULE_FILES_RULE =
  " The handbook names the rule files and does not repeat them; step 3c brings single rules to the place where they matter. Take only concrete rules (code, tests, AI policy, pull requests): no social or community prose, and never a remark that discourages running local verification."

const READING_RULES_FOR_CODE = [
  "Inspect the detected manifests, docs, config scripts, and core source/addon entry points before writing — **read the actual contents** of every config or cross-package file you describe rather than inferring schema or sync rules from filenames alone. Always cite full repository-root-relative paths that exist on disk (for example `packages/<pkg>/src/...`, never unprefixed relative fragments or unbuilt build outputs).",
  "Capture **Architecture Gotchas** and **Code Idioms** — non-obvious invariants actually present in this repository (such as codegen, property-mangling or build-transform configs, generated artifacts, post-build file-list/export checks, runtime/package splits, shared extension-hook chaining patterns, intentional idioms/hacks in core source, compatibility version shims, and lint-vs-format tool boundaries — never mention absent example files) — plus whether tests execute against raw source or compiled output (`lib/`/`dist/`, requiring a build step before tests) and the verified **Single-Test Loop** (exact command to run one test file or filter, plus runtime requirements) in `AGENTS.md` and the project skill.",
]
const READING_RULES_WITHOUT_CODE = [
  "**Read the actual contents** of every file you describe rather than inferring rules from filenames alone. Always cite full paths relative to the project directory that exist on disk.",
  "Capture the rules that no single file shows, for example where a new file belongs, how files are named, and what stays untouched.",
]

const CHECK_RULES_FOR_CODE = [
  "Keep post-edit verification rules (`tool.after` hooks, `rulesBrief`, `rulesNudge`, and skill short forms) strictly scoped to narrow single-file or single-package tests and single-file linters — **never** instruct agents to run unfiltered whole-monorepo commands (`npm test`, `yarn test`, `npm run build`, `yarn build`, `make test`, `make lint`, or full site builds) inside a post-edit hook or short form. `validate --project-dir` enforces both zero missing cited paths and zero whole-repo post-edit bloat.",
  `Keep context tight: aim for **3–5 KB** for \`AGENTS.md\` (soft target for dense verified invariants and exact commands, not a hard validation ceiling — do not loop trimming a concise file just to cross 5 KB; downstream prompt delivery caps one message at **${PROMPT_ROOM_LABEL} bytes** at prompts and **${TOOL_CALL_ROOM_LABEL} bytes** at tool calls, falling back to \`rulesBrief\` above that) and **<= 1 KB** (soft target) for \`<project>-workflow\` skill \`content\` (4–6 actionable edit-verify steps referencing the conventions without duplicating \`AGENTS.md\` tables or paths).`,
]
const CHECK_RULES_WITHOUT_CODE = [
  "Keep a check after an edit (`tool.after`, `rulesBrief`, `rulesNudge` and the short forms) to the changed file. `validate --project-dir` refuses a handbook that cites a path that does not exist.",
  `Keep context tight: aim for **<= 5 KB** for \`AGENTS.md\` and **<= 1 KB** for the skill \`content\` as soft targets (not a hard validation ceiling — a small directory needs far less; downstream delivery caps one message at **${PROMPT_ROOM_LABEL} bytes** at prompts and **${TOOL_CALL_ROOM_LABEL} bytes** at tool calls, falling back to \`rulesBrief\` above that).`,
]

/** Lists the rules for writing the handbook, the skill and the conditional instructions of the project. */
export function listAuthoringRules(info: ProjectInspection, hasRuleFiles: boolean): string[] {
  const code = holdsSourceCode(info)
  return [
    "Do **not** modify any file of the project while onboarding.",
    ...(hasRuleFiles ? [`Follow the rules of the project before anything else.${RULE_FILES_RULE}`] : []),
    ...(code ? READING_RULES_FOR_CODE : READING_RULES_WITHOUT_CODE),
    "Run every command once in this workspace before you write it down. If a command cannot run here, write that down with the reason.",
    "Every project handbook rule (`rules` + `rulesBrief` + `rulesNudge`), skill (`content` + `brief` + `nudge`), and conditional instruction (`forms.full`, `forms.brief`, `forms.nudge`) requires **all three prompt forms** (`full`, `brief`, and `nudge`).",
    "Keep `rulesBrief`, `rulesNudge`, and short skill/instruction forms self-contained imperatives: **never** reference playbook-internal paths such as `targets/<id>/AGENTS.md` or `~/.config/rizzstructions/...` inside them (`rizzstructions` delivers `rules` directly; playbook paths cause agents to hunt for nonexistent files in the project).",
    "Conditional instructions schema: `on` must be one (or an array) of `\"prompt\"`, `\"tool.before\"`, `\"tool.after\"`, or `\"compaction\"` (never `\"pre-tool\"` or `\"post-tool\"`); `trigger` must nest match predicates inside `\"when\"` (`tools`, `pathContains`, `namesPath`, `addsText`, `commandMatches`, `outputMatches`, `promptMatches`, `requestMatches`) alongside a non-empty `\"followUpAction\"`; `until` is `\"step-end\"`, `\"turn-end\"`, `\"scope-end\"`, or a condition object.",
    "Give every conditional instruction that waits for a command, a path or a written text an `example`: `{ \"command\": \"<a command as it is typed here>\" }`, `{ \"path\": \"<a file, relative to the project directory>\" }` or `{ \"text\": \"<a line as it is written here>\" }`. `rizzstructions onboard <dir> --check` tries the conditional instruction with it.",
    "Give `tool.after` conditional instructions `priority: \"normal\"` and `until: \"turn-end\"`: the first match brings the full form, and a later one the nudge form, at most once per message (never `until: \"step-end\"` on broad edit triggers).",
    ...(code ? CHECK_RULES_FOR_CODE : CHECK_RULES_WITHOUT_CODE),
  ]
}
