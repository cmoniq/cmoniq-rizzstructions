import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const scriptPath = join(packageRoot, "scripts", "install_systemd_unit.sh")

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizzstructions-unit-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe("rizzstructions scripts/install_systemd_unit.sh", () => {
  it("prints a Restart=always loopback unit on port 4174 with --no-open and optional --config / --view-only", () => {
    const dir = makeTempDir()
    const configDir = join(dir, "playbook")
    const fakeEntry = join(dir, "cli.js")
    mkdirSync(configDir, { recursive: true })
    writeFileSync(fakeEntry, "// entry\n")

    const defaultUnit = spawnSync(
      "bash",
      [scriptPath, "--print-unit", "--entry", fakeEntry, "--node", "/usr/bin/node"],
      { encoding: "utf8" },
    )
    assert.equal(defaultUnit.status, 0, defaultUnit.stderr)
    assert.match(defaultUnit.stdout, /Description=rizzstructions-ui - Playbook Studio web UI/)
    assert.match(
      defaultUnit.stdout,
      new RegExp(`ExecStart=/usr/bin/node ${fakeEntry} ui --host 127\\.0\\.0\\.1 --port 4174 --no-open`),
    )
    assert.match(defaultUnit.stdout, /Restart=always/)
    assert.doesNotMatch(defaultUnit.stdout, /--config/)
    assert.doesNotMatch(defaultUnit.stdout, /--view-only/)

    const customized = spawnSync(
      "bash",
      [
        scriptPath,
        "--print-unit",
        "--config",
        configDir,
        "--host",
        "127.0.0.1",
        "--port",
        "4274",
        "--view-only",
        "--entry",
        fakeEntry,
        "--node",
        "/opt/node/bin/node",
      ],
      { encoding: "utf8" },
    )
    assert.equal(customized.status, 0, customized.stderr)
    assert.match(customized.stdout, /Environment="PATH=\/opt\/node\/bin:/)
    assert.match(
      customized.stdout,
      new RegExp(`ExecStart=/opt/node/bin/node ${fakeEntry} ui --host 127\\.0\\.0\\.1 --port 4274 --config ${configDir} --view-only --no-open`),
    )
  })

  it("refuses unknown arguments, invalid ports, missing config directories, and missing builds loudly", () => {
    const dir = makeTempDir()
    const fakeEntry = join(dir, "cli.js")
    writeFileSync(fakeEntry, "// entry\n")

    const unknown = spawnSync("bash", [scriptPath, "--unknown"], { encoding: "utf8" })
    assert.equal(unknown.status, 2)
    assert.match(unknown.stderr, /REFUSED:.*--unknown/)
    assert.match(unknown.stderr, /The way out:/)

    for (const badPort of ["0", "65536", "not-a-port"]) {
      const bad = spawnSync("bash", [scriptPath, "--print-unit", "--entry", fakeEntry, "--port", badPort], {
        encoding: "utf8",
      })
      assert.equal(bad.status, 2)
      assert.match(bad.stderr, /REFUSED:.*--port/)
    }

    const missingCfg = spawnSync(
      "bash",
      [scriptPath, "--print-unit", "--entry", fakeEntry, "--config", join(dir, "no-such-dir")],
      { encoding: "utf8" },
    )
    assert.equal(missingCfg.status, 1)
    assert.match(missingCfg.stderr, /REFUSED:.*playbook config directory does not exist/)

    const missingBuild = spawnSync(
      "bash",
      [scriptPath, "--print-unit", "--entry", join(dir, "missing.js")],
      { encoding: "utf8" },
    )
    assert.equal(missingBuild.status, 1)
    assert.match(missingBuild.stderr, /REFUSED:.*build of rizzstructions is missing/)
  })
})
