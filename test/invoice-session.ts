import type { ServiceEventAnswer, TargetRegistry, TargetSessionSnapshot } from "../src/index.js"
import { forms, rulesOf, runSession, type FocusedSession, type PublishedContract, type TestPlaybook } from "./focused-session.js"

/** An example session: the invoice page of a shop, with a text of every kind in its playbook. */

export const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
    skills: ["plan-work"],
    reminders: [{ id: "stay-calm", title: "Stay calm", forms: forms("Stay calm") }],
  },
  skills: {
    "plan-work": { brief: "Plan-work brief.", nudge: "Plan-work nudge.", triggers: [{ promptMatches: "invoice" }] },
    "web-craft": { brief: "Web-craft brief.", nudge: "Web-craft nudge." },
  },
  targets: {
    shop: { description: "The shop that is worked on.", scopes: { develop: { ...rulesOf("targets/shop"), skills: [] } } },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      ...rulesOf("domains/web-design"),
      skills: ["web-craft"],
      conditionalInstructions: [
        {
          id: "read-the-failure",
          label: "Read the failure",
          on: ["tool.after"],
          forms: forms("Read the failure"),
          trigger: { when: { commandMatches: "npm test" }, followUpAction: "Read the first failure." },
        },
      ],
    },
  },
}

export const PLAYBOOK: TestPlaybook = {
  registry: REGISTRY,
  ruleFolders: ["targets/shop", "domains/web-design"],
  skillFolders: { "plan-work": "general", "web-craft": "domains/web-design" },
  hasRattorney: true,
}

/** The work of the session selected the project handbook and the craft domain. */
export const SCOPES: TargetSessionSnapshot = {
  handbooks: ["shop"],
  derived: true,
  unmatched: false,
  skills: [],
  lastPrompt: "Add the invoice page.",
  useTargets: [],
  activeDomains: [{ id: "web-design", source: "project", skills: ["web-craft"] }],
}

/** The agent recorded its reading and works on the request. */
export const AT_WORK: PublishedContract = {
  phase: "working",
  isChatOnly: false,
  requests: [],
  activeRequests: [{ meaning: "Add the invoice page", expectedResult: "the page shows an invoice", phase: "working" }],
  settled: [],
  paths: ["shop/invoice.ts"],
}

/** The agent has not recorded its reading of the message yet. */
export const BEFORE_READING: PublishedContract = { phase: "reading", isChatOnly: false, requests: [], activeRequests: [], settled: [], paths: [] }

/** A session that works on the invoice page of the shop. */
export const inSession = (run: (session: FocusedSession) => Promise<void>, contract = AT_WORK) =>
  runSession(PLAYBOOK, SCOPES, async (session) => {
    await session.publishContract(contract)
    await run(session)
  })

export const ask = (session: FocusedSession, prompt: string) => session.at("prompt", { prompt, cwd: "/work" })
export const runTests = (session: FocusedSession) => session.at("post-tool", { tool: "bash", command: "npm test", output: "1 failed" })
