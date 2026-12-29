/**
 * The answer of `rizzstructions onboard` for a directory that only holds projects (`SRQ-RIZ-092`).
 *
 * A guide for such a directory would describe no project at all, so the command lists where to go on.
 */
import { printResult } from "../logging/output.js"
import { printJson } from "../manage/manage-io.js"
import type { RuleFileList } from "./list-rule-files.js"
import { renderRuleFiles } from "./render-rule-files.js"
import { shellQuote } from "./shell-quote.js"

/** Lists every possible project with the command that onboards it, and the rule files that the guides will name. */
export function printPossibleProjects(
  projectDir: string,
  paths: readonly string[],
  rules: RuleFileList,
  configFlag: string,
  asJson: boolean,
): void {
  const possibleProjects = paths.map((path) => ({ path, command: `rizzstructions onboard ${shellQuote(path)}${configFlag}` }))
  if (asJson) {
    printJson({ command: "onboard", projectDir, possibleProjects, ...rules })
    return
  }
  printResult(
    [
      `${projectDir} has no .git entry and no manifest file. Possible projects below it: ${paths.length}.`,
      "Ask the developer which ones to set up, and run their commands:",
      "",
      ...possibleProjects.map(({ command }) => command),
      "",
      "If the directory itself is one project, give it an id:",
      `rizzstructions onboard ${shellQuote(projectDir)} --id <project-id>${configFlag}`,
      ...(rules.ruleFiles.length > 0 ? ["", "Rule files in the directory and below it:", ...renderRuleFiles(rules)] : []),
    ].join("\n"),
  )
}
