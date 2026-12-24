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
 * skill that stops belonging is named in the answer of the service: the program takes it out of
 * the context (OpenCode) or says that it cannot (Claude Code, Antigravity).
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
    assert.match(web?.text ?? "", /holds the rizzstructions.skill of skill:web-craft within your context/)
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

    // The skill leaves the session with a notice in the transcript: the transcript of the host
    // keeps what was said, and nothing can be taken out of it again.
    assert.equal(answer.withdrawals.length, 1)
    assert.equal(answer.withdrawals[0]?.id, "web-craft")
    assert.equal(answer.withdrawals[0]?.owner, "skills")
    assert.equal(answer.withdrawals[0]?.reason, "not-belonging")
    assert.match(answer.withdrawals[0]?.text ?? "", /web-craft/)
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

test("the tool of Claude Code tells the agent that a skill cannot be taken out", async () => {
  const fixture = writeFixture()
  writeFileSync(
    join(fixture.configDir, "cmoniq-tools.json"),
    JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }),
  )
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    const first = await claudeCodeHook(
      fixture,
      { hook_event_name: "UserPromptSubmit", session_id: "s1", prompt: "fix the web design and css layout of the landing page" },
      service.url,
    )
    // The form of the skill of the domain reaches the agent.
    assert.match(
      first.output?.hookSpecificOutput?.additionalContext ?? "",
      /holds the rizzstructions.skill of skill:web-craft within your context/,
    )
    assert.doesNotMatch(first.output?.hookSpecificOutput?.additionalContext ?? "", /not-removable/)

    const second = await claudeCodeHook(
      fixture,
      { hook_event_name: "UserPromptSubmit", session_id: "s1", prompt: "now check the schema of the database" },
      service.url,
    )
    const context = second.output?.hookSpecificOutput?.additionalContext ?? ""
    // The agent hears that the skill left and that it cannot be taken out (SRQ-RIZ-041): no
    // agentic IDE can take a text out of the context, so the tool asks for a withdrawal the
    // interface reports back to it, and the tool speaks the notice instead.
    assert.match(context, /cannot be taken out of the context/)
    assert.match(context, /web-craft/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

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
    assert.doesNotMatch(firstText, /cannot be taken out of the context/)

    const secondText = await antigravityHook({
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "now check the schema of the database",
    })
    assert.match(secondText, /cannot be taken out of the context/)
    assert.match(secondText, /web-craft/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})
