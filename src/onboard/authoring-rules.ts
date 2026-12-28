/**
 * The authoring rules of the guide that `rizzstructions onboard` prints (`SRQ-RIZ-077`).
 *
 * A rule about source code, tests, builds or contribution guides stands in the guide only when the
 * scan found what the rule speaks about, so that the guide fits every kind of directory.
 */
import type { ProjectInspection } from "./inspect.js"

/** True when the scan found source code; the lines about code, tests and builds depend on it. */
export function holdsSourceCode(info: ProjectInspection): boolean {
  return info.signals.languages.length > 0
}

const GUIDE_RULE =
  " Distill only concrete code, test, AI-policy, and PR rules from contribution guides — omit social/community triage prose and never keep remarks that discourage running local verification."

const READING_RULES_FOR_CODE = [
  "- Inspect the detected manifests, docs, config scripts, and core source/addon entry points before writing — **read the actual contents** of every config or cross-package file you describe rather than inferring schema or sync rules from filenames alone. Always cite full repository-root-relative paths that exist on disk (for example `packages/<pkg>/src/...`, never unprefixed relative fragments or unbuilt build outputs).",
  "- Capture **Architecture Gotchas** and **Code Idioms** — non-obvious invariants actually present in this repository (such as codegen, property-mangling or build-transform configs, generated artifacts, post-build file-list/export checks, runtime/package splits, shared extension-hook chaining patterns, intentional idioms/hacks in core source, compatibility version shims, and lint-vs-format tool boundaries — never mention absent example files) — plus whether tests execute against raw source or compiled output (`lib/`/`dist/`, requiring a build step before tests) and the verified **Single-Test Loop** (exact command to run one test file or filter, plus runtime requirements) in `AGENTS.md` and the project skill.",
]
const READING_RULES_WITHOUT_CODE = [
  "- **Read the actual contents** of every file you describe rather than inferring rules from filenames alone. Always cite full paths relative to the project directory that exist on disk.",
  "- Capture the rules that no single file shows, for example where a new file belongs, how files are named, and what stays untouched.",
]

const CHECK_RULES_FOR_CODE = [
  "- Keep post-edit verification rules (`tool.after` hooks, `rulesBrief`, `rulesNudge`, and skill short forms) strictly scoped to narrow single-file or single-package tests and single-file linters — **never** instruct agents to run unfiltered whole-monorepo commands (`npm test`, `yarn test`, `npm run build`, `yarn build`, `make test`, `make lint`, or full site builds) inside a post-edit hook or short form. `validate --project-dir` enforces both zero missing cited paths and zero whole-repo post-edit bloat.",
  "- Keep context tight: target **3–5 KB** for `AGENTS.md` (dense verified invariants and exact commands, no prose filler) and **<= 1 KB** for `<project>-workflow` skill `content` (4–6 actionable edit-verify steps referencing the conventions without duplicating `AGENTS.md` tables or paths).",
]
const CHECK_RULES_WITHOUT_CODE = [
  "- Keep a check after an edit (`tool.after`, `rulesBrief`, `rulesNudge` and the short forms) to the changed file. `validate --project-dir` refuses a handbook that cites a path that does not exist.",
  "- Keep context tight: at most **5 KB** for `AGENTS.md` and **1 KB** for the skill `content`; a small directory needs far less.",
]

/** Lists the rules for writing the handbook, the skill and the conditional instructions of the project. */
export function listAuthoringRules(info: ProjectInspection): string[] {
  const code = holdsSourceCode(info)
  return [
    "- Do **not** modify any file of the project while onboarding.",
    `- Follow the rules of the project before anything else, and keep the ones that bind an agent in \`rulesBrief\` and \`rulesNudge\` too.${info.signals.contributionGuides.length > 0 ? GUIDE_RULE : ""}`,
    ...(code ? READING_RULES_FOR_CODE : READING_RULES_WITHOUT_CODE),
    "- Run every command once in this workspace before you write it down. If a command cannot run here, write that down with the reason.",
    "- Every project handbook rule (`rules` + `rulesBrief` + `rulesNudge`), skill (`content` + `brief` + `nudge`), and conditional instruction (`forms.full`, `forms.brief`, `forms.nudge`) requires **all three prompt forms** (`full`, `brief`, and `nudge`).",
    "- Keep `rulesBrief`, `rulesNudge`, and short skill/instruction forms self-contained imperatives: **never** reference playbook-internal paths such as `targets/<id>/AGENTS.md` or `~/.config/rizzstructions/...` inside them (`rizzstructions` delivers `rules` directly; playbook paths cause agents to hunt for nonexistent files in the project).",
    "- Conditional instructions schema: `on` must be one (or an array) of `\"prompt\"`, `\"tool.before\"`, `\"tool.after\"`, or `\"compaction\"` (never `\"pre-tool\"` or `\"post-tool\"`); `trigger` must nest match predicates inside `\"when\"` (`tools`, `pathContains`, `commandMatches`, `outputMatches`, `promptMatches`, `requestMatches`) alongside a non-empty `\"followUpAction\"`; `until` is `\"step-end\"`, `\"turn-end\"`, `\"scope-end\"`, or a condition object.",
    "- Give `tool.after` conditional instructions `priority: \"normal\"` and `until: \"turn-end\"`: the first match brings the full form, and a later one the nudge form, at most once per message (never `until: \"step-end\"` on broad edit triggers).",
    ...(code ? CHECK_RULES_FOR_CODE : CHECK_RULES_WITHOUT_CODE),
  ]
}
