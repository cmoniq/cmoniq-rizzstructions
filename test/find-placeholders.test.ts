import assert from "node:assert/strict"
import { join } from "node:path"
import test from "node:test"
import { makeOnboardingMachine, type OnboardingMachine } from "./fixtures/onboarding-machine.js"

/** Where `rizzstructions onboard <dir> --check` finds a placeholder of the templates (`SRQ-RIZ-096`). */

const TEST_COMMAND = "the project's focused single-file or single-package test command"

/** Every text of a complete handbook that an author can write a placeholder into. */
const COMPLETE = {
  rules: "# Rules\n\nRun `go test ./cmd`. Document the build and test commands of a new package in its README.\n",
  rulesBrief: "Run go test ./cmd.",
  rulesNudge: "Run the tests.",
  situation: "you edit the tool",
  skillBrief: "Run go test ./cmd.",
  skillNudge: "Run the tests.",
  skillBody: "# Steps\n\nRun `go test ./cmd`.\n",
  label: "Test the tool",
  followUpAction: "Run go test ./cmd.",
  full: "You edited the tool. Run go test ./cmd.",
  brief: "Run go test ./cmd.",
  nudge: "Run the tests.",
}

/** Writes the handbook of the project `tool` and, beside it, one of another project that is not finished. */
function writeHandbook(machine: OnboardingMachine, changed: Partial<typeof COMPLETE>): void {
  const parts = { ...COMPLETE, ...changed }
  const { rules, rulesBrief, rulesNudge, situation, skillBrief, skillNudge, skillBody, label, followUpAction, full, brief, nudge } = parts
  machine.put({
    "tool/go.mod": "module example.com/tool\n",
    "tool/cmd/main.go": "package main\n",
    ".config/rizzstructions/targets/tool/AGENTS.md": rules,
    ".config/rizzstructions/targets/tool/skills/steps/SKILL.md": skillBody,
    ".config/rizzstructions/targets/other/AGENTS.md": `# Other\n\nRun ${TEST_COMMAND}.\n`,
    ".config/rizzstructions/targets.json": JSON.stringify({
      targets: {
        tool: {
          description: "The tool.",
          rules: "targets/tool/AGENTS.md",
          rulesBrief,
          rulesNudge,
          match: { paths: [join(machine.home, "tool")] },
          skills: ["steps"],
          conditionalInstructions: [
            {
              id: "test-the-tool",
              label,
              on: "tool.after",
              trigger: { when: { pathContains: ["cmd/"] }, followUpAction },
              example: { path: "cmd/main.go" },
              forms: { full, brief, nudge },
            },
          ],
        },
        other: {
          description: "Another project.",
          rules: "targets/other/AGENTS.md",
          rulesBrief: `Run ${TEST_COMMAND}.`,
          rulesNudge: "Run the tests.",
          match: { paths: [join(machine.home, "other")] },
        },
      },
      skills: {
        steps: { description: "The steps.", situation, triggers: [{ pathContains: ["cmd/"] }], brief: skillBrief, nudge: skillNudge },
      },
    }),
  })
}

test("the check finds a placeholder in every text of the handbook and names each place once", async () => {
  const machine = makeOnboardingMachine()
  try {
    const dir = join(machine.home, "tool")
    const check = async () => {
      const { status, stdout } = await machine.run(["onboard", dir, "--check", "--json"])
      return { status, openSteps: (JSON.parse(stdout) as { openSteps: Record<string, string>[] }).openSteps }
    }
    const playbook = join(machine.playbook, "targets.json")
    const [rulesFile, skillFile] = ["AGENTS.md", "skills/steps/SKILL.md"].map((name) => join(machine.playbook, "targets/tool", name))
    const inBriefs = `${playbook} ("rulesBrief" and "rulesNudge" of "tool")`
    const inSkill = `${playbook} (the skill "steps")`
    const inInstruction = `${playbook} (the conditional instruction "test-the-tool")`
    const sentence = `Run ${TEST_COMMAND}.`

    // The handbook of the other project and a sentence that only resembles a placeholder count for nothing.
    writeHandbook(machine, {})
    assert.deepEqual(await check(), { status: 0, openSteps: [] })

    for (const [changed, place] of [
      [{ rules: `# Rules\n\n${sentence}\n` }, rulesFile],
      [{ rulesBrief: sentence }, inBriefs],
      [{ rulesNudge: sentence }, inBriefs],
      [{ situation: `you run ${TEST_COMMAND}` }, inSkill],
      [{ skillBrief: sentence }, inSkill],
      [{ skillNudge: sentence }, inSkill],
      [{ skillBody: `# Steps\n\n1. The project's focused single-file\n   or single-package test command runs after an edit.\n` }, skillFile],
      [{ label: sentence }, inInstruction],
      [{ followUpAction: sentence }, inInstruction],
      [{ full: sentence }, inInstruction],
      [{ brief: sentence }, inInstruction],
      [{ nudge: sentence }, inInstruction],
      [
        { rules: `# Rules\n\n${sentence}\n`, rulesBrief: sentence, skillBrief: sentence, skillBody: `# Steps\n\n${sentence}\n`, full: sentence },
        `${rulesFile} and ${playbook} ("rulesBrief" and "rulesNudge" of "tool", the skill "steps", the conditional instruction "test-the-tool") and ${skillFile}`,
      ],
    ] as const) {
      writeHandbook(machine, changed)
      const expected = {
        step: "placeholder",
        summary: `The placeholder "${TEST_COMMAND}" is not replaced yet.`,
        cause: `it stands in ${place}; replace it with what you find in ${dir}`,
        next: `rizzstructions onboard '${dir}' --check`,
      }
      assert.deepEqual(await check(), { status: 1, openSteps: [expected] }, JSON.stringify(changed))
    }
  } finally {
    machine.cleanup()
  }
})
