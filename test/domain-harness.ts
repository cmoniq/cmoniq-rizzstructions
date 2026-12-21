/**
 * The harness of the tests of the craft domains.
 *
 * The fixture holds the three layers side by side: the project handbook, the usage manuals that
 * are used through their `use` scope, and the domains that cross the projects. The harness starts
 * the service, the double of the model and the delivery, and hands the session to the suite.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import { createProjectHandbooks, type TargetRegistry } from "../src/index.js"
import { attachDelivery, FakeCatalogue } from "./host-doubles.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"
import { FakeQuotapus } from "./quotapus-double.js"

/**
 * A registry with the three layers side by side: the project handbook, the project handbooks that
 * are used through their usage manuals, and the domains that cross the projects. Proves TST-RIZ-004, TST-RIZ-011, TST-RIZ-017, TST-RIZ-031 — the system requirements whose proof this suite carries.
 */
export const DOMAIN_REGISTRY: TargetRegistry = {
  general: { description: "Global rules.", alwaysSkills: ["follow-simons-conventions"] },
  skills: { "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." }, "noble-dev": { brief: "Noble dev brief.", nudge: "Noble dev." }, "talk-to-marvin": { brief: "Talk to Marvin brief.", nudge: "Talk to Marvin." }, "use-rattorney": { brief: "Use rattorney brief.", nudge: "Use rattorney." }, "web-craft": { brief: "Web craft brief.", nudge: "Web craft." }, "shared-craft": { brief: "Shared craft brief.", nudge: "Shared craft." } },
  targets: {
    noble: {
      description: "The game prototype.",
      rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
      scopes: {
        develop: {
          rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
          skills: ["noble-dev"],
          match: { paths: ["noble-rot/"] },
        },
      },
      // The project handbook brings the craft of a game with it.
      domains: ["game-design"],
    },
    marvin: {
      description: "The personal assistant.",
      rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
      scopes: {
        develop: {
          rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
          match: { paths: ["personal-hermes-stack/"] },
        },
        use: {
          rules: "targets/marvin/USE.md", rulesBrief: "Brief rules (targets/marvin/USE.md)", rulesNudge: "Nudge rules (targets/marvin/USE.md)",
          skills: ["talk-to-marvin"],
          match: { keywords: ["ping marvin"] },
        },
      },
    },
    rattorney: {
      description: "The request contract tool.",
      scopes: {
        use: {
          rules: "targets/rattorney/USE.md", rulesBrief: "Brief rules (targets/rattorney/USE.md)", rulesNudge: "Nudge rules (targets/rattorney/USE.md)",
          skills: ["use-rattorney"],
          match: { keywords: ["ask rattorney"] },
        },
      },
    },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      rules: "domains/web-design/AGENTS.md", rulesBrief: "Brief rules (domains/web-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/web-design/AGENTS.md)",
      skills: ["web-craft", "shared-craft", "follow-simons-conventions"],
      match: { keywords: ["web design", "css layout"] },
      conditionalInstructions: [
        {
          id: "contrast",
          label: "web design conditional instruction",
          on: "prompt",
          forms: { full: "Check the contrast of the interface.", brief: "Check the contrast of the interface.", nudge: "Check the contrast of the interface." },
        },
      ],
    },
    "game-design": {
      description: "The craft of a game.",
      rules: "domains/game-design/AGENTS.md", rulesBrief: "Brief rules (domains/game-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/game-design/AGENTS.md)",
      skills: ["shared-craft"],
      match: { keywords: ["game design", "core loop"] },
      conditionalInstructions: [
        {
          id: "loop",
          label: "game design conditional instruction",
          on: "prompt",
          forms: { full: "The core loop must be clear.", brief: "The core loop must be clear.", nudge: "The core loop must be clear." },
        },
      ],
    },
    silent: {
      description: "A domain without signal hints.",
      rules: "domains/silent/AGENTS.md", rulesBrief: "Brief rules (domains/silent/AGENTS.md)", rulesNudge: "Nudge rules (domains/silent/AGENTS.md)",
    },
    broken: {
      description: "A domain whose rules are not on the disk.",
      rules: "domains/broken/AGENTS.md", rulesBrief: "Brief rules (domains/broken/AGENTS.md)", rulesNudge: "Nudge rules (domains/broken/AGENTS.md)",
      match: { keywords: ["broken domain", "missing rules"] },
    },
  },
}

export const FILES: Record<string, string> = {
  "targets/noble/AGENTS.md": "# Noble rules",
  "targets/noble/skills/noble-dev/SKILL.md":
    "---\nname: noble-dev\ndescription: develop the game\n---\nBody",
  "targets/marvin/AGENTS.md": "# Marvin rules",
  "targets/marvin/USE.md": "# Marvin usage manual",
  "targets/marvin/skills/talk-to-marvin/SKILL.md":
    "---\nname: talk-to-marvin\ndescription: talk to marvin\n---\nBody",
  "targets/rattorney/USE.md": "# Rattorney usage manual",
  "targets/rattorney/skills/use-rattorney/SKILL.md":
    "---\nname: use-rattorney\ndescription: use the request contract\n---\nBody",
  "domains/web-design/AGENTS.md": "# Web design rules",
  "domains/web-design/skills/web-craft/SKILL.md":
    "---\nname: web-craft\ndescription: the craft of a web interface\n---\nBody",
  "domains/web-design/skills/shared-craft/SKILL.md":
    "---\nname: shared-craft\ndescription: the craft that several domains share\n---\nBody",
  "domains/game-design/skills/shared-craft/SKILL.md":
    "---\nname: shared-craft\ndescription: the craft that several domains share\n---\nBody",
  "domains/game-design/AGENTS.md": "# Game design rules",
  "domains/technical-writing/AGENTS.md": "# Technical writing rules",
  "domains/silent/AGENTS.md": "# Silent rules",
}

export interface Harness {
  hooks: Record<string, Array<(ev: any) => Promise<void> | void>>
  /** The transcript of the session: everything the host carries into the model call. */
  transcript: Array<{ type: string; text: string }>
  skills: string[]
  status: Map<string, any>
  service: ServiceHarness
  dir: string
  quotapus: FakeQuotapus
  /** Run every hook of a moment of the session. */
  run(name: string, event: any): Promise<void>
  /** Say something in the session and let the model call happen. */
  say(text: string): Promise<void>
  /** Let go of the client of the service. */
  stop(): void
}

export const PATH_REGISTRY: TargetRegistry = {
  ...DOMAIN_REGISTRY,
  domains: {
    ...DOMAIN_REGISTRY.domains,
    "technical-writing": {
      description: "The craft of a documentation.",
      rules: "domains/technical-writing/AGENTS.md", rulesBrief: "Brief rules (domains/technical-writing/AGENTS.md)", rulesNudge: "Nudge rules (domains/technical-writing/AGENTS.md)",
      match: { paths: ["05_documentation/docs/"] },
    },
  },
}

export async function startHarness(registry: TargetRegistry = DOMAIN_REGISTRY, llmAnswer?: string): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-domains-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))

  const hooks: Record<string, Array<(ev: any) => Promise<void> | void>> = {}
  const transcript: Array<{ type: string; text: string }> = []
  const status = new Map<string, any>()
  const catalogue = new FakeCatalogue()
  const skills = catalogue.added

  const ctx: any = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => {
        transcript.push({ type: "synthetic", text })
      },
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    skill: catalogue.skill,
    mcp: {
      transform: async () => {},
      reload: async () => {},
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
    },
  }

  const quotapus = await FakeQuotapus.start(llmAnswer ?? '{"target":"general","confidence":0.9}')
  const service = await startServiceHarness(dir, "opencode", { modelEndpoint: quotapus.address })
  const delivery = createProjectHandbooks({
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
    publishStatus: (sid, patch) => {
      status.set(sid, { ...(status.get(sid) ?? {}), ...patch })
    },
    readStatus: (sid) => status.get(sid) ?? {},
  })
  attachDelivery(ctx, delivery)

  const client = await attachRizzstructionsProgram(ctx as unknown as OpenCodeProgramContext, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })

  /** Run every hook of a moment of the session. */
  const run = async (name: string, event: any): Promise<void> => {
    for (const hook of hooks[name] ?? []) await hook(event)
  }
  let turn = 0

  return {
    hooks,
    transcript,
    skills,
    status,
    service,
    dir,
    quotapus,
    run,
    async say(text: string): Promise<void> {
      // A turn of the host: the prompt arrives, then the model call happens.
      await run("session:prompt", { sessionID: "s1", messageID: `m${++turn}`, prompt: { text } })
      await run("session:context", { sessionID: "s1", system: [] })
    },
    stop: () => client.detach(),
  }
}

/** Let the service go and the scratch with it: a service that is not closed keeps the test alive. */
export async function stop(h: Harness): Promise<void> {
  await h.service.close()
  rmSync(h.dir, { recursive: true, force: true })
}

export const LLM_REGISTRY: TargetRegistry = {
  ...DOMAIN_REGISTRY,
  targets: {
    noble: {
      description: DOMAIN_REGISTRY.targets?.noble?.description,
      rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
      scopes: {
        develop: {
          rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
          skills: ["noble-dev"],
          match: { paths: ["noble-rot/"] },
        },
      },
    },
  },
}

export function llmAnswerWith(domains: readonly { id: string; confidence: number }[]): string {
  return JSON.stringify({
    target: "general",
    confidence: 0.9,
    phrase: "the cockpit of the reqcoon web ui",
    domains,
  })
}

export async function letTheWatcherLook(h: Awaited<ReturnType<typeof startHarness>>): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await h.say("keep going on the cockpit")
  }
}
