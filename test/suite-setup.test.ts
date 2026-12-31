/**
 * Suite-level environment isolation (`test/suite-setup.ts`).
 *
 * Every test file runs with `--import ./dist/test/suite-setup.js`. These tests prove that a
 * test run starts without any ambient running-service address of the host machine (such as
 * `SQUIRRELEVANT_ENDPOINT`, `RIZZSTRUCTIONS_SERVICE_URL`, `RIZZSTRUCTIONS_STATE_DIR` or
 * `REQCOON_RECORDS_URL`), so a service started by a test never reaches the real model gateway or
 * live machine services, while still honoring an address that a test passes explicitly.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { modelEndpointOf } from "../src/adapters/quotapus.js"
import { liveServiceUrl } from "../src/service/client.js"
import {
  startRizzstructionsService,
  type IdentificationOutcome,
  type TargetRegistry,
} from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { MACHINE_SERVICE_ENV } from "./suite-setup.js"

const execFileAsync = promisify(execFile)

/**
 * Registry with one weak keyword signal: deterministic scoring stays below threshold, so
 * `/identify` calls the model gateway whenever an endpoint is active and answers
 * `model-unavailable` when none is configured.
 */
const AMBIGUOUS_REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    board: {
      description: "The remote server host.",
      scopes: {
        develop: {
          match: { hosts: ["192.0.2.10"], keywords: ["targets.json"] },
        },
      },
    },
  },
}

const AMBIGUOUS_WORK = "please change the targets.json of the machine"

function createAmbiguousConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-suite-setup-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(AMBIGUOUS_REGISTRY, null, 2))
  return dir
}

test("the running test process starts without any running-service address of the host machine", () => {
  for (const name of MACHINE_SERVICE_ENV) {
    assert.equal(process.env[name], undefined, `${name} must be cleared before tests run`)
  }
  assert.equal(modelEndpointOf({}, process.env), undefined)
  assert.equal(liveServiceUrl(process.env), undefined)
})

test("suite-setup strips ambient service addresses from a poisoned shell before a test runs", async () => {
  const configDir = createAmbiguousConfigDir()
  const fakeHostStateDir = join(configDir, "host-rizz-state")
  mkdirSync(fakeHostStateDir, { recursive: true })
  writeFileSync(
    join(fakeHostStateDir, "service.json"),
    JSON.stringify({ url: "http://127.0.0.1:49999", pid: process.pid, startedAt: "2026-01-01T00:00:00.000Z" }),
  )

  const trap = await FakeQuotapus.start('{"target":"board","confidence":0.95}')
  try {
    const poisonedEnv: NodeJS.ProcessEnv = { ...process.env }
    for (const name of MACHINE_SERVICE_ENV) {
      poisonedEnv[name] = `http://service.example.invalid/${name.toLowerCase()}`
    }
    poisonedEnv.SQUIRRELEVANT_ENDPOINT = trap.address
    poisonedEnv.RIZZSTRUCTIONS_SERVICE_URL = "http://127.0.0.1:49998"
    poisonedEnv.RIZZSTRUCTIONS_STATE_DIR = fakeHostStateDir
    poisonedEnv.REQCOON_RECORDS_URL = "http://127.0.0.1:49997"

    const suiteSetupUrl = new URL("./suite-setup.js", import.meta.url).href
    const quotapusAdapterUrl = new URL("../src/adapters/quotapus.js", import.meta.url).href
    const clientUrl = new URL("../src/service/client.js", import.meta.url).href
    const indexUrl = new URL("../src/index.js", import.meta.url).href

    const probeOutputPath = join(configDir, "probe-result.json")
    const probeScript = `
      import { writeFileSync } from "node:fs"
      const [configDir, probeOutputPath, suiteSetupUrl, quotapusAdapterUrl, clientUrl, indexUrl, workText] = process.argv.slice(1)
      const { MACHINE_SERVICE_ENV } = await import(suiteSetupUrl)
      const { modelEndpointOf } = await import(quotapusAdapterUrl)
      const { liveServiceUrl } = await import(clientUrl)
      const { startRizzstructionsService } = await import(indexUrl)

      const remainingEnv = MACHINE_SERVICE_ENV.filter((name) => process.env[name] !== undefined)
      const modelEndpoint = modelEndpointOf({}, process.env) ?? null
      const serviceUrl = liveServiceUrl(process.env) ?? null

      const service = await startRizzstructionsService({ configDir, port: 0, announce: false })
      try {
        const res = await fetch(service.url + "/identify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ program: "claude-code", session: "s1", workText }),
        })
        const identify = await res.json()
        writeFileSync(probeOutputPath, JSON.stringify({ remainingEnv, modelEndpoint, serviceUrl, identify }))
      } finally {
        await service.close()
      }
    `

    await execFileAsync(
      process.execPath,
      [
        "--import",
        suiteSetupUrl,
        "--input-type=module",
        "-e",
        probeScript,
        configDir,
        probeOutputPath,
        suiteSetupUrl,
        quotapusAdapterUrl,
        clientUrl,
        indexUrl,
        AMBIGUOUS_WORK,
      ],
      { env: poisonedEnv, encoding: "utf8" },
    )

    const result = JSON.parse(readFileSync(probeOutputPath, "utf8")) as {
      remainingEnv: string[]
      modelEndpoint: string | null
      serviceUrl: string | null
      identify: IdentificationOutcome
    }

    assert.deepEqual(result.remainingEnv, [], "every ambient service variable must be removed")
    assert.equal(result.modelEndpoint, null, "modelEndpointOf must ignore outer shell SQUIRRELEVANT_ENDPOINT")
    assert.equal(result.serviceUrl, null, "liveServiceUrl must ignore outer shell RIZZSTRUCTIONS_SERVICE_URL and RIZZSTRUCTIONS_STATE_DIR")
    assert.equal(result.identify.ok, false)
    if (!result.identify.ok) {
      assert.equal(result.identify.error.kind, "model-unavailable")
    }
    assert.equal(trap.requests.length, 0, "a test service must never contact the outer shell model gateway")
  } finally {
    await trap.stop()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a test that passes SQUIRRELEVANT_ENDPOINT explicitly still reaches its own model double", async () => {
  const configDir = createAmbiguousConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.95}')
  const service = await startRizzstructionsService({
    configDir,
    port: 0,
    announce: false,
    env: { ...process.env, SQUIRRELEVANT_ENDPOINT: quotapus.address },
  })
  try {
    assert.equal(modelEndpointOf({}, { SQUIRRELEVANT_ENDPOINT: quotapus.address }), quotapus.address)
    const res = await fetch(`${service.url}/identify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "claude-code", session: "s1", workText: AMBIGUOUS_WORK }),
    })
    assert.equal(res.status, 200)
    const answer = (await res.json()) as IdentificationOutcome
    assert.equal(answer.ok, true)
    if (answer.ok) {
      assert.equal(answer.identification.target, "board")
      assert.equal(answer.identification.layer, "llm")
    }
    assert.equal(quotapus.requests.length, 1)
  } finally {
    await service.close()
    await quotapus.stop()
    rmSync(configDir, { recursive: true, force: true })
  }
})
