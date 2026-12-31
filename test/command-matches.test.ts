import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import {
  RizzstructionsEngine,
  matchesPromptCondition,
  matchesSkillTrigger,
  startRizzstructionsService,
  type DeliverySink,
  type PromptCondition,
  type PromptFacts,
  type ServiceEventAnswer,
  type SkillTrigger,
  type SkillWork,
  type TargetRegistry,
} from "../src/index.js"
import { machine } from "./rizzplays-test-machine.js"

/**
 * Executed-command matching for `commandMatches` and matcher parity between
 * `matchesPromptCondition` and `matchesSkillTrigger` (SRQ-RIZ-044, SRQ-RIZ-045).
 */

const IRREVERSIBLE_PATTERN =
  "rm\\s+-rf|git\\s+reset\\s+--hard|git\\s+push\\s+.*--force|git\\s+clean\\s+-[a-z]*f|docker\\s+(volume\\s+rm|system\\s+prune)|DROP\\s+(TABLE|DATABASE)|TRUNCATE\\s+TABLE|systemctl\\s+.*(disable|mask)|mkfs\\.|dd\\s+if="

const DEPLOY_PATTERN = "\\bcf\\s+deploy\\b"

function bothMatch(condition: SkillTrigger, work: SkillWork): { prompt: boolean; skill: boolean } {
  const facts: PromptFacts = {
    tool: work.tool,
    path: work.filePath,
    changedPaths: work.changedPaths,
    command: work.command,
    output: work.output,
    prompt: work.prompt,
    requests: work.requests,
    env: [],
  }
  return {
    prompt: matchesPromptCondition(condition as PromptCondition, facts),
    skill: matchesSkillTrigger(condition, work),
  }
}

test("prose, grep patterns, comments, assignments, and heredoc file writes do not trigger commandMatches", () => {
  const nonMatches: ReadonlyArray<{ readonly label: string; readonly pattern: string; readonly command: string }> = [
    {
      label: "quoted heredoc note mentioning cf deploy and rm -rf",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: "cat > notes.md <<'EOF'\nNever run cf deploy or rm -rf /tmp/old\nEOF",
    },
    {
      label: "tee writing a script via heredoc",
      pattern: IRREVERSIBLE_PATTERN,
      command: "tee deploy.sh <<'EOF'\n#!/usr/bin/env bash\ngit push --force origin main\nrm -rf /srv/data\nEOF",
    },
    {
      label: "unquoted heredoc without command substitution",
      pattern: IRREVERSIBLE_PATTERN,
      command: "cat <<EOF > guide.md\nNever run DROP TABLE users\nEOF",
    },
    {
      label: "grep searching for rm -rf",
      pattern: IRREVERSIBLE_PATTERN,
      command: 'grep -rn "rm -rf" src/',
    },
    {
      label: "grep -E searching for destructive patterns",
      pattern: IRREVERSIBLE_PATTERN,
      command: 'grep -E "git reset --hard|rm -rf" 02_configs/',
    },
    {
      label: "rg searching for cf deploy",
      pattern: DEPLOY_PATTERN,
      command: 'rg "cf deploy" docs/',
    },
    {
      label: "egrep searching for DROP TABLE",
      pattern: IRREVERSIBLE_PATTERN,
      command: 'egrep "DROP TABLE" migrations/',
    },
    {
      label: "fgrep searching for npm publish",
      pattern: "\\bnpm\\s+publish\\b",
      command: 'fgrep "npm publish" README.md',
    },
    {
      label: "git grep searching for rm -rf",
      pattern: IRREVERSIBLE_PATTERN,
      command: 'git grep "rm -rf" src/',
    },
    {
      label: "git log --grep searching for cf deploy",
      pattern: DEPLOY_PATTERN,
      command: 'git log --grep="cf deploy" --oneline',
    },
    {
      label: "echo printing prose mentioning cf deploy and rm -rf",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: 'echo "never run cf deploy or rm -rf /tmp"',
    },
    {
      label: "printf writing prose to a file",
      pattern: DEPLOY_PATTERN,
      command: 'printf "run cf deploy carefully\\n" >> docs/deploy.md',
    },
    {
      label: "git commit message mentioning rm -rf and cf deploy",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: 'git commit -m "fix false alarms for rm -rf and cf deploy"',
    },
    {
      label: "git commit single-word message naming a tool",
      pattern: "\\bwrangler\\b",
      command: 'git commit -m "wrangler"',
    },
    {
      label: "git commit message built from a heredoc command substitution",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: "git commit -m \"$(cat <<'EOF'\nFix false alarm on rm -rf and cf deploy\nEOF\n)\"",
    },
    {
      label: "CLI flag prose argument mentioning destructive command",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: 'rattorney task create --title "Block rm -rf" --body "avoid cf deploy false alarms"',
    },
    {
      label: "shell comment mentioning rm -rf before a harmless command",
      pattern: IRREVERSIBLE_PATTERN,
      command: "# rm -rf /tmp/old\ngit status",
    },
    {
      label: "bare shell variable assignment containing cf deploy and rm -rf",
      pattern: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}`,
      command: 'NOTE="cf deploy && rm -rf /tmp"',
    },
    {
      label: "nested bash -c running echo prose",
      pattern: IRREVERSIBLE_PATTERN,
      command: "bash -c 'echo \"rm -rf /tmp/old\"'",
    },
    {
      label: "ssh running grep for rm -rf on a remote box",
      pattern: IRREVERSIBLE_PATTERN,
      command: "ssh homelab-host 'grep \"rm -rf\" /var/log/app.log'",
    },
    {
      label: "inline python writing prose to a note (known indirect-script boundary)",
      pattern: IRREVERSIBLE_PATTERN,
      command: "python3 -c 'open(\"note.md\", \"w\").write(\"rm -rf /tmp\")'",
    },
    {
      label: "npx wrapping echo prose does not trigger commandMatches",
      pattern: IRREVERSIBLE_PATTERN,
      command: 'npx --yes echo "rm -rf /tmp/old"',
    },
    {
      label: "running a script file by name does not inspect its contents (known boundary)",
      pattern: DEPLOY_PATTERN,
      command: "bash scripts/release.sh",
    },
  ]

  for (const { label, pattern, command } of nonMatches) {
    const result = bothMatch({ commandMatches: pattern }, { tool: "bash", command })
    assert.deepEqual(result, { prompt: false, skill: false }, label)
  }

  // The outer executed command itself still matches its own trigger even when prose arguments are stripped.
  assert.deepEqual(
    bothMatch({ commandMatches: "git commit" }, { tool: "bash", command: 'git commit -m "fix rm -rf"' }),
    { prompt: true, skill: true },
  )
  assert.deepEqual(
    bothMatch(
      { commandMatches: "rattorney task" },
      { tool: "bash", command: 'rattorney task create --title "Block rm -rf"' },
    ),
    { prompt: true, skill: true },
  )
  assert.deepEqual(
    bothMatch({ commandMatches: "\\bssh\\b.*\\bhomelab-host\\b" }, { tool: "bash", command: "ssh homelab-host 'grep \"rm -rf\" /var/log/app.log'" }),
    { prompt: true, skill: true },
  )
})

test("executed commands match commandMatches directly, chained, wrapped, nested, substituted, and in SQL CLIs", () => {
  const matches: ReadonlyArray<{ readonly label: string; readonly pattern: string; readonly command: string }> = [
    { label: "direct rm -rf", pattern: IRREVERSIBLE_PATTERN, command: "rm -rf /tmp/build" },
    { label: "sudo rm -rf", pattern: IRREVERSIBLE_PATTERN, command: "sudo rm -rf /var/lib/data" },
    { label: "direct cf deploy", pattern: DEPLOY_PATTERN, command: "cf deploy --env prod" },
    { label: "chained command after cd", pattern: DEPLOY_PATTERN, command: "cd /srv/app && cf deploy --prod" },
    { label: "destructive command after echo", pattern: IRREVERSIBLE_PATTERN, command: 'echo "cleaning" && rm -rf /tmp/build' },
    { label: "command substitution inside echo", pattern: DEPLOY_PATTERN, command: 'echo "$(cf deploy)"' },
    {
      label: "command substitution inside unquoted heredoc",
      pattern: IRREVERSIBLE_PATTERN,
      command: "cat <<EOF > out.txt\n$(rm -rf /tmp/build)\nEOF",
    },
    { label: "bash -c running rm -rf", pattern: IRREVERSIBLE_PATTERN, command: "bash -c 'cd /srv && rm -rf /tmp/build'" },
    { label: "sh -c running cf deploy", pattern: DEPLOY_PATTERN, command: 'sh -c "cf deploy --prod"' },
    { label: "ssh running docker system prune", pattern: IRREVERSIBLE_PATTERN, command: "ssh homelab-host 'docker system prune -f'" },
    {
      label: "ssh bash -s heredoc running rm -rf",
      pattern: IRREVERSIBLE_PATTERN,
      command: "ssh homelab-host bash -s <<'EOF'\nrm -rf /srv/old\nEOF",
    },
    {
      label: "wrapped full-path git push --force",
      pattern: IRREVERSIBLE_PATTERN,
      command: "FOO=1 timeout 20 /usr/bin/git push origin main --force",
    },
    {
      label: "anchored git push through full path and wrapper",
      pattern: "(?:^|[\\s;&|(])git[ \\t]+push(?=$|[\\s;&|)])",
      command: "timeout 15 /usr/bin/git push origin main",
    },
    { label: "env -S running rm -rf", pattern: IRREVERSIBLE_PATTERN, command: 'env -S "rm -rf /tmp/build"' },
    { label: "npx running scoped package binary", pattern: DEPLOY_PATTERN, command: "npx --yes @scope/cf@2 deploy --env staging" },
    { label: "npm exec running cf deploy", pattern: DEPLOY_PATTERN, command: "npm exec -- cf deploy" },
    { label: "psql executing DROP TABLE", pattern: IRREVERSIBLE_PATTERN, command: 'psql -c "DROP TABLE users;"' },
    { label: "sqlite3 executing TRUNCATE TABLE", pattern: IRREVERSIBLE_PATTERN, command: 'sqlite3 app.db "TRUNCATE TABLE events;"' },
    { label: "mysql executing DROP DATABASE", pattern: IRREVERSIBLE_PATTERN, command: 'mysql -e "DROP DATABASE staging"' },
    { label: "git reset --hard", pattern: IRREVERSIBLE_PATTERN, command: "git reset --hard HEAD~1" },
    { label: "git clean -fdx", pattern: IRREVERSIBLE_PATTERN, command: "git clean -fdx" },
    { label: "systemctl disable", pattern: IRREVERSIBLE_PATTERN, command: "systemctl disable nginx" },
    { label: "mkfs", pattern: IRREVERSIBLE_PATTERN, command: "mkfs.ext4 /dev/sda1" },
    { label: "dd if=", pattern: IRREVERSIBLE_PATTERN, command: "dd if=/dev/zero of=/dev/sda" },
  ]

  for (const { label, pattern, command } of matches) {
    const result = bothMatch({ commandMatches: pattern }, { tool: "bash", command })
    assert.deepEqual(result, { prompt: true, skill: true }, label)
  }
})

test("matchesPromptCondition and matchesSkillTrigger maintain read-vs-write and full predicate parity", () => {
  const cases: ReadonlyArray<{
    readonly label: string
    readonly condition: SkillTrigger
    readonly work: SkillWork
    readonly expected: boolean
  }> = [
    {
      label: "read-only shell command naming a path does not match pathContains",
      condition: { pathContains: ["rizzdeck", ".test.ts"] },
      work: { tool: "bash", command: "cat /repo/rizzdeck/rizzdeck.json /repo/src/a.test.ts" },
      expected: false,
    },
    {
      label: "grep mentioning a path does not match pathContains",
      condition: { pathContains: ["02_configs/"] },
      work: { tool: "bash", command: "rg pattern /repo/02_configs/foo.toml" },
      expected: false,
    },
    {
      label: "shell write recorded in changedPaths matches pathContains",
      condition: { pathContains: ["rizzdeck/"] },
      work: { tool: "bash", command: "python3 update.py", changedPaths: ["/repo/rizzdeck/rizzdeck.json"] },
      expected: true,
    },
    {
      label: "direct file edit matches pathContains",
      condition: { tools: ["edit", "write"], pathContains: ["src/core/"] },
      work: { tool: "edit", filePath: "/repo/src/core/prompt.ts" },
      expected: true,
    },
    {
      label: "shell write blocked when tools restricts to edit/write",
      condition: { tools: ["edit", "write"], pathContains: ["src/core/"] },
      work: { tool: "bash", command: "python3 update.py", changedPaths: ["/repo/src/core/prompt.ts"] },
      expected: false,
    },
    {
      label: "combined commandMatches + outputMatches requires executed command and matching output",
      condition: { commandMatches: "rattorney land", outputMatches: "split base branch" },
      work: { tool: "bash", command: 'echo "rattorney land"', output: "split base branch" },
      expected: false,
    },
    {
      label: "combined commandMatches + outputMatches fires when both hold",
      condition: { commandMatches: "rattorney land", outputMatches: "split base branch" },
      work: { tool: "bash", command: "rattorney land --dry-run", output: "the split base branch" },
      expected: true,
    },
    {
      label: "requestMatches and promptMatches match identically",
      condition: { promptMatches: "deploy", requestMatches: "keep-alive" },
      work: { prompt: "please deploy", requests: ["Add 20 s keep-alive pings"] },
      expected: true,
    },
    {
      label: "empty command does not match commandMatches",
      condition: { commandMatches: "rm\\s+-rf" },
      work: { tool: "bash", command: "" },
      expected: false,
    },
  ]

  for (const { label, condition, work, expected } of cases) {
    const result = bothMatch(condition, work)
    assert.equal(result.prompt, expected, `${label} (matchesPromptCondition)`)
    assert.equal(result.skill, expected, `${label} (matchesSkillTrigger)`)
  }

  // Empty trigger stays false on matchesSkillTrigger.
  assert.equal(matchesSkillTrigger({}, { tool: "bash", command: "rm -rf /tmp" }), false)
})

test("end-to-end: conditional instruction and skill stay silent on prose/heredoc/grep and fire on executed commands", async () => {
  const { env, dir } = machine()
  const playbook = join(dir, "playbook")
  const repoDir = join(dir, "sample-app")
  mkdirSync(join(repoDir, ".git"), { recursive: true })
  writeFileSync(
    join(repoDir, ".git", "config"),
    '[remote "origin"]\n\turl = https://git.example.invalid/dev/sample-app.git\n',
  )
  mkdirSync(join(playbook, "targets", "sample-app", "skills", "deploy-check"), { recursive: true })
  writeFileSync(join(playbook, "targets", "sample-app", "AGENTS.md"), "# Sample App rules")
  writeFileSync(
    join(playbook, "targets", "sample-app", "skills", "deploy-check", "SKILL.md"),
    "---\nname: deploy-check\ndescription: check before cf deploy\n---\nFull deploy check body.",
  )
  const registry: TargetRegistry = {
    general: {
      description: "General rules.",
      conditionalInstructions: [
        {
          id: "irreversible-guard",
          label: "irreversible guard",
          on: ["tool.before"],
          priority: "critical",
          trigger: {
            when: { commandMatches: `${IRREVERSIBLE_PATTERN}|${DEPLOY_PATTERN}` },
            followUpAction: "Verify target and scope.",
          },
          until: "step-end",
          forms: {
            full: "Verify target and scope before irreversible or deploy actions.",
            brief: "Verify target and scope.",
            nudge: "Verify target.",
          },
        },
      ],
    },
    skills: {
      "deploy-check": {
        brief: "Deploy check brief.",
        nudge: "Deploy check nudge.",
        situation: "you run cf deploy",
        triggers: [{ commandMatches: DEPLOY_PATTERN }],
      },
    },
    targets: {
      "sample-app": {
        description: "Sample app.",
        scopes: {
          develop: {
            rules: "targets/sample-app/AGENTS.md",
            rulesBrief: "Sample app brief.",
            rulesNudge: "Sample app nudge.",
            match: { repos: ["sample-app"] },
            skills: ["deploy-check"],
          },
        },
      },
    },
  }
  writeFileSync(join(playbook, "targets.json"), JSON.stringify(registry, null, 2))

  const service = await startRizzstructionsService({
    configDir: playbook,
    port: 0,
    announce: false,
    env: { ...env, XDG_STATE_HOME: join(dir, "state"), RIZZSTRUCTIONS_CONFIG_DIR: playbook, SQUIRRELEVANT_ENDPOINT: "" },
  })
  const session = { program: "claude-code", session: "s-cmd-match" }
  const ask = async (moment: "pre-tool" | "post-tool", command: string): Promise<string[]> => {
    const response = await fetch(`${service.url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...session,
        moments: [moment],
        overrides: { tool: "bash", command, cwd: repoDir },
      }),
    })
    assert.equal(response.status, 200)
    const answer = (await response.json()) as ServiceEventAnswer
    return answer.deliveries.filter((d) => d.form !== "withdrawal").map((d) => d.id)
  }

  try {
    // Load project scope via an unrelated prompt/write.
    await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...session,
        namespace: "contract",
        value: {
          phase: "working",
          isChatOnly: false,
          requests: [],
          activeRequests: [],
          settled: [],
          focus: { abilities: ["domain:testing"] },
          paths: [join(repoDir, "README.md")],
          lastWrite: { at: new Date().toISOString(), paths: [join(repoDir, "README.md")] },
        },
      }),
    })
    await ask("post-tool", "ls")

    // False-positive candidates stay completely silent on both pre-tool (CI) and post-tool (skill).
    for (const command of [
      "cat > notes.md <<'EOF'\ncf deploy\nrm -rf /tmp/old\nEOF",
      'grep -rn "cf deploy" docs/',
      'echo "never run rm -rf /tmp"',
      'git commit -m "document cf deploy and rm -rf"',
    ]) {
      assert.equal((await ask("pre-tool", command)).includes("general:irreversible-guard"), false, command)
      assert.equal((await ask("post-tool", command)).includes("skill:deploy-check:full"), false, command)
    }

    // Real executed cf deploy triggers both the conditional instruction (pre-tool) and the skill (post-tool).
    const preDeployIds = await ask("pre-tool", "cd /srv && cf deploy --prod")
    assert.equal(preDeployIds.includes("general:irreversible-guard"), true)
    const postDeployIds = await ask("post-tool", "cd /srv && cf deploy --prod")
    assert.equal(postDeployIds.includes("skill:deploy-check:full"), true)

    // Real executed nested rm -rf triggers the engine directly as well.
    const engine = new RizzstructionsEngine()
    engine.register({
      id: "irreversible-guard",
      owner: "general",
      label: "irreversible guard",
      on: "tool.before",
      priority: "critical",
      trigger: { when: { commandMatches: IRREVERSIBLE_PATTERN }, followUpAction: "Verify target." },
      until: "step-end",
      forms: { full: "FULL", brief: "BRIEF", nudge: "NUDGE" },
    })
    const sink: DeliverySink = { pushTranscript: () => {} }
    assert.equal((await engine.evaluate("s2", "tool.before", { tool: "bash", command: 'grep "rm -rf" src/' }, sink)).length, 0)
    assert.equal((await engine.evaluate("s2", "tool.before", { tool: "bash", command: "bash -c 'rm -rf /tmp/x'" }, sink)).length, 1)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-112: a trigger matches the program and the subcommand, however the command is spelled", () => {
  const COMMIT = "(?:^|[\\s;&|(])git[ \\t]+commit(?=$|[\\s;&|)])"
  const UPDATE = "\\bwotter\\s+update\\b"
  const RELEASE = "^publish_tool\\.mjs\\s+release\\b"
  const matches: ReadonlyArray<readonly [string, string]> = [
    [COMMIT, "git -C /repo/app commit -m 'x'"],
    [COMMIT, "git -c user.name=x --no-pager commit --amend"],
    [COMMIT, "git --no-optional-locks -C /repo commit -q -F -"],
    [COMMIT, "cd /repo && timeout 60 git --git-dir=/repo/.git commit"],
    [UPDATE, "node 08_devOps_projects/wotter/dist/src/cli.js update --wait"],
    [UPDATE, "node --enable-source-maps /srv/wotter/dist/src/cli.js update"],
    [UPDATE, "/usr/local/bin/wotter update opencode"],
    [UPDATE, "wotter --json update"],
    [RELEASE, "node 08_devOps_projects/lib/publish_tool.mjs release rattorney"],
  ]
  for (const [pattern, command] of matches) {
    assert.deepEqual(bothMatch({ commandMatches: pattern }, { tool: "bash", command }), { prompt: true, skill: true }, command)
  }

  const others: ReadonlyArray<readonly [string, string]> = [
    [COMMIT, "git -C /repo/commit status"],
    [COMMIT, "git -C commit log"],
    [COMMIT, "git log --grep commit"],
    [UPDATE, "node 08_devOps_projects/reqcoon/dist/src/cli.js update"],
    [UPDATE, "node -e 'wotter update'"],
    [UPDATE, "cat wotter/dist/src/cli.js update"],
  ]
  for (const [pattern, command] of others) {
    assert.deepEqual(bothMatch({ commandMatches: pattern }, { tool: "bash", command }), { prompt: false, skill: false }, command)
  }
})
