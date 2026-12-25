/**
 * One refused text of the playbook in a running session (SRQ-RIZ-037, SRQ-RIZ-044).
 *
 * A rizz that lacks one of its three forms, or whose trigger or until names an unknown condition, is
 * refused. The refusal concerns that rizz alone: the session gets every other text, and it hears
 * once which text is missing and why.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import {
  startRizzstructionsService,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceMissing,
} from "../src/index.js"
import { machine } from "./rizzplays-test-machine.js"

/** A complete playbook: one text of every kind that a session can carry. */
function completePlaybook() {
  const forms = (name: string) => ({ full: `${name} in full.`, brief: `${name} brief.`, nudge: `${name} nudge.` })
  const rulesOf = (folder: string) => ({ rules: `${folder}/AGENTS.md`, rulesBrief: `${folder} brief.`, rulesNudge: `${folder} nudge.` })
  const entry = (name: string) => ({ brief: `${name} brief.`, nudge: `${name} nudge.` })
  return {
    general: { reminders: [{ id: "stay-calm", title: "Stay calm", forms: forms("Stay calm") }, { id: "be-brief", title: "Be brief", forms: forms("Be brief") }] },
    skills: { "shop-workflow": entry("Workflow"), "shop-prices": entry("Prices"), "test-craft": entry("Test-craft") } as Record<string, { brief?: string; nudge?: string; triggers?: object[] }>,
    targets: {
      shop: { description: "The shop.", scopes: { develop: { ...rulesOf("targets/shop"), skills: ["shop-workflow", "shop-prices"] } } },
    },
    domains: {
      testing: {
        description: "The craft of a test.",
        ...rulesOf("domains/testing"),
        skills: ["test-craft"],
        conditionalInstructions: [
          { id: "read-the-failure", label: "Read the failure", on: ["tool.after"], forms: forms("Read the failure"), trigger: { when: { commandMatches: "npm test" }, followUpAction: "Read the first failure." } },
        ],
      },
    },
  }
}

type Playbook = ReturnType<typeof completePlaybook>

/** Every kind of text, the id a session knows it by, what is wrong with it, and the cause the session hears. */
const GAPS: readonly { kind: string; id: string; cause: string; plant: (playbook: any) => void }[] = [
  { kind: "a skill without an entry", id: "skill:shop-workflow", cause: ": brief, nudge.", plant: (p) => delete p.skills["shop-workflow"] },
  { kind: "a skill without a nudge", id: "skill:shop-workflow", cause: ": nudge.", plant: (p) => delete p.skills["shop-workflow"].nudge },
  { kind: "a project handbook", id: "rule:target:shop", cause: ": nudge.", plant: (p) => delete p.targets.shop.scopes.develop.rulesNudge },
  { kind: "a craft domain", id: "rule:domain:testing", cause: ": brief.", plant: (p) => delete p.domains.testing.rulesBrief },
  { kind: "a reminder", id: "reminder:stay-calm", cause: ": full.", plant: (p) => delete p.general.reminders[0].forms.full },
  { kind: "a conditional instruction", id: "domain:testing:read-the-failure", cause: ": brief.", plant: (p) => (p.domains.testing.conditionalInstructions[0].forms.brief = " ") },
  { kind: "a conditional instruction with an unknown condition in its trigger", id: "domain:testing:read-the-failure", cause: '"comandMatches"', plant: (p) => (p.domains.testing.conditionalInstructions[0].trigger.when = { comandMatches: "npm test" }) },
  { kind: "a conditional instruction with an unknown condition in its until", id: "domain:testing:read-the-failure", cause: '"outputMatch"', plant: (p) => (p.domains.testing.conditionalInstructions[0].until = { outputMatch: "ok" }) },
  { kind: "a skill with an unknown condition in its trigger", id: "skill:shop-workflow", cause: '"pathContain"', plant: (p) => (p.skills["shop-workflow"].triggers = [{ pathContain: ["shop/"] }]) },
]

/** A service of its own with a playbook of its own. */
class PlaybookService {
  private constructor(
    private readonly service: RizzstructionsService,
    private readonly root: string,
  ) {}

  static async start(plant: (playbook: Playbook) => void = () => {}): Promise<PlaybookService> {
    const { env, dir } = machine()
    const playbook = join(dir, "playbook")
    const write = (path: string, content: string): void => {
      mkdirSync(dirname(join(playbook, path)), { recursive: true })
      writeFileSync(join(playbook, path), content)
    }
    for (const folder of ["targets/shop", "domains/testing"]) write(`${folder}/AGENTS.md`, `The rules of ${folder}.`)
    for (const path of ["targets/shop/skills/shop-workflow", "targets/shop/skills/shop-prices", "domains/testing/skills/test-craft"]) {
      write(`${path}/SKILL.md`, `---\nname: ${path}\ndescription: ${path}\n---\nThe body of ${path}.`)
    }
    const started = new PlaybookService(await startRizzstructionsService({ configDir: playbook, port: 0, announce: false, env }), dir)
    started.save(plant)
    return started
  }

  /** The developer saves the playbook, complete but for what `plant` takes out of it. */
  save(plant: (playbook: Playbook) => void = () => {}): void {
    const playbook = completePlaybook()
    plant(playbook)
    writeFileSync(join(this.root, "playbook", "targets.json"), JSON.stringify(playbook, null, 2))
  }

  private async post(route: string, body: Record<string, unknown>): Promise<ServiceEventAnswer> {
    const response = await fetch(`${this.service.url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "claude-code", ...body }),
    })
    assert.equal(response.status, 200, `${route} answers`)
    return (await response.json()) as ServiceEventAnswer
  }

  /** The work of a session selects its scopes. */
  async work(session: string, handbooks: readonly string[], domains: readonly string[]): Promise<void> {
    await this.post("/state", {
      session,
      namespace: "target",
      value: { handbooks, derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: domains.map((id) => ({ id, source: "project", skills: [] })) },
    })
  }

  prompt(session: string): Promise<ServiceEventAnswer> {
    return this.post("/event", { session, moments: ["prompt"], overrides: { prompt: "Please have a look at this." } })
  }

  call(session: string, command: string): Promise<ServiceEventAnswer> {
    return this.post("/event", { session, moments: ["post-tool"], overrides: { tool: "bash", command, output: "ok" } })
  }

  async close(): Promise<void> {
    await this.service.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

/** Run a test on a service of its own. */
async function withPlaybook(plant: ((playbook: Playbook) => void) | undefined, run: (service: PlaybookService) => Promise<void>): Promise<void> {
  const service = await PlaybookService.start(plant)
  try {
    await run(service)
  } finally {
    await service.close()
  }
}

/** The ids an answer delivers in full. */
function spokenInFull(answer: ServiceEventAnswer): string[] {
  return answer.deliveries.filter((delivery) => delivery.form === "full").map((delivery) => delivery.id.replace(/^(skill:.+):full$/, "$1"))
}

/** A session at work: what it hears in full, step by step, and every gap it is told about. */
async function workThrough(service: PlaybookService): Promise<{ steps: string[][]; missing: ServiceMissing[] }> {
  await service.work("ses-work", ["shop"], ["testing"])
  const answers = [await service.prompt("ses-work"), await service.call("ses-work", "ls"), await service.call("ses-work", "npm test"), await service.call("ses-work", "ls")]
  return { steps: answers.map((answer) => spokenInFull(answer).sort()), missing: answers.flatMap((answer) => answer.missing) }
}

for (const { kind, id, cause, plant } of GAPS) {
  test(`SRQ-RIZ-037 + SRQ-RIZ-044: ${kind} is left out and reported once, and every other text arrives`, async () => {
    let complete: Awaited<ReturnType<typeof workThrough>> | undefined
    await withPlaybook(undefined, async (service) => {
      complete = await workThrough(service)
    })
    assert.deepEqual(complete!.missing, [], "a complete playbook misses nothing")
    assert.ok(complete!.steps.flat().includes(id), "the complete text speaks in this work")

    await withPlaybook(plant, async (service) => {
      const broken = await workThrough(service)
      assert.deepEqual(broken.steps, complete!.steps.map((step) => step.filter((entry) => entry !== id)))
      assert.deepEqual(broken.missing.map(({ id: gap, reason }) => ({ gap, reason })), [{ gap: id, reason: "text-refused" }])
      const detail = broken.missing[0]!.detail
      assert.ok(detail.includes(id) && detail.includes(cause), `the report names the text and what is wrong with it: ${detail}`)
      assert.match(detail, /rizzstructions validate/, "the report names the way out")
    })
  })

  test(`${kind} speaks in full as soon as the developer has completed it, in the same session`, () =>
    withPlaybook(plant, async (service) => {
      await workThrough(service)
      service.save()
      const answers = [await service.prompt("ses-work"), await service.call("ses-work", "npm test")]
      assert.ok(answers.flatMap(spokenInFull).includes(id))
      assert.deepEqual(answers.flatMap((answer) => answer.missing), [])
    }))
}

test("a session hears nothing of the gap in a project it does not work on, and nothing leaves it that never spoke", () =>
  withPlaybook(GAPS[2]!.plant, async (service) => {
    await service.work("ses-other", [], ["testing"])
    const other = await service.prompt("ses-other")
    assert.deepEqual(other.missing, [])
    assert.ok(spokenInFull(other).includes("rule:domain:testing"))

    await service.work("ses-shop", ["shop"], [])
    await service.prompt("ses-shop")
    await service.work("ses-shop", [], [])
    const left = await service.call("ses-shop", "ls")
    assert.deepEqual(left.withdrawals.map(({ id }) => id).sort(), ["shop-prices", "shop-workflow"], "the skills leave, the refused rules were never there")
  }))
