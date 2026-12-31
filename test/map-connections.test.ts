import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { ConnectionData } from "@cmoniq/cmoniq-config"
import { createPublicMap, type MapOverlay } from "@cmoniq/cmoniq-map"
import {
  MAP_CONNECTIONS_INSTRUCTION_ID,
  MAX_DETAILED_CONNECTIONS,
  RizzstructionsEngine,
  ServiceSessions,
  buildMapFileConnectionsHint,
  createMapConnectionInstructions,
  resolvePrimaryCheckoutPath,
  type DeliverySink,
} from "../src/index.js"

/**
 * TST-RIZ-108: map connection hints on file read/edit (`from`, `to`, `type`, `at`, `place`),
 * >10 summary counts per `from`, once-per-file-and-session dedup, real Git worktree mapping to
 * primary checkout, and end-to-end ServiceSessions lookup from `CMONIQ_MAP_FILE`.
 */

function makeConnectionData(
  extension: MapOverlay,
  installedTools: readonly string[] = ["rattorney", "reqcoon", "squirrelevant", "quotapus", "wotter"],
): ConnectionData {
  return {
    installedTools,
    machineAddresses: ["127.0.0.1", "::1"],
    env: {},
    extension: { state: "loaded", map: extension as unknown as Readonly<Record<string, unknown>> },
    readFile: () => ({ state: "missing" }),
  }
}

function createTempGitRepoWithWorktree(): {
  readonly baseDir: string
  readonly primaryDir: string
  readonly worktreeDir: string
  readonly cleanup: () => void
} {
  const baseDir = mkdtempSync(join(tmpdir(), "rizz-map-wt-"))
  const primaryDir = join(baseDir, "primary")
  const worktreeDir = join(baseDir, "linked-wt")
  mkdirSync(join(primaryDir, "src"), { recursive: true })
  writeFileSync(join(primaryDir, "src", "bridge.ts"), "export const bridge = true\n")
  writeFileSync(join(primaryDir, "src", "other.ts"), "export const other = true\n")

  const git = (cwd: string, args: readonly string[]): void => {
    execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
      stdio: "ignore",
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test",
      },
    })
  }

  git(primaryDir, ["init", "-q"])
  git(primaryDir, ["add", "."])
  git(primaryDir, ["commit", "-q", "-m", "init"])
  git(primaryDir, ["worktree", "add", "-q", "-b", "wt-branch", worktreeDir])

  return {
    baseDir,
    primaryDir,
    worktreeDir,
    cleanup: () => rmSync(baseDir, { recursive: true, force: true }),
  }
}

test("TST-RIZ-108: surfaces from, to, type, at and place on file read/edit once per file and session (WF-RIZ-05)", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "rizz-map-src-"))
  try {
    mkdirSync(join(repoDir, "src"), { recursive: true })
    const apiFile = join(repoDir, "src", "api.ts")
    const otherFile = join(repoDir, "src", "other.ts")
    const unmappedFile = join(repoDir, "src", "plain.ts")
    writeFileSync(apiFile, "export {}\n")
    writeFileSync(otherFile, "export {}\n")
    writeFileSync(unmappedFile, "export {}\n")

    const overlay: MapOverlay = {
      roots: { repo: repoDir },
      tools: {
        components: [{ id: "shop-api" }, { id: "payments" }],
        interfaces: [
          {
            from: "shop-api",
            to: "payments",
            type: "http",
            at: "http://127.0.0.1:9100",
            src: ["repo:src/api.ts"],
            proof: "PAYMENTS",
          },
          {
            from: "reqcoon",
            to: "rattorney",
            type: "http",
            at: "http://198.51.100.1:8787",
            src: "repo:src/api.ts (bridge), repo:src/other.ts",
            settings: [{ env: "REQCOON_RATTORNEY_URL", value: "http://198.51.100.1:8787" }],
          },
          {
            from: "squirrelevant",
            to: "quotapus",
            type: "http",
            at: "http://127.0.0.1:8791",
            src: ["repo:src/other.ts"],
          },
        ],
      },
    }

    // quotapus is intentionally omitted from installedTools so its place is "not-installed".
    const data = makeConnectionData(overlay, ["rattorney", "reqcoon", "squirrelevant"])
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules(
      "rizzstructions",
      createMapConnectionInstructions({ owner: "rizzstructions", data, baseMap: createPublicMap() }),
    )

    const pushed: string[] = []
    const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

    // Unrelated file stays silent.
    await engine.evaluate("s-1", "tool.after", { tool: "read_file", path: unmappedFile }, sink)
    assert.equal(pushed.length, 0)

    // First read of api.ts surfaces both connections with from, to, type, at, and place.
    await engine.evaluate("s-1", "tool.after", { tool: "read_file", path: apiFile }, sink)
    assert.equal(pushed.length, 1)
    assert.match(pushed[0]!, /shop-api -> payments \(http\)/)
    assert.match(pushed[0]!, /at: http:\/\/127\.0\.0\.1:9100/)
    assert.match(pushed[0]!, /place: here/)
    assert.match(pushed[0]!, /reqcoon -> rattorney \(http\)/)
    assert.match(pushed[0]!, /at: http:\/\/198\.51\.100\.1:8787/)
    assert.match(pushed[0]!, /place: elsewhere/)

    // Editing the same file in the same session does NOT repeat the hint.
    await engine.evaluate("s-1", "tool.after", { tool: "edit_file", path: apiFile }, sink)
    assert.equal(pushed.length, 1)

    // Reading a second mapped file in the same session surfaces its connections (including not-installed).
    await engine.evaluate("s-1", "tool.after", { tool: "read_file", path: otherFile }, sink)
    assert.equal(pushed.length, 2)
    assert.match(pushed[1]!, /squirrelevant -> quotapus \(http\)/)
    assert.match(pushed[1]!, /place: not-installed/)

    // A fresh session receives the hint again for api.ts.
    await engine.evaluate("s-2", "tool.before", { tool: "edit_file", path: apiFile }, sink)
    assert.equal(pushed.length, 3)
    assert.match(pushed[2]!, /shop-api -> payments \(http\)/)
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
})

/** The commands with which an agent reads `src/api.ts` through the shell, from the folder that holds `repo`. */
const SHELL_READS: readonly (readonly [string, string])[] = [
  ["a relative path behind a change of the folder", "cd repo && sed -n 1,20p src/api.ts"],
  ["a relative path from the folder of the call", "cat repo/src/api.ts | head -5"],
  ["a file of a search", "grep -n 'export' repo/src/plain.ts repo/src/api.ts"],
  ["a script for another shell", "bash -c 'cd repo/src && wc -l api.ts'"],
]

/** Commands that read no mapped file. */
const NO_READS: readonly (readonly [string, string])[] = [
  ["a file without a connection", "cat repo/src/plain.ts"],
  ["a file with the same name in another folder", "cat repo/docs/api.ts"],
  ["the message of a commit", "git commit -m 'change repo/src/api.ts and more'"],
  ["the text of a heredoc", "cat > notes.md <<'E'\nrepo/src/api.ts\nE"],
]

test("TST-RIZ-108: a mapped file that a shell command reads surfaces its connections once", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "rizz-map-shell-"))
  try {
    for (const folder of ["src", "docs"]) mkdirSync(join(baseDir, "repo", folder), { recursive: true })
    for (const file of ["src/api.ts", "src/plain.ts", "docs/api.ts"]) writeFileSync(join(baseDir, "repo", file), "export {}\n")
    const data = makeConnectionData({
      roots: { repo: join(baseDir, "repo") },
      tools: {
        components: [{ id: "shop-api" }, { id: "payments" }],
        interfaces: [
          { from: "shop-api", to: "payments", type: "http", at: "http://127.0.0.1:9100", src: ["repo:src/api.ts"], proof: "PAYMENTS" },
        ],
      },
    })
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules("rizzstructions", createMapConnectionInstructions({ owner: "rizzstructions", data, baseMap: createPublicMap() }))
    const hintsOf = async (session: string, command: string): Promise<readonly string[]> => {
      const pushed: string[] = []
      await engine.evaluate(session, "tool.after", { tool: "Bash", command, cwd: baseDir }, { pushTranscript: (text) => void pushed.push(text) })
      return pushed
    }

    for (const [name, command] of SHELL_READS) {
      const hints = await hintsOf(name, command)
      assert.equal(hints.length, 1, name)
      assert.match(hints[0]!, /shop-api -> payments \(http\)/, name)
      assert.deepEqual(await hintsOf(name, command), [], `${name}: once per file and session`)
    }
    for (const [name, command] of NO_READS) assert.deepEqual(await hintsOf(name, command), [], name)
  } finally {
    rmSync(baseDir, { recursive: true, force: true })
  }
})

test("TST-RIZ-108: files with more than 10 connections report only counts per from", () => {
  const ten = Array.from({ length: MAX_DETAILED_CONNECTIONS }, (_, i) => ({
    from: i < 6 ? "wotter" : "agents",
    to: `svc-${i}`,
    type: "http",
    at: `http://127.0.0.1:${5000 + i}`,
    place: "here" as const,
  }))

  const detailed = buildMapFileConnectionsHint("workbench:config.json", ten)
  assert.ok(detailed)
  assert.equal(detailed.summarized, false)
  assert.match(detailed.text, /wotter -> svc-0 \(http\)/)
  assert.match(detailed.text, /place: here/)

  const eleven = [
    ...ten,
    { from: "wotter", to: "svc-10", type: "http", at: "http://127.0.0.1:5010", place: "here" as const },
  ]
  const summary = buildMapFileConnectionsHint("workbench:config.json", eleven)
  assert.ok(summary)
  assert.equal(summary.summarized, true)
  assert.deepEqual(summary.countsByFrom, [
    { from: "agents", count: 4 },
    { from: "wotter", count: 7 },
  ])
  assert.match(summary.text, /- agents: 4/)
  assert.match(summary.text, /- wotter: 7/)
  assert.doesNotMatch(summary.text, /svc-0/, "summarized >10 output must not enumerate individual targets")
})

test("TST-RIZ-108: treats a file in a linked Git worktree as the same file in the primary checkout", async () => {
  const fixture = createTempGitRepoWithWorktree()
  try {
    const primaryFile = join(fixture.primaryDir, "src", "bridge.ts")
    const worktreeFile = join(fixture.worktreeDir, "src", "bridge.ts")

    assert.equal(resolvePrimaryCheckoutPath(worktreeFile), primaryFile)

    const overlay: MapOverlay = {
      roots: { workbench: fixture.primaryDir },
      tools: {
        components: [{ id: "alpha" }, { id: "beta" }],
        interfaces: [
          {
            from: "alpha",
            to: "beta",
            type: "cli",
            at: "beta run",
            src: ["workbench:src/bridge.ts"],
            proof: "bridge",
          },
        ],
      },
    }
    const data = makeConnectionData(overlay)
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules(
      "rizzstructions",
      createMapConnectionInstructions({ owner: "rizzstructions", data, baseMap: createPublicMap() }),
    )

    const pushed: string[] = []
    const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

    // Reading inside the linked worktree matches the primary checkout src entry.
    await engine.evaluate("s-wt", "tool.after", { tool: "read_file", path: worktreeFile }, sink)
    assert.equal(pushed.length, 1)
    assert.match(pushed[0]!, /alpha -> beta \(cli\) \| at: beta run \| place: here/)

    // Editing the same file in the primary checkout does NOT fire a second time in the same session.
    await engine.evaluate("s-wt", "tool.after", { tool: "edit_file", path: primaryFile }, sink)
    assert.equal(pushed.length, 1, "worktree file and primary checkout file share once-per-file dedup")

    // Relative path with worktree cwd also resolves to the primary checkout in a new session.
    await engine.evaluate(
      "s-wt-rel",
      "tool.after",
      { tool: "edit_file", path: "src/bridge.ts", cwd: fixture.worktreeDir },
      sink,
    )
    assert.equal(pushed.length, 2)
    assert.match(pushed[1]!, /alpha -> beta \(cli\)/)

    // Observe-only tool.after in worktree queues and flushes on next prompt.
    await engine.evaluate(
      "s-wt-obs",
      "tool.after",
      { tool: "read_file", path: worktreeFile },
      sink,
      { observeOnly: true },
    )
    assert.equal(pushed.length, 2)
    engine.noteUserPrompt("s-wt-obs")
    await engine.evaluate("s-wt-obs", "prompt", {}, sink)
    assert.equal(pushed.length, 3)
    assert.match(pushed[2]!, /alpha -> beta \(cli\)/)
  } finally {
    fixture.cleanup()
  }
})

test("TST-RIZ-108: ServiceSessions loads map connections via CMONIQ_MAP_FILE and delivers on tool events", async () => {
  const fixture = createTempGitRepoWithWorktree()
  const configDir = mkdtempSync(join(tmpdir(), "rizz-map-cfg-"))
  try {
    const mapFile = join(configDir, "map.json")
    writeFileSync(
      mapFile,
      JSON.stringify({
        roots: { workbench: fixture.primaryDir },
        tools: {
          components: [{ id: "svc-a" }, { id: "svc-b" }],
          interfaces: [
            {
              from: "svc-a",
              to: "svc-b",
              type: "http",
              at: "http://127.0.0.1:9200",
              src: ["workbench:src/bridge.ts"],
              proof: "bridge",
            },
          ],
        },
      }),
    )

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: configDir,
      CMONIQ_MAP_FILE: mapFile,
    }
    const sessions = new ServiceSessions({ configDir, env })

    const answer1 = await sessions.evaluate({
      program: "claude-code",
      session: "sess-map-1",
      moments: ["post-tool"],
      overrides: {
        tool: "read_file",
        path: join(fixture.worktreeDir, "src", "bridge.ts"),
      },
    })
    const hit = answer1.deliveries.find((d) => d.id === MAP_CONNECTIONS_INSTRUCTION_ID)
    assert.ok(hit, `expected ${MAP_CONNECTIONS_INSTRUCTION_ID} delivery`)
    assert.match(hit.text, /svc-a -> svc-b \(http\) \| at: http:\/\/127\.0\.0\.1:9200 \| place: here/)

    // Second touch of primary checkout in same session does not re-emit.
    const answer2 = await sessions.evaluate({
      program: "claude-code",
      session: "sess-map-1",
      moments: ["post-tool"],
      overrides: {
        tool: "edit_file",
        path: join(fixture.primaryDir, "src", "bridge.ts"),
      },
    })
    assert.equal(
      answer2.deliveries.find((d) => d.id === MAP_CONNECTIONS_INSTRUCTION_ID),
      undefined,
    )
    sessions.close()
  } finally {
    fixture.cleanup()
    rmSync(configDir, { recursive: true, force: true })
  }
})
