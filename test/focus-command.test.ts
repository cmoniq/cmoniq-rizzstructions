import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readFocus, writeAbilityCatalog } from "@cmoniq/cmoniq-ide-adapter"
import { upsertCmoniqToolEntry } from "../src/service/cmoniq-tools.js"
import { setFocusOfSession } from "../src/tools/focus-command.js"

/** The state of a test: a folder of the test, never the state of the machine. */
function testEnv(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "focus-command-"))
  return {
    CMONIQ_WORK_FOCUS_STATE_DIR: join(dir, "work-focus"),
    CMONIQ_TOOLS_FILE: join(dir, "cmoniq-tools.json"),
  } as NodeJS.ProcessEnv
}

test("the focus is set when no other host owns it", () => {
  const env = testEnv()
  writeAbilityCatalog(["domain:general-development"], env)
  const answer = setFocusOfSession(
    { session: "ses-free", abilities: ["domain:general-development"] },
    env,
  )
  assert.equal(answer.ok, true)
  assert.deepEqual(readFocus("ses-free", env)?.abilities, ["domain:general-development"])
})

test("the focus is refused while rattorney is registered", () => {
  const env = testEnv()
  writeAbilityCatalog(["domain:general-development"], env)
  upsertCmoniqToolEntry("rattorney", { enabled: true }, env)
  const answer = setFocusOfSession(
    { session: "ses-taken", abilities: ["domain:general-development"] },
    env,
  )
  assert.equal(answer.ok, false)
  assert.match(answer.text, /rattorney/)
  assert.equal(readFocus("ses-taken", env), undefined)
})

test("the focus is set again when rattorney is disabled", () => {
  const env = testEnv()
  writeAbilityCatalog(["domain:general-development"], env)
  upsertCmoniqToolEntry("rattorney", { enabled: false }, env)
  const answer = setFocusOfSession(
    { session: "ses-off", abilities: ["domain:general-development"] },
    env,
  )
  assert.equal(answer.ok, true)
  assert.deepEqual(readFocus("ses-off", env)?.abilities, ["domain:general-development"])
})
