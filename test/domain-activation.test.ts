/**
 * The craft domains that join the session because the work speaks of them.
 *
 * A domain crosses the projects: it sits beside the project handbook the session works on, and
 * it joins when a keyword, a path or the project handbook itself names it.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { compileTargetInstructions, extractDomainSignals, matchDomainScopes } from "../src/index.js"
import { said } from "./service-harness.js"
import { DOMAIN_REGISTRY, PATH_REGISTRY, startHarness, stop } from "./domain-harness.js"

test("several domains sit beside one develop scope and two use scopes", async () => {
  const h = await startHarness()
  try {
    await h.say("work on noble-rot/ui.ts, ping marvin, ask rattorney, fix web design and css layout")

    assert.equal(h.status.get("s1").target.id, "noble")
    assert.deepEqual(h.status.get("s1").target.useTargets, [{ id: "marvin" }, { id: "rattorney" }])
    assert.deepEqual(h.status.get("s1").target.domains, [
      { id: "game-design", source: "project" },
      { id: "web-design", source: "match" },
    ])
    assert.match(said(h.transcript), /# Web design rules/)
    assert.match(said(h.transcript), /# Game design rules/)
    assert.match(said(h.transcript), /# Noble rules/)
    assert.match(said(h.transcript), /# Marvin usage manual/)
  } finally { await stop(h) }
})

test("a project handbook brings the domains it declares along", async () => {
  const h = await startHarness()
  try {
    await h.say("work on noble-rot/engine.ts")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "game-design", source: "project" }])
    assert.match(said(h.transcript), /# Game design rules/)

    const snapshot = (await h.service.stateOf<any>("s1", "target")) ?? {}
    assert.equal(snapshot.activeDomains[0].id, "game-design")
    assert.equal(snapshot.activeDomains[0].source, "project")
  } finally { await stop(h) }
})

test("a domain without hints is never activated by a signal", async () => {
  const h = await startHarness()
  try {
    await h.say("work on the silent rules")

    assert.deepEqual(h.status.get("s1").target.domains, [])

    const signals = extractDomainSignals(DOMAIN_REGISTRY)
    assert.equal(signals.has("silent"), false)
    assert.equal(signals.has("web-design"), true)
  } finally { await stop(h) }
})

test("a domain whose rules are missing is active but not claimed as loaded", async () => {
  const h = await startHarness()
  try {
    await h.say("check broken domain with missing rules")

    assert.deepEqual(h.status.get("s1").target.domains, [])
    assert.doesNotMatch(said(h.transcript), /Broken domain rules/)

    const snapshot = (await h.service.stateOf<any>("s1", "target")) ?? {}
    assert.equal(snapshot.activeDomains[0].id, "broken")
  } finally { await stop(h) }
})

test("a domain whose rules vanish leaves the session and the badge", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout and the web design")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])
    assert.match(said(h.transcript), /# Web design rules/)

    rmSync(join(h.dir, "domains", "web-design", "AGENTS.md"))
    await h.say("work on noble-rot/ui.ts css layout")

    assert.doesNotMatch(said(h.transcript.slice(1)), /# Web design rules/)
    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "game-design", source: "project" }])
  } finally { await stop(h) }
})

test("a domain whose keywords match the work joins the session on its own", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout and the web design of the dashboard")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])

    const snapshot = (await h.service.stateOf<any>("s1", "target")) ?? {}
    assert.equal(snapshot.activeDomains[0].source, "match")
  } finally { await stop(h) }
})

test("one keyword does not put a domain on", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout of the dashboard")

    assert.deepEqual(h.status.get("s1").target.domains, [])
    assert.doesNotMatch(said(h.transcript), /# Web design rules/)
  } finally { await stop(h) }
})

test("the keywords of the domains are matched on their own", () => {
  const signals = extractDomainSignals(DOMAIN_REGISTRY)

  const matched = matchDomainScopes(
    { text: "let us talk about the core loop and the game design" },
    signals,
  )
  assert.deepEqual(matched.map((m) => m.id), ["game-design"])

  assert.deepEqual(matchDomainScopes({ text: "the core loop of the game" }, signals), [])
  assert.deepEqual(matchDomainScopes({ text: "nothing of the sort here" }, signals), [])
})

test("a path hint puts a domain on", async () => {
  const h = await startHarness(PATH_REGISTRY)
  try {
    await h.say("have a look at 05_documentation/docs/harness/domains.md")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "technical-writing", source: "match" }])
    assert.match(said(h.transcript), /# Technical writing rules/)
  } finally { await stop(h) }
})

test("a domain whose work has left the session falls away", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout and the web design of the dashboard")
    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])

    await h.say("now the database schema of the app")

    assert.deepEqual(h.status.get("s1").target.domains, [])
    // The craft domain left the session: the notice travels with the transcript of the turn
    // that follows it.
    await h.say("the schema of the app")
    assert.match(said(h.transcript), /withdrawn/)
  } finally { await stop(h) }
})

test("a worn domain stays while the work still speaks of it", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout and the web design of the dashboard")

    for (let i = 0; i < 8; i++) {
      await h.run("tool:execute.before", { sessionID: "s1", tool: "shell", input: { command: "ls" } })
    }
    await h.say("and the css layout of the cards")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])
    assert.match(said(h.transcript), /# Web design rules/)
  } finally { await stop(h) }
})

test("a domain a project handbook brings along stays when unrelated prompts arrive", async () => {
  const h = await startHarness()
  try {
    await h.say("work on noble-rot/engine.ts")

    await h.say("now check the save format")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "game-design", source: "project" }])
    assert.match(said(h.transcript), /# Game design rules/)
  } finally { await stop(h) }
})

test("the skills of the domains are due to the session and the catalogue of the host stays untouched", async () => {
  const h = await startHarness()
  try {
    await h.say("the css layout and web design plus game design and core loop")

    // The service holds the skills of the session: they travel into the transcript of the
    // session, and the catalogue of the host is never touched.
    const answer = await h.service.ask("s1", ["prompt"])
    const skills = answer.deliveries
      .filter((delivery) => delivery.owner === "skills")
      .map((delivery) => delivery.id)
    assert.equal(skills.includes("skill:web-craft:full"), true)
    assert.equal(skills.includes("skill:shared-craft:full"), true)
    assert.deepEqual(h.skills, []) // the catalogue of the host is never touched
  } finally { await stop(h) }
})

test("the conditional instruction of a domain speaks while the domain is active", async () => {
  const compiled = compileTargetInstructions(DOMAIN_REGISTRY)
  const instruction = compiled.find((entry) => entry.id === "domain:web-design:contrast")
  assert.ok(instruction, "the conditional instruction of the domain is compiled")

  const snapshot = (activeDomains: { id: string }[]) => ({
    id: "noble",
    derived: true,
    unmatched: false,
    skills: [],
    loadedSkills: [],
    lastPrompt: "",
    useTargets: [],
    activeDomains,
  })

  let state = snapshot([{ id: "web-design" }])
  const ctx = {
    state: <T>(namespace: string) => (namespace === "target" ? (state as unknown as T) : undefined),
    payload: {},
    toolCalls: 0,
  } as any

  assert.equal(await instruction.when!(ctx), true)

  state = snapshot([])
  assert.equal(await instruction.when!(ctx), false)
})

test("the conditional instructions of a domain speak once while it is active", async () => {
  const h = await startHarness()
  try {
    await h.say("work on noble-rot/engine.ts")

    // The conditional instruction of the domain speaks once while the domain is active.
    const spoken = said(h.transcript)
    assert.equal(spoken.match(/The core loop must be clear\./g)?.length, 1)
  } finally { await stop(h) }
})
