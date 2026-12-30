import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { writeAbilityCatalog } from "@cmoniq/cmoniq-ide-adapter"
import {
  RizzstructionsEngine,
  createRequestReadingInstruction,
  renderRequestReading,
  type DeliverySink,
} from "../src/index.js"

test("request-reading fires only during phase=reading and stays silent for chat-only or later phases", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [createRequestReadingInstruction()])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // 1. Reading phase -> fires with four-ears fields, strict ear separation, and anti-filler rules.
  engine.setState("s1", "contract", { phase: "reading", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]!, /Four-ears request reading/)
  assert.match(pushed[0]!, /strict ear separation/)
  assert.match(pushed[0]!, /NEVER summarize what the user asks for/)
  assert.match(pushed[0]!, /option picks/)
  assert.match(pushed[0]!, /continues/)
  assert.match(pushed[0]!, /self-disclosure/)
  assert.match(pushed[0]!, /Wants to/)
  assert.match(pushed[0]!, /wants X/)
  assert.match(pushed[0]!, /requested-action/)
  assert.match(pushed[0]!, /expected-result/)
  assert.match(pushed[0]!, /higher-goal/)
  assert.match(pushed[0]!, /neutral/)
  assert.match(pushed[0]!, /chat/)

  // Brief form also carries the zero cross-field copying guidance.
  const instr = createRequestReadingInstruction()
  const rendered = instr.render?.({
    sessionID: "s1",
    event: "prompt",
    state: () => ({ phase: "reading", isChatOnly: false }) as never,
  } as never)
  assert.ok(rendered && typeof rendered === "object" && "forms" in rendered)
  assert.match(rendered.forms.brief ?? "", /ZERO cross-field copying/)
  assert.match(rendered.forms.brief ?? "", /NEVER "user asks to\.\.\."/)
  assert.match(rendered.forms.brief ?? "", /expanded option checklists/)
  assert.match(rendered.forms.brief ?? "", /Wants to/)
  assert.match(rendered.forms.brief ?? "", /wants X/)

  // 2. Working phase -> stays silent (zero tokens once reading is recorded).
  pushed.length = 0
  engine.setState("s1", "contract", { phase: "working", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // 3. Validated phase -> stays silent.
  engine.setState("s1", "contract", { phase: "validated", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // 4. Chat-only -> stays silent.
  assert.equal(renderRequestReading({ phase: "reading", isChatOnly: true }), undefined)
  assert.equal(renderRequestReading(undefined), undefined)

  // 5. Bare session ID is surfaced directly in full, brief, and nudge forms (stripping <program>/ prefix).
  const rawUuid = "988a74c9-3433-4c0a-b72c-91a6407aa1d6"
  const withSession = instr.render?.({
    sessionID: `claude-code/${rawUuid}`,
    event: "prompt",
    state: () => ({ phase: "reading", isChatOnly: false }) as never,
  } as never)
  assert.ok(withSession && typeof withSession === "object" && "forms" in withSession)
  assert.match(withSession.forms.full ?? "", new RegExp(rawUuid))
  assert.match(withSession.forms.full ?? "", /omit `prompt`/)
  assert.doesNotMatch(withSession.forms.full ?? "", /claude-code\//)
  assert.match(withSession.forms.full ?? "", /`focus`.*`focus_work`/)
  assert.match(withSession.forms.brief ?? "", new RegExp(rawUuid))
  assert.match(withSession.forms.brief ?? "", /focus_work/)
  assert.match(withSession.forms.nudge ?? "", new RegExp(rawUuid))
  assert.match(withSession.forms.nudge ?? "", /focus_work/)
})

test("the demand for a reading holds the whole contract: in full once for each context, and as one line after that", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [createRequestReadingInstruction()])
  engine.setState("s1", "contract", { phase: "reading", isChatOnly: false })
  const ask = async () => {
    engine.noteUserPrompt("s1")
    const [demand] = await engine.evaluate("s1", "prompt", {}, { pushTranscript: () => {} })
    return demand
  }
  const wholeContract = [/before (changing anything|the first change)/i, /one (entry|request) per (deliverable|task)/i, /independent work before (you record )?a blocking question/i, /wait for the answer/i, /validate every request.*observed evidence/i]

  const full = await ask()
  assert.equal(full?.form, "full")
  const line = await ask()
  assert.equal(line?.form, "nudge")
  assert.ok(!line.text.includes("\n"), line.text)
  for (const part of wholeContract) {
    assert.match(full.text, part)
    assert.match(full.brief ?? "", part)
    assert.match(line.text, part)
  }
  await engine.evaluate("s1", "compaction", {}, { pushTranscript: () => {} })
  assert.equal((await ask())?.form, "full")
})

test("request-reading embeds the compact ability catalog menu in full and brief forms when a catalog exists", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-req-reading-cat-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { CMONIQ_WORK_FOCUS_STATE_DIR: dir } as NodeJS.ProcessEnv
  writeAbilityCatalog(["target:babel", "domain:testing-and-reliability"], env, {
    "babel-dev": ["target:babel", "domain:testing-and-reliability"],
  })

  const instr = createRequestReadingInstruction({ env })
  const rendered = instr.render?.({
    sessionID: "claude-code/11111111-2222-3333-4444-555555555555",
    event: "prompt",
    state: () => ({ phase: "reading", isChatOnly: false }) as never,
  } as never)
  assert.ok(rendered && typeof rendered === "object" && "forms" in rendered)
  assert.match(rendered.forms.full ?? "", /required before writes when editing/)
  assert.match(rendered.forms.full ?? "", /Focus profiles: babel-dev\./)
  assert.match(rendered.forms.full ?? "", /Project handbooks: target:babel\./)
  assert.match(rendered.forms.full ?? "", /Craft domains: domain:testing-and-reliability\./)
  assert.match(rendered.forms.brief ?? "", /Project handbooks: target:babel\./)
  assert.match(rendered.forms.brief ?? "", /Craft domains: domain:testing-and-reliability\./)
  assert.ok(!(rendered.forms.nudge ?? "").includes("\n"), "nudge must remain single-line")

  // Large production catalogs (> 240 chars) stay concise by pointing to focus_work instead of dumping every ability.
  const largeAbilities = [
    ...Array.from({ length: 8 }, (_, i) => `target:project-${i}`),
    ...Array.from({ length: 10 }, (_, i) => `domain:craft-domain-${i}`),
  ]
  const largeProfiles = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`audit-profile-${i}`, ["domain:craft-domain-0"]]),
  )
  writeAbilityCatalog(largeAbilities, env, largeProfiles)
  const largeRendered = instr.render?.({
    sessionID: "claude-code/11111111-2222-3333-4444-555555555555",
    event: "prompt",
    state: () => ({ phase: "reading", isChatOnly: false }) as never,
  } as never)
  assert.ok(largeRendered && typeof largeRendered === "object" && "forms" in largeRendered)
  assert.match(largeRendered.forms.full ?? "", /required before writes when editing/)
  assert.match(largeRendered.forms.full ?? "", /see `focus_work` for available options/)
  assert.doesNotMatch(largeRendered.forms.full ?? "", /audit-profile-0/)
  assert.doesNotMatch(largeRendered.forms.brief ?? "", /audit-profile-0/)
})
