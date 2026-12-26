import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  QUOTA_ADVICE_RULE_ID,
  QUOTA_ADVICE_STATE_NAMESPACE,
  startRizzstructionsService,
  type ServiceEventAnswer,
} from "../src/index.js"

const HOUR = 60 * 60 * 1000

/** The advice of quotapus to go on with another subscription. */
function adviceFor(subscription: string): unknown {
  const resetAt = new Date(Date.now() + 40 * HOUR).toISOString()
  const pool = { rank: 1, subscription, label: subscription, pool: "general", primaryUrgency: 2.5, reason: "57% week left", week: { resetAt } }
  return { readAt: new Date().toISOString(), recommended: [pool] }
}

test("a session does not hear a recommendation again after a restart of the service (SRQ-RIZ-079)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-quota-restart-"))
  const toolsFile = join(dir, "cmoniq-tools.json")
  writeFileSync(join(dir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }))
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { quotapus: { package: "@cmoniq/cmoniq-quotapus", enabled: true } } }))
  const start = () =>
    startRizzstructionsService({
      configDir: dir,
      announce: false,
      memoryDir: join(dir, "session-memory"),
      env: { ...process.env, HOME: dir, XDG_STATE_HOME: join(dir, "state"), XDG_CONFIG_HOME: join(dir, "config"), CMONIQ_TOOLS_FILE: toolsFile },
    })
  let service = await start()
  const post = async (route: string, body: unknown): Promise<unknown> => {
    const headers = { "content-type": "application/json" }
    return (await fetch(`${service.url}${route}`, { method: "POST", headers, body: JSON.stringify(body) })).json()
  }
  /** How often the next prompt brings the advice that quotapus publishes before it. */
  const countAdvice = async (subscription: string): Promise<number> => {
    await post("/state", { program: "quotapus", scope: "machine", namespace: QUOTA_ADVICE_STATE_NAMESPACE, value: adviceFor(subscription) })
    const answer = await post("/event", { program: "antigravity", session: "ses-1", moments: ["prompt"], overrides: { prompt: "Go on." } })
    return (answer as ServiceEventAnswer).deliveries.filter(({ id }) => id === QUOTA_ADVICE_RULE_ID).length
  }

  try {
    assert.equal(await countAdvice("claude"), 1)
    await service.close()
    service = await start()
    assert.equal(await countAdvice("claude"), 0)
    assert.equal(await countAdvice("minimax"), 1, "another recommendation is new to the session")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
