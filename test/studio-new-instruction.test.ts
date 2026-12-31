/** A conditional instruction that a developer creates in the Studio reaches the agent. */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import vm from "node:vm"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import type { PromptCondition } from "../src/core/prompt.js"
import { MOMENT_EVENTS } from "../src/service/moments.js"
import type { TargetInstructionSpec } from "../src/targets/types.js"
import { INSTRUCTION_CARD_VIEW } from "../src/ui/conditional-instruction-card-view.js"
import { rulesOf, runSession } from "./focused-session.js"

const DOMAIN = "web-design"
const DOMAIN_FOLDER = `domains/${DOMAIN}`
const TEXT = "Look at the page at a width of 360 px."

/** What a click on the button of the Studio adds, as the browser computes it. */
function clickAddInstruction(): TargetInstructionSpec {
  const json = vm.runInNewContext(`${INSTRUCTION_CARD_VIEW}\nJSON.stringify(newInstruction([], ${JSON.stringify(DOMAIN)}))`) as string
  return JSON.parse(json) as TargetInstructionSpec
}

/** Save a registry with the instruction in a running Studio and read what stands on the disk. */
async function saveInStudio(instruction: TargetInstructionSpec): Promise<TargetRegistry> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-new-instruction-"))
  const domain = { description: "The craft of the web pages.", ...rulesOf(DOMAIN_FOLDER) }
  writeFileSync(join(dir, "targets.json"), JSON.stringify({ domains: { [DOMAIN]: domain } }))
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const answer = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: { domains: { [DOMAIN]: { ...domain, conditionalInstructions: [instruction] } } } }),
    })
    assert.equal(answer.status, 200, await answer.text())
    return JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

const edit = { tool_name: "Edit", tool_input: { file_path: "/shop/page.css", old_string: "a", new_string: "b" }, tool_response: {} }
const list = { tool_name: "Bash", tool_input: { command: "ls" }, tool_response: { stdout: "page.css" } }

/** The name of an event of Claude Code and what Claude Code says about it. */
type HookEvent = readonly [name: string, payload: Record<string, unknown>]

/** Every condition that the card offers, with an event that meets the condition and one that does not. */
const CONDITIONS: readonly { readonly when: PromptCondition; readonly met: HookEvent; readonly unmet?: HookEvent }[] = [
  { when: { promptMatches: "invoice" }, met: ["UserPromptSubmit", { prompt: "Change the invoice page." }], unmet: ["UserPromptSubmit", { prompt: "Hello." }] },
  { when: { requestMatches: "invoice" }, met: ["PostToolUse", list] },
  { when: { pathContains: [".css"] }, met: ["PostToolUse", edit], unmet: ["PostToolUse", list] },
  { when: { tools: ["edit"] }, met: ["PostToolUse", edit], unmet: ["PostToolUse", list] },
]

test("a new instruction of the Studio waits only for moments that rizzstructions raises", () => {
  const raised = new Set(Object.values(MOMENT_EVENTS).flatMap(({ canonical }) => canonical))
  const { on } = clickAddInstruction()
  assert.ok(Array.isArray(on) && on.length > 0, JSON.stringify(on))
  for (const moment of on) assert.ok(raised.has(moment), `rizzstructions never raises "${moment}"`)
})

for (const { when, met, unmet } of CONDITIONS) {
  test(`WF-RIZ-01: a new instruction of the Studio with ${JSON.stringify(when)} reaches the agent`, async () => {
    const instruction: TargetInstructionSpec = {
      ...clickAddInstruction(),
      trigger: { when, followUpAction: "Look at the page." },
      forms: { full: TEXT, brief: TEXT, nudge: TEXT },
      example: { path: "page.css" },
    }
    const registry = await saveInStudio(instruction)
    assert.deepEqual(registry.domains?.[DOMAIN]?.conditionalInstructions, [instruction], "the Studio saves every field")

    await runSession({ registry, ruleFolders: [DOMAIN_FOLDER], skillFolders: {} }, undefined, async (session) => {
      await session.focusOn(`domain:${DOMAIN}`)
      if (unmet) assert.ok(!(await session.hookMessage(...unmet)).includes(TEXT), "the condition does not hold yet")
      if (when.requestMatches) await session.readRequests({ meaning: "Change the invoice page", phase: "working" })
      assert.ok((await session.hookMessage(...met)).includes(TEXT))
    })
  })
}
