import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { validateRegistryForSave, type TargetRegistry, type TargetSessionSnapshot } from "../src/index.js"
import { HistoryStore } from "../src/service/history-store.js"
import type { HookFactOverrides, ServiceMoment } from "../src/service/protocol.js"
import { ServiceSessions } from "../src/service/sessions.js"

/**
 * The usage manuals that the tool calls of a session select while the session has a focus
 * (SRQ-RIZ-003): a command, an MCP server, a host or a changed path of the project.
 */

function manualOf(id: string): { rules: string; rulesBrief: string; rulesNudge: string } {
  return { rules: `targets/${id}/USE.md`, rulesBrief: `${id} brief.`, rulesNudge: `${id} nudge.` }
}

const REGISTRY: TargetRegistry = {
  targets: {
    billing: {
      description: "The billing service that others use.",
      scopes: {
        use: {
          ...manualOf("billing"),
          match: {
            keywords: ["billing"],
            commands: ["billctl"],
            hosts: ["billing.example", "billing-box"],
            paths: ["config/billing.toml"],
          },
          mcpServers: [{ name: "billing-server", command: ["billing-mcp"] }],
        },
      },
    },
    search: {
      description: "A search service whose MCP server every program registers on its own.",
      scopes: { use: { ...manualOf("search"), match: { mcpServers: ["Search Cloud"] } } },
    },
    empty: { description: "A project whose usage manual is not written yet.", scopes: { use: { match: { commands: ["emptyctl"] } } } },
  },
}

const SESSION = { program: "claude-code", session: "ses-manuals" }
const FOLDER = "/srv/shop"

/** The service of a machine with the two manuals, and one session in it. */
class ManualSession {
  private readonly root = mkdtempSync(join(tmpdir(), "rizz-manuals-"))
  private readonly history = new HistoryStore({ dir: join(this.root, "history") })
  private sessions: ServiceSessions

  constructor(private readonly registry: unknown) {
    this.sessions = this.start()
  }

  private start(): ServiceSessions {
    for (const id of ["billing", "search"]) {
      mkdirSync(join(this.root, "targets", id), { recursive: true })
      writeFileSync(join(this.root, "targets", id, "USE.md"), `How to use ${id}.`)
    }
    writeFileSync(join(this.root, "targets.json"), JSON.stringify(this.registry))
    const memoryDir = join(this.root, "session-memory")
    return new ServiceSessions({ configDir: this.root, memoryDir, history: this.history, env: { HOME: this.root } })
  }

  /** The manuals of the session in its last step, as the history shows them. */
  manualsInHistory(): unknown {
    return this.history.read(SESSION).at(-1)?.scopes.usageManuals
  }

  restart(): void {
    this.sessions = this.start()
  }

  /** The contract of the session as rattorney publishes it; without abilities the session has no focus. */
  contract(abilities: readonly string[] | undefined, changed?: { at: string; paths: readonly string[] }): void {
    const focus = abilities ? { focus: { abilities } } : {}
    const change = changed ? { lastWrite: changed } : {}
    this.sessions.publish({ ...SESSION, namespace: "contract", value: { ...focus, ...change, paths: changed?.paths ?? [] } })
  }

  /** The program of the session matched these manuals by the words of the messages. */
  matchedByWords(...manuals: string[]): void {
    const value: TargetSessionSnapshot = {
      handbooks: [],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "",
      useTargets: manuals.map((id) => ({ id, skills: [] })),
      activeDomains: [],
    }
    this.sessions.publish({ ...SESSION, namespace: "target", value })
  }

  /** What a moment brings into the session and what it takes out. */
  async at(moment: ServiceMoment, facts: HookFactOverrides): Promise<{ in: string[]; out: string[] }> {
    const answer = await this.sessions.evaluate({ ...SESSION, moments: [moment], overrides: { cwd: FOLDER, ...facts } })
    const manuals = (ids: readonly string[]) => ids.filter((id) => id.startsWith("rule:use:")).map((id) => id.slice(9)).sort()
    return {
      in: manuals(answer.deliveries.filter(({ form }) => form === "full").map(({ id }) => id)),
      out: manuals(answer.withdrawals.map(({ id }) => id)),
    }
  }

  stateOf(namespace: string): unknown {
    return this.sessions.stateOf(SESSION, namespace)
  }

  remove(): void {
    rmSync(this.root, { recursive: true, force: true })
  }
}

async function withSession(run: (session: ManualSession) => Promise<void>, registry: unknown = REGISTRY): Promise<void> {
  const session = new ManualSession(registry)
  try {
    session.contract(["domain:testing"])
    await run(session)
  } finally {
    session.remove()
  }
}

/** The manuals that a session with a focus has after one tool call. */
async function broughtInBy(call: HookFactOverrides): Promise<string[]> {
  let manuals: string[] = []
  await withSession(async (session) => {
    manuals = (await session.at("post-tool", call)).in
  })
  return manuals
}

const run = (command: string): HookFactOverrides => ({ tool: "bash", command })

for (const [kind, calls] of Object.entries({
  "a command of the project": [
    run("billctl list"),
    run("cd /srv && BILL_ENV=test timeout 20 billctl list | head -3"),
    run("npx --yes billctl@4 deploy --dry-run"),
    run("npx @shop/billctl@4 deploy"),
    run("npm exec -- billctl deploy"),
    run("pnpm exec billctl deploy"),
    run("yarn billctl deploy"),
    run("./node_modules/.bin/billctl deploy"),
    run('echo "$(billctl token)"'),
    run("bash -c 'cd /srv && billctl list'"),
    run("ssh build-box bash -s <<'EOF'\ncd /srv\nbillctl list\nEOF"),
    run("echo start; ssh build-box bash -s <<'EOF'\nbillctl list\nEOF"),
  ],
  "an MCP server of the project": [{ tool: "mcp__billing-server__list_invoices" }, { tool: "mcp__billing_server__list_invoices" }],
  "a host of the project": [
    run("curl -s https://billing.example/api/v1 | jq .total"),
    run("curl -s https://Billing.Example/api/v1"),
    run("scp notes.txt admin@billing-box:/srv/"),
    run("REMOTE=http://billing.example:8080 ./sync.sh"),
    run("ssh build-box 'docker exec billing-box cat /etc/app.conf'"),
    run("ssh build-box bash -s <<'EOF'\nBOX=billing-box\ndocker logs \"$BOX\"\nEOF"),
    { tool: "WebFetch", addresses: ["https://billing.example/docs?page=2"] },
  ],
  "a changed path of the manual": [
    { tool: "edit", path: "/srv/shop/config/billing.toml" },
    { tool: "Write", path: "config/billing.toml" },
    { tool: "Write", path: "billing.toml", cwd: "/srv/shop/config" },
  ],
} satisfies Record<string, HookFactOverrides[]>)) {
  test(`${kind} selects the usage manual`, async () => {
    for (const call of calls) assert.deepEqual(await broughtInBy(call), ["billing"], JSON.stringify(call))
  })
}

test("a manual names an MCP server that another place registers", async () => {
  assert.deepEqual(await broughtInBy({ tool: "mcp__search_cloud__find" }), ["search"])
})

test("a shell command that changes a path of the manual selects the manual", () =>
  withSession(async (session) => {
    session.contract(["domain:testing"], { at: "2026-12-25T10:00:00.000Z", paths: ["config/billing.toml"] })
    assert.deepEqual((await session.at("post-tool", run("sed -i s/a/b/ config/billing.toml"))).in, ["billing"])
  }))

test("what is only written, searched or read selects no manual", async () => {
  const calls: HookFactOverrides[] = [
    run("grep -rn billctl docs"),
    run("grep -rn billing.example docs"),
    run("echo billing.example"),
    run('git commit -m "Run billctl against https://billing.example"'),
    run("cat > notes.md <<'EOF'\nbillctl list\ncurl https://billing.example\nEOF"),
    run("ssh build-box true; cat <<'EOF'\nbillctl list\nEOF"),
    run("cat config/billing.toml"),
    run("ls /srv/billing-box/ logs/billing-box.log billing-box-old"),
    run("curl https://billing.example.org https://mybilling.example https://billing-example"),
    { tool: "read", path: "/srv/shop/config/billing.toml" },
    { tool: "edit", path: "/srv/shop/docs/billing.md" },
    { tool: "mcp__billing__list_invoices" },
    { tool: "WebFetch", addresses: ["https://example.org/billing.example"] },
  ]
  for (const call of calls) assert.deepEqual(await broughtInBy(call), [], JSON.stringify(call))
})

test("a word selects no manual while the session has a focus, and one without a focus", () =>
  withSession(async (session) => {
    const words = { prompt: "Ask billing at https://billing.example, or run billctl." }
    session.matchedByWords("billing")
    assert.deepEqual((await session.at("prompt", words)).in, [])
    session.contract(undefined)
    assert.deepEqual((await session.at("prompt", words)).in, ["billing"])
  }))

test("a selected manual stays when the focus changes and when the service starts again", () =>
  withSession(async (session) => {
    assert.deepEqual((await session.at("post-tool", run("billctl list"))).in, ["billing"])
    session.contract(["domain:writing"])
    assert.deepEqual(await session.at("post-tool", run("ls")), { in: [], out: [] })
    session.restart()
    session.contract(["domain:writing"])
    assert.deepEqual(await session.at("post-tool", run("ls")), { in: [], out: [] }, "the context still holds the manual")
    assert.deepEqual(session.stateOf("manuals"), ["billing"])
    await session.at("session-deleted", {})
    session.restart()
    session.contract(["domain:writing"])
    await session.at("post-tool", run("ls"))
    assert.deepEqual(session.stateOf("manuals"), [], "the session is over")
  }))

test("the selections of several calls add up, and the history names them", () =>
  withSession(async (session) => {
    session.matchedByWords("empty")
    await session.at("post-tool", run("billctl list && emptyctl list"))
    await session.at("post-tool", { tool: "mcp__search_cloud__find" })
    assert.deepEqual(session.stateOf("manuals"), ["billing", "search"], "a project without a usage manual has none to select")
    assert.deepEqual(session.manualsInHistory(), ["billing", "search"])
  }))

test("a call from before the first focus counts, and the focus adds the manuals it names", () =>
  withSession(async (session) => {
    session.contract(undefined)
    assert.deepEqual((await session.at("post-tool", run("billctl list"))).in, [])
    assert.equal(session.stateOf("manuals"), undefined, "without a focus the words decide")
    session.contract(["use:search"])
    assert.deepEqual((await session.at("post-tool", run("ls"))).in, ["billing", "search"])
    assert.deepEqual(session.stateOf("manuals"), ["billing", "search"])
  }))

test("commands and MCP servers in a wrong shape select nothing and leave the other manuals working", () => {
  const match = { commands: "billctl", mcpServers: [7] }
  const broken = { ...REGISTRY.targets?.billing, scopes: { use: { ...manualOf("billing"), match, mcpServers: [{}] } } }
  return withSession(
    async (session) => {
      assert.deepEqual((await session.at("post-tool", run("billctl list"))).in, [])
      assert.deepEqual((await session.at("post-tool", { tool: "mcp__search_cloud__find" })).in, ["search"])
    },
    { targets: { ...REGISTRY.targets, billing: broken } },
  )
})

test("only the usage manual may name commands and MCP servers, and it names them in lists", () => {
  const match = { commands: ["billctl"] }
  const errorOf = (registry: unknown): string => {
    const answer = validateRegistryForSave(registry)
    return answer.ok ? "" : answer.error
  }
  assert.equal(errorOf(REGISTRY), "")
  assert.match(errorOf({ targets: { shop: { scopes: { use: { match: { commands: "billctl" } } } } } }), /commands .*must be a list of names/)
  assert.match(errorOf({ targets: { shop: { scopes: { use: { match: { mcpServers: [1] } } } } } }), /mcpServers .*must be a list of names/)
  for (const elsewhere of [
    { targets: { shop: { match } } },
    { targets: { shop: { scopes: { develop: { match } } } } },
    { domains: { craft: { match } } },
  ]) {
    assert.match(errorOf(elsewhere), /only the use scope .*commands/i)
  }
})
