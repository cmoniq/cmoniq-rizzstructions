/**
 * A hint of the playbook in a wrong shape (SRQ-RIZ-003, SRQ-RIZ-037).
 *
 * The hints select the project handbooks, the usage manuals and the craft domains. A number or an
 * object as a hint must not stop the instructions of a session, and a text must not be split into
 * its letters: the hint is left out, the session hears it once, and the validation refuses it.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { validateRegistryForSave, type TargetRegistry } from "../src/index.js"
import type { ServiceEventAnswer } from "../src/service/protocol.js"
import { refreshScopeDomains } from "../src/service/scope.js"
import { ServiceSessions } from "../src/service/sessions.js"
import { resolveScopes } from "../src/targets/scopes.js"
import type { TargetSessionSnapshot } from "../src/targets/types.js"

/** The hints that every place may name; a usage manual may name two more. */
const HINTS = ["repos", "paths", "hosts", "keywords"]
const HINTS_OF_A_MANUAL = [...HINTS, "commands", "mcpServers"]

/** What a developer may write in the place of a list of names. */
const WRONG_SHAPES: readonly unknown[] = [7, true, { name: "marvin" }, "personal-hermes", ["marvin", 7], [" "]]

const rulesOf = (path: string) => ({ rules: path, rulesBrief: "Brief.", rulesNudge: "Nudge." })

/** A playbook with these hints at one place, and next to it a project whose hints are fine. */
const PLACES: Record<string, { readonly hints: readonly string[]; readonly playbookWith: (match: object) => object }> = {
  "a project handbook without scopes": { hints: HINTS, playbookWith: (match) => ({ targets: { marvin: { ...rulesOf("targets/marvin/AGENTS.md"), match } } }) },
  "a develop scope": { hints: HINTS, playbookWith: (match) => ({ targets: { marvin: { scopes: { develop: { ...rulesOf("targets/marvin/AGENTS.md"), match } } } } }) },
  "a use scope": { hints: HINTS_OF_A_MANUAL, playbookWith: (match) => ({ targets: { marvin: { scopes: { use: { ...rulesOf("targets/marvin/USE.md"), match } } } } }) },
  "a craft domain": { hints: HINTS, playbookWith: (match) => ({ domains: { marvin: { ...rulesOf("domains/marvin/AGENTS.md"), match } } }) },
}

for (const [place, { hints, playbookWith }] of Object.entries(PLACES)) {
  test(`the validation refuses every hint of ${place} that is not a list of names`, () => {
    const refusalOf = (match: object) => {
      const answer = validateRegistryForSave(playbookWith(match), { rizzplaySkills: [] })
      return answer.ok ? "" : answer.error
    }
    for (const hint of hints) {
      assert.equal(refusalOf({ [hint]: ["marvin"] }), "")
      assert.equal(refusalOf({ [hint]: [] }), "")
      for (const wrong of WRONG_SHAPES) {
        const refusal = refusalOf({ [hint]: wrong })
        assert.ok(refusal.includes(`The ${hint} in the match of`) && refusal.includes('"marvin"') && refusal.includes("must be a list of names"), `${hint} ${JSON.stringify(wrong)}: ${refusal}`)
      }
    }
  })

  test(`a wrong hint of ${place} selects nothing, and the right hint next to it still selects`, () => {
    const selectedBy = (match: object): string[] => {
      const { handbooks, useTargets, domains } = resolveScopes(playbookWith(match) as TargetRegistry, "/nowhere", { text: "please fix a typo in the readme of radicale-server and caldav", paths: [] })
      return [...handbooks, ...useTargets, ...domains].map(({ id }) => id)
    }
    for (const hint of HINTS) for (const wrong of WRONG_SHAPES) assert.deepEqual(selectedBy({ [hint]: wrong }), [], `${hint} ${JSON.stringify(wrong)}`)
    for (const wrong of WRONG_SHAPES) assert.deepEqual(selectedBy({ paths: wrong, keywords: ["radicale-server", "caldav"] }), ["marvin"])
  })
}

test("a list with one wrong entry still selects by its right names", () => {
  for (const [place, { playbookWith }] of Object.entries(PLACES)) {
    const { handbooks, useTargets, domains } = resolveScopes(playbookWith({ keywords: ["radicale-server", 7, "caldav"] }) as TargetRegistry, "/nowhere", { text: "radicale-server and caldav", paths: [] })
    assert.deepEqual([...handbooks, ...useTargets, ...domains].map(({ id }) => id), ["marvin"], place)
  }
})

test("a craft domain that the words selected stays when a file is touched and its path hint is wrong", () => {
  const touched = { program: "claude-code", session: "s1", moments: ["post-tool"], overrides: { path: "src/shop.ts" } } as const
  const selected = { activeDomains: [{ id: "marvin", source: "match", skills: [] }] } as unknown as TargetSessionSnapshot
  const domainsWith = (paths: unknown) =>
    refreshScopeDomains(PLACES["a craft domain"]!.playbookWith({ paths, keywords: ["caldav"] }) as TargetRegistry, selected, touched, [])?.activeDomains?.map(({ id }) => id)
  for (const wrong of WRONG_SHAPES.filter((shape) => !Array.isArray(shape))) assert.deepEqual(domainsWith(wrong), ["marvin"], JSON.stringify(wrong))
  assert.deepEqual(domainsWith(["caldav/"]), [], "a right path hint decides once a file is touched")
})

/** A session of the service on a playbook with a project handbook `shop` and a usage manual `marvin`. */
async function withPlaybook(hosts: unknown, run: (step: (command: string) => Promise<ServiceEventAnswer>, save: (hosts: unknown) => void) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "rizz-hints-"))
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const save = (wanted: unknown): void =>
    write("targets.json", JSON.stringify({
      targets: {
        shop: { scopes: { develop: rulesOf("targets/shop/AGENTS.md") } },
        marvin: { scopes: { use: { ...rulesOf("targets/marvin/USE.md"), match: { hosts: wanted, commands: ["hermes"] } } } },
      },
    }))
  write("targets/shop/AGENTS.md", "The rules of the shop.")
  write("targets/marvin/USE.md", "How to use Marvin.")
  save(hosts)
  const session = { program: "claude-code", session: "ses-hints" }
  const sessions = new ServiceSessions({ configDir: root, env: { HOME: root } })
  sessions.publish({ ...session, namespace: "contract", value: { focus: { abilities: ["target:shop"] }, paths: [] } })
  try {
    await run((command) => sessions.evaluate({ ...session, moments: ["post-tool"], overrides: { cwd: root, tool: "bash", command, output: "ok" } }), save)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const spokenIds = (answer: ServiceEventAnswer): string[] => answer.deliveries.map(({ id }) => id)

for (const wrong of WRONG_SHAPES) {
  test(`a session with the hosts ${JSON.stringify(wrong)} gets every instruction and hears of the hint once`, () =>
    withPlaybook(wrong, async (step) => {
      const first = await step("hermes status")
      assert.ok(spokenIds(first).includes("rule:target:shop"), "the project handbook arrives")
      assert.ok(spokenIds(first).includes("rule:use:marvin"), "the right hint of the same usage manual still selects it")
      assert.deepEqual(first.missing.map(({ reason }) => reason), ["hint-refused"])
      const detail = first.missing[0]!.detail
      assert.match(detail, /The hosts in the match of the use scope of the project handbook "marvin" must be a list of names/)
      assert.match(detail, /rizzstructions validate/, "the report names the way out")
      assert.deepEqual((await step("ls")).missing, [], "the session hears of it once")
    }))
}

test("a hint that the developer repairs selects again in the same session", () =>
  withPlaybook("personal-hermes", async (step, save) => {
    assert.ok(!spokenIds(await step("ssh personal-hermes uptime")).includes("rule:use:marvin"))
    save(["personal-hermes"])
    const repaired = await step("ssh personal-hermes uptime")
    assert.ok(spokenIds(repaired).includes("rule:use:marvin"))
    assert.deepEqual(repaired.missing, [])
  }))
