/**
 * The command `rizzstructions onboard <dir> --check` (`SRQ-RIZ-094`, `SRQ-RIZ-095`).
 *
 * The exit code answers the one question that is left at the end of an installation: is a step open?
 * The step of the developer stands beside it and leaves the exit code alone, because an agent would
 * repeat a check that only the developer can settle.
 */
import { printResult } from "../logging/output.js"
import { printJson } from "../manage/manage-io.js"
import { checkOnboarding, type CheckPlace, type OnboardingCheck, type OpenStep } from "./check-onboarding.js"
import { nameActivationStep } from "./name-activation-step.js"
import { renderRuleFiles } from "./render-rule-files.js"

/** The open steps with their numbers; steps in a row with the same cause name it once, after the last of them. */
function renderOpenSteps(openSteps: readonly OpenStep[]): string[] {
  const shares = (left: OpenStep | undefined, right: OpenStep | undefined) =>
    left !== undefined && right !== undefined && left.cause === right.cause && left.next === right.next
  return openSteps.flatMap((step, index) => [
    ...(shares(openSteps[index - 1], step) ? [] : [""]),
    `${index + 1}. ${step.summary}`,
    ...(shares(step, openSteps[index + 1]) ? [] : [`   Cause: ${step.cause}.`, `   Next:  ${step.next}`]),
  ])
}

/** The result as a person or an agent reads it. */
function renderCheck(check: OnboardingCheck, activationStep: string | undefined): string {
  const { projectDir, playbook, handbooks, ruleFiles, openSteps, arriving, notTried } = check
  return [
    openSteps.length === 0
      ? `The onboarding of ${projectDir} is complete.`
      : `The onboarding of ${projectDir} has ${openSteps.length} open step(s):`,
    ...renderOpenSteps(openSteps),
    "",
    `Playbook: ${playbook}`,
    `Project handbooks that match: ${handbooks.join(", ") || "none"}`,
    `Rule files of the project, with the rules and the reasons in the project handbook:${ruleFiles.length === 0 ? " none" : ""}`,
    ...renderRuleFiles(check),
    `Conditional instructions that arrive for their example: ${arriving.join(", ") || "none"}`,
    ...(notTried.length > 0
      ? [`Not tried, because no command and no path brings them on this computer: ${notTried.join(", ")}`]
      : []),
    ...(activationStep
      ? ["", `Tell the developer: no hook of rizzstructions has run in this session yet. To activate the hooks, ${activationStep}.`]
      : []),
  ].join("\n")
}

/** Checks the onboarding of a directory, prints the result and answers with the exit code. */
export function runCheckOnboarding(place: CheckPlace, asJson: boolean): number {
  const check = checkOnboarding(place)
  const activationStep = nameActivationStep()
  const ok = check.openSteps.length === 0
  if (asJson) printJson({ command: "onboard --check", ok, ...check, ...(activationStep ? { activationStep } : {}) })
  else printResult(renderCheck(check, activationStep))
  return ok ? 0 : 1
}
