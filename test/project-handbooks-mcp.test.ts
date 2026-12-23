/**
 * Tests for the registration of the MCP servers of a target with the host of the IDE.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { McpHost } from "@cmoniq/cmoniq-ide-adapter"
import { registerMcpServersWithHost } from "../src/tools/project-handbooks-tool.js"
import { resolveSecretPath } from "../src/targets/secret-path.js"
import type { McpServerSpec } from "../src/targets/types.js"

/** The MCP servers the host was asked to carry. */
function recordingHost(): { host: McpHost; servers: { name: string; config: Record<string, unknown> }[] } {
  const servers: { name: string; config: Record<string, unknown> }[] = []
  return {
    servers,
    host: {
      transform: async (callback) => {
        callback({
          set: (name, config) => {
            servers.push({ name, config })
          },
        })
      },
      reload: async () => {},
    },
  }
}

/** A playbook with a secret of a target next to it. */
function projectWithSecret(): { configDir: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), "rizzstructions-mcp-"))
  const configDir = join(root, "playbook")
  mkdirSync(configDir)
  mkdirSync(join(root, "secrets"))
  writeFileSync(join(root, "secrets", "redmine.key"), "the-key\n")
  return { configDir, root }
}

const server: McpServerSpec = {
  name: "redmine-mcp-server",
  command: ["uvx", "--from", "mcp-redmine", "mcp-redmine"],
  environment: { REDMINE_URL: "http://tracker.example.invalid" },
  secretEnvironment: { REDMINE_API_KEY: "secrets/redmine.key" },
}

test("the MCP servers of a target are registered with the host of the IDE", async () => {
  const { configDir } = projectWithSecret()
  const { host, servers } = recordingHost()

  await registerMcpServersWithHost([server], {
    host,
    configDir,
    log: { info: () => {}, warn: () => {} },
  })

  assert.equal(servers.length, 1)
  assert.equal(servers[0]?.name, "redmine-mcp-server")
  assert.deepEqual(servers[0]?.config.command, ["uvx", "--from", "mcp-redmine", "mcp-redmine"])
  const environment = servers[0]?.config.environment as Record<string, string>
  assert.equal(environment.REDMINE_URL, "http://tracker.example.invalid")
  assert.equal(environment.REDMINE_API_KEY, "the-key", "the secret of the server is read from the project of the playbook")
})

test("a server whose secret is not there is registered without it", async () => {
  const { configDir } = projectWithSecret()
  const { host, servers } = recordingHost()
  const warnings: string[] = []

  await registerMcpServersWithHost([{ ...server, secretEnvironment: { REDMINE_API_KEY: "secrets/missing.key" } }], {
    host,
    configDir,
    log: {
      info: () => {},
      warn: (message: string) => warnings.push(message),
    },
  })

  assert.equal(servers.length, 1)
  const environment = servers[0]?.config.environment as Record<string, string>
  assert.equal(environment.REDMINE_API_KEY, undefined)
  assert.equal(warnings.length, 1, "the missing secret is said out loud")
})

test("the path of a secret is the file under the project of the playbook", () => {
  const { configDir, root } = projectWithSecret()

  assert.equal(resolveSecretPath("secrets/redmine.key", configDir), join(root, "secrets", "redmine.key"))
  assert.equal(resolveSecretPath("secrets/missing.key", configDir), undefined)
  assert.equal(resolveSecretPath("", configDir), undefined)
})

test("a SOPS-encrypted target secret is decrypted via LOCKODILE_SOPS_BIN and never passed as raw ciphertext", async () => {
  const { configDir, root } = projectWithSecret()
  const sopsPayload = '{"data":"ENC[AES256_GCM,data:abc]","sops":{"mac":"ENC[AES256_GCM,data:def]"}}\n'
  writeFileSync(join(root, "secrets", "redmine.key"), sopsPayload)

  const fakeSops = join(root, "fake-sops.sh")
  writeFileSync(fakeSops, '#!/bin/sh\nif [ "$1" = "--decrypt" ]; then printf "decrypted-key\\n"; exit 0; fi\nexit 1\n')
  chmodSync(fakeSops, 0o755)

  const prevBin = process.env.LOCKODILE_SOPS_BIN
  process.env.LOCKODILE_SOPS_BIN = fakeSops
  try {
    const { host, servers } = recordingHost()
    await registerMcpServersWithHost([server], {
      host,
      configDir,
      log: { info: () => {}, warn: () => {} },
    })
    const environment = servers[0]?.config.environment as Record<string, string>
    assert.equal(environment.REDMINE_API_KEY, "decrypted-key")

    // When sops fails to decrypt, warn and omit the variable rather than leaking ciphertext.
    const failingSops = join(root, "failing-sops.sh")
    writeFileSync(failingSops, '#!/bin/sh\necho "no age identity" >&2\nexit 1\n')
    chmodSync(failingSops, 0o755)
    process.env.LOCKODILE_SOPS_BIN = failingSops

    const warnings: string[] = []
    const second = recordingHost()
    await registerMcpServersWithHost([server], {
      host: second.host,
      configDir,
      log: { info: () => {}, warn: (msg: string) => warnings.push(msg) },
    })
    const secondEnv = second.servers[0]?.config.environment as Record<string, string>
    assert.equal(secondEnv.REDMINE_API_KEY, undefined)
    assert.equal(warnings.length, 1)
  } finally {
    if (prevBin === undefined) delete process.env.LOCKODILE_SOPS_BIN
    else process.env.LOCKODILE_SOPS_BIN = prevBin
  }
})
