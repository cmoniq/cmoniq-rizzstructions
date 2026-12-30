import type { InstructionExample } from "../targets/types.js"
import type { ReasonForRuleFile, RuleFileList } from "./list-rule-files.js"
import { toOneLine } from "./to-one-line.js"

function namePlace({ command, path, text }: InstructionExample): string {
  return [
    ...(command !== undefined ? [`at the command \`${command}\``] : []),
    ...(path !== undefined ? [`at \`${path}\``] : []),
    ...(text !== undefined ? [`at the text \`${text}\``] : []),
  ].join(" and ")
}

function nameSource({ section, folder }: ReasonForRuleFile): string {
  if (folder !== undefined) return ` from the files in \`${folder}\``
  return section !== undefined ? ` from "${section}"` : ""
}

/** Writes the rule files as a Markdown list, each with the rules and the reasons that the project handbook holds for it. */
export function renderRuleFiles({ ruleFiles, ruleFilesOfOtherHandbooks, ruleFileSearchStoppedAfterMs }: RuleFileList): string[] {
  return [
    ...ruleFiles.flatMap(({ file, rules, reasons }) => [
      `- \`${file}\`${rules.length + reasons.length === 0 ? ": nothing in the project handbook yet" : ""}`,
      ...rules.map((rule) => `  - ${namePlace(rule) || "without a place"}: "${toOneLine(rule.quote)}"${rule.reason === undefined ? "" : ` Reason: ${toOneLine(rule.reason)}`}`),
      ...reasons.map((entry) => `  - no rule taken${nameSource(entry)}: ${toOneLine(entry.reason)}`),
    ]),
    ...Object.entries(ruleFilesOfOtherHandbooks ?? {}).map(
      ([id, files]) => `- Not listed, because the folder has the project handbook "${id}": ${files.length} (\`${files[0]}\`${files.length > 1 ? ", …" : ""})`,
    ),
    ...(ruleFileSearchStoppedAfterMs !== undefined
      ? [`- The search stopped after ${ruleFileSearchStoppedAfterMs / 1000} seconds; rule files in the folders that were not read are missing in this list.`]
      : []),
  ]
}
