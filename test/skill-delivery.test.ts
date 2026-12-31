import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createAntigravityAdapter, createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"

/**
 * The skills of a session, delivered by the service of the machine.
 *
 * The service is the one that decides which skills belong to a session and which forms of them
 * are due; the adapters of the programs write what comes back in the shape of their host. A
 * skill that stops belonging is named in the answer of the service: no program can take it out of
 * its transcript, so the terraform that names the skill is spoken there.
 */
const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
    alwaysSkills: ["always-skill"],
  },
  skills: {
    "always-skill": { brief: "Always-skill brief.", nudge: "Always-skill nudge." },
    "web-craft": { brief: "Web-craft brief.", nudge: "Web-craft nudge." },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      rules: "domains/web-design/AGENTS.md", rulesBrief: "Brief rules (domains/web-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/web-design/AGENTS.md)",
      skills: ["web-craft"],
      // Two keywords: one keyword alone is a hint, not a reason to wear a craft.
      match: { keywords: ["web design", "css layout"] },
    },
  },
}

const FILES: Record<string, string> = {
  "domains/web-design/AGENTS.md": "# Web design rules",
  "general/skills/always-skill/SKILL.md":
    "---\nname: always-skill\ndescription: the skill of every session\n---\nThe body of always-skill",
  "domains/web-design/skills/web-craft/SKILL.md":
    "---\nname: web-craft\ndescription: the craft of a web interface\n---\nThe body of web-craft",
}

interface Fixture {
  readonly configDir: string
  readonly stateDir: string
  cleanup(): void
}

/** Write the registry of the rules and the bodies of the skills into a fresh directory. */
function writeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "rizz-skill-delivery-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return {
    configDir: root,
    stateDir: join(root, "state"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

/** Tell the service about a moment of a session and read its answer. */
async function moment(
  service: RizzstructionsService,
  request: ServiceEventRequest,
): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

/** The answer of a Claude Code hook. */
interface HookOutput {
  hookSpecificOutput?: { hookEventName?: string; additionalContext?: string }
}

/**
 * Run one hook call the way the plugin of the interface runs it.
 *
 * The plugin hands the payload of the hook to the tool and takes the answer of the tool; the
 * test drives the same way, so the answer is the answer Claude Code takes.
 */
async function claudeCodeHook(
  fixture: Fixture,
  payload: Record<string, unknown>,
  serviceUrl: string,
): Promise<{ stdout: string; output: HookOutput | undefined }> {
  const result = await runHook({
    adapter: createClaudeCodeAdapter(),
    tools: [
      createRizzstructionsTool({
        configDir: fixture.configDir,
        env: {
          ...process.env,
          CMONIQ_TOOLS_FILE: join(fixture.configDir, "cmoniq-tools.json"),
          RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
          RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
          RIZZSTRUCTIONS_SERVICE_URL: serviceUrl,
          // The test asks the tool, not a daemon: no service is started behind it.
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
        },
      }),
    ],
    payload,
  })
  const text = result.stdout.trim()
  return { stdout: result.stdout, output: text ? (JSON.parse(text) as HookOutput) : undefined }
}

test("the service delivers the forms of the skills that belong to the session", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    const answer = await moment(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      overrides: { prompt: "fix the web design and css layout of the landing page" },
      configDir: fixture.configDir,
    })

    const forms = answer.deliveries.filter((delivery) => delivery.owner === "skills")
    // The skill of the domain that joined the session and the skill of every session.
    assert.deepEqual(
      forms.map((delivery) => delivery.id).sort(),
      ["skill:always-skill:full", "skill:web-craft:full"],
    )
    const web = forms.find((delivery) => delivery.id === "skill:web-craft:full")
    // The block of a skill names the skill and the form in the context section of the transcript.
    assert.match(web?.text ?? "", /section rizzstructions\.skill skill:web-craft/)
    assert.match(web?.text ?? "", /The body of web-craft/)
    // Every form of a skill travels the same way: into the transcript of the session.
    assert.deepEqual(
      forms.map((delivery) => delivery.form).sort(),
      ["full", "full"],
    )
    // Nothing left the session yet.
    assert.deepEqual(answer.withdrawals, [])
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("the service names the skill that stopped belonging to the session", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    await moment(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      overrides: { prompt: "fix the web design and css layout of the landing page" },
      configDir: fixture.configDir,
    })

    // The work leaves the domain: its skill does not belong to the session any more.
    const answer = await moment(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      overrides: { prompt: "now check the schema of the database" },
      configDir: fixture.configDir,
    })

    // The skill leaves the session with a notice in the transcript alongside its domain's rules:
    // the transcript of the host keeps what was said, and nothing can be taken out of it again.
    const skillWithdrawals = answer.withdrawals.filter((withdrawal) => withdrawal.owner === "skills")
    assert.equal(skillWithdrawals.length, 1)
    assert.equal(skillWithdrawals[0]?.id, "web-craft")
    assert.equal(skillWithdrawals[0]?.owner, "skills")
    assert.equal(skillWithdrawals[0]?.reason, "not-belonging")
    assert.match(skillWithdrawals[0]?.text ?? "", /web-craft/)
    assert.ok(
      answer.withdrawals.some((withdrawal) => withdrawal.id === "rule:domain:web-design"),
      "the domain rules withdraw alongside the domain's skill under the unified lifecycle",
    )
    // The skill leaves the session with a terraform that names its origin: the transcript of the
    // host keeps what was said, and the terraform tells the reader to take the sections out.
    const terraform = answer.deliveries.find((delivery) => delivery.id === "skill:web-craft:terraform")
    assert.ok(terraform, "the terraform travels into the transcript")
    assert.equal(terraform?.form, "withdrawal")
    assert.match(terraform?.text ?? "", /skill:web-craft/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

/** The rizzes whose terraform a text holds, as context sections that squirrelevant recognises. */
function terraformOrigins(text: string): string[] {
  const sections = text.matchAll(/section rizzstructions\.terraform (\S+)/g)
  return [...sections].map((section) => section[1] ?? "").sort()
}

/**
 * Skills that are so long that the message of a prompt holds one of them and one terraform.
 *
 * The message has room for 7,500 bytes. Beside the body, it holds the compact SRQ-HRN-101 marks
 * and the title of the skill, the skill of every session, and one terraform.
 */
const WIDE_SKILLS = ["wide-1", "wide-2", "wide-3"]
const WIDE_BODY = "x".repeat(6_350)

/** A session of Claude Code on a service of its own: set its focus, send a prompt and read the message of the hook. */
async function withClaudeCodeSession(
  work: (
    focusOn: (...abilities: string[]) => Promise<unknown>,
    contextOf: (prompt: string) => Promise<string>,
    configDir: string,
  ) => Promise<void>,
): Promise<void> {
  const fixture = writeFixture()
  const skills: Record<string, unknown> = { ...REGISTRY.skills }
  for (const id of WIDE_SKILLS) {
    skills[id] = { brief: `${id} in brief.`, nudge: `${id}.` }
    mkdirSync(join(fixture.configDir, "general", "skills", id), { recursive: true })
    writeFileSync(
      join(fixture.configDir, "general", "skills", id, "SKILL.md"),
      `---\nname: ${id}\ndescription: a long skill\n---\n${WIDE_BODY}`,
    )
  }
  writeFileSync(join(fixture.configDir, "targets.json"), JSON.stringify({ ...REGISTRY, skills }))
  writeFileSync(
    join(fixture.configDir, "cmoniq-tools.json"),
    JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }),
  )
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    await work(
      (...abilities) =>
        fetch(`${service.url}/state`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ program: "claude-code", session: "s1", namespace: "contract", value: { focus: { abilities } } }),
        }),
      async (prompt) => {
        const payload = { hook_event_name: "UserPromptSubmit", session_id: "s1", prompt }
        return (await claudeCodeHook(fixture, payload, service.url)).output?.hookSpecificOutput?.additionalContext ?? ""
      },
      fixture.configDir,
    )
  } finally {
    await service.close()
    fixture.cleanup()
  }
}

/** The focus that makes every message full. */
const WIDE_FOCUS = WIDE_SKILLS.map((id) => `skill:${id}`)

test("a skill that changes while the session runs comes in full again", () =>
  withClaudeCodeSession(async (_focusOn, contextOf, configDir) => {
    assert.match(await contextOf("fix the landing page"), /The body of always-skill/)
    assert.doesNotMatch(await contextOf("and the header"), /always-skill/)

    writeFileSync(
      join(configDir, "general", "skills", "always-skill", "SKILL.md"),
      "---\nname: always-skill\ndescription: the skill of every session\n---\nThe new body",
    )
    assert.match(await contextOf("and the footer"), /SKILL: always-skill \(full\)\nThe new body/)
    assert.doesNotMatch(await contextOf("and the menu"), /always-skill/)
  }))

test("every rizz that leaves with the focus speaks one terraform in Claude Code", () =>
  withClaudeCodeSession(async (focusOn, contextOf) => {
    await focusOn("domain:web-design")
    assert.deepEqual(terraformOrigins(await contextOf("fix the landing page")), [])

    await focusOn("skill:always-skill")
    const context = await contextOf("now check the schema of the database")
    assert.deepEqual(terraformOrigins(context), ["rule:domain:web-design", "skill:web-craft"])
    // The terraform is all that speaks of it: no notice beside it (SRQ-RIZ-049).
    assert.equal(context.match(/web-craft" \(/g)?.length, 1)
    assert.doesNotMatch(context, /\[withdrawn\]/)
  }))

test("a terraform the message has no room for is spoken with a later message, and only once", () =>
  withClaudeCodeSession(async (focusOn, contextOf) => {
    await focusOn("domain:web-design")
    await contextOf("fix the landing page")

    await focusOn("skill:always-skill", ...WIDE_FOCUS)
    const spoken: string[][] = []
    for (const prompt of ["check the schema", "check the index", "check the query"]) {
      spoken.push(terraformOrigins(await contextOf(prompt)))
    }
    assert.deepEqual(spoken.map((origins) => origins.length), [1, 1, 0])
    assert.deepEqual(spoken.flat().sort(), ["rule:domain:web-design", "skill:web-craft"])
  }))

test("a terraform that waits is dropped when its rizz comes back", () =>
  withClaudeCodeSession(async (focusOn, contextOf) => {
    await focusOn("domain:web-design")
    await contextOf("fix the landing page")

    await focusOn("skill:always-skill", ...WIDE_FOCUS)
    assert.equal(terraformOrigins(await contextOf("check the schema")).length, 1)

    // Spoken now, the terraform would take out the sections of a rizz that belongs again.
    await focusOn("domain:web-design", "skill:always-skill", ...WIDE_FOCUS)
    for (const prompt of ["back to the landing page", "and the header"]) {
      assert.deepEqual(terraformOrigins(await contextOf(prompt)), [])
    }
  }))

test("the Antigravity adapter takes the forms of the service and names the skill that left", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  const env = {
    ...process.env,
    RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
    RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
    RIZZSTRUCTIONS_SERVICE_URL: service.url,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
  const antigravityHook = async (payload: Record<string, unknown>) => {
    const result = await runHook({
      adapter: createAntigravityAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env })],
      payload,
    })
    const parsed = result.stdout.trim()
      ? (JSON.parse(result.stdout) as { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> })
      : {}
    return (parsed.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
  }
  try {
    const firstText = await antigravityHook({
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "fix the web design and css layout of the landing page",
    })
    assert.match(firstText, /SKILL: web-craft \(full\)/)
    assert.match(firstText, /The body of web-craft/)
    assert.doesNotMatch(firstText, /Informative note to all agents:/)
    assert.doesNotMatch(firstText, /\[terraform\]/)

    const secondText = await antigravityHook({
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "now check the schema of the database",
    })
    assert.equal(secondText.match(/\[terraform\] "skill:web-craft"/g)?.length, 1)
    assert.doesNotMatch(secondText, /Informative note to all agents:|\[withdrawn\]/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})
