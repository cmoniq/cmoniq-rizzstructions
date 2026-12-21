/**
 * The general reminders of the registry.
 *
 * Every reminder compiles into one prompt that speaks in the forms it is written, and a form
 * that is not written falls back to the form above it.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { compileGeneralReminderPrompts } from "../src/index.js"
import { BASE_REGISTRY } from "./ui-registry-double.js"

test("every general reminder compiles into one prompt, in the forms it is written", () => {
  const prompts = compileGeneralReminderPrompts(BASE_REGISTRY)
  assert.deepEqual(prompts.map((prompt) => prompt.id), ["reminder:precise", "reminder:breath"])
  const precise = prompts[0]!
  // The reminder speaks with its title: the text of a form carries the rule it belongs to.
  assert.equal(precise.forms?.full, "● PRECISE CHANGES\n  Long precise rule.")
  assert.equal(precise.forms?.brief, "● PRECISE CHANGES\n  Long precise rule.")
  assert.equal(precise.forms?.nudge, "● PRECISE CHANGES\n  Short precise.")
  // A form that is not written falls back to the form above it.
  assert.equal(prompts[1]?.forms?.nudge, "● BREATH & ALIGN\n  Long breath only.")
})
