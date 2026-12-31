import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runDoctor } from "../src/lifecycle/doctor.js"

/**
 * The settings of a playbook that paced the instructions by a budget and a clock.
 *
 * They change nothing any more. The playbook stays valid, and the doctor names them.
 */

const FORMS = { full: "Full.", brief: "Brief.", nudge: "Nudge." }
const INSTRUCTION = { id: "wrap-up", label: "Wrap up", on: "prompt", forms: FORMS }

/** What the doctor says of a playbook. */
async function playbookCheckOf(registry: object) {
  const dir = mkdtempSync(join(tmpdir(), "rizz-retired-"))
  try {
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry))
    const env = { PATH: process.env.PATH ?? "", HOME: dir, XDG_CONFIG_HOME: dir, XDG_STATE_HOME: dir }
    return (await runDoctor({ config: dir, env })).checks.find(({ name }) => name === "playbook")!
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("a playbook that still names the budget and a cadence stays valid, and the doctor names each place (WF-RIZ-10)", async () => {
  const { ok, detail } = await playbookCheckOf({
    attention: { tokensPerWindow: 2400, windowSteps: 16, promptBytes: 5600, toolBytes: 1800, heartbeatInterval: 12 },
    general: { conditionalInstructions: [INSTRUCTION, { ...INSTRUCTION, id: "daily", cadence: { kind: "every-n", n: 20 } }] },
    // The name of a project is no setting.
    targets: { cadence: { conditionalInstructions: [{ ...INSTRUCTION, id: "own", cadence: { kind: "budgeted" } }] } },
  })

  assert.equal(ok, true)
  const places = detail.match(/(attention|general|targets)\.\S+[^\s,.]/g)
  assert.deepEqual(places, [
    "attention.tokensPerWindow",
    "attention.windowSteps",
    "attention.promptBytes",
    "attention.toolBytes",
    "attention.heartbeatInterval",
    "general.conditionalInstructions[1].cadence",
    "targets.cadence.conditionalInstructions[0].cadence",
  ])
  assert.match(detail, /change nothing any more/)
})

test("the doctor says nothing of retired settings when the playbook names none", async () => {
  const { ok, detail } = await playbookCheckOf({
    general: { conditionalInstructions: [INSTRUCTION] },
  })

  assert.equal(ok, true)
  assert.doesNotMatch(detail, /any more/)
})
