/**
 * The address of the model gateway.
 *
 * The tool asks the gateway, and the gateway forwards the call to quotapus: the tool
 * holds no address of its own, and the harness names the address in the environment.
 * Proves TST-HRN-102 — the row of the harness that names this work (the tools of the
 * ecosystem send their model calls to the gateway).
 *
 * The tests are hermetic: no model is called and no key is used.
 */

import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { modelEndpointOf } from "../src/adapters/quotapus.js"

/** The address of the gateway on the machine of the developer. */
const GATEWAY = "http://127.0.0.1:8792"

test("the environment of the harness names the address of the gateway", () => {
  assert.equal(modelEndpointOf({}, { SQUIRRELEVANT_ENDPOINT: GATEWAY }), GATEWAY)
})

test("the wiring of the host wins over the environment", () => {
  assert.equal(
    modelEndpointOf(
      { modelEndpoint: "http://127.0.0.1:9000" },
      { SQUIRRELEVANT_ENDPOINT: GATEWAY },
    ),
    "http://127.0.0.1:9000",
  )
})

test("the trailing slashes of the address are no part of it", () => {
  assert.equal(modelEndpointOf({}, { SQUIRRELEVANT_ENDPOINT: `${GATEWAY}//` }), GATEWAY)
})

test("without an address there is none: the configuration of quotapus names no address", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-model-endpoint-"))
  const config = join(dir, "quotapus.json")
  writeFileSync(config, JSON.stringify({ port: 8791 }))
  assert.equal(modelEndpointOf({}, { QUOTAPUS_CONFIG: config }), undefined)
})
