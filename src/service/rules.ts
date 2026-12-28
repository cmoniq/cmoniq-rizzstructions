import { join } from "node:path"
import { isPlainObject } from "@cmoniq/cmoniq-config"
import { createAccountabilityInstructions } from "../conditional-instructions/accountability.js"
import { createChainPropagationInstructions } from "../conditional-instructions/chain-propagation.js"
import { createCompactionPreservationInstruction } from "../conditional-instructions/compaction-preservation.js"
import { createOfflineModeInstruction } from "../conditional-instructions/offline-mode.js"
import { createRequestReadingInstruction } from "../conditional-instructions/request-reading.js"
import { createRequirementIdentificationInstruction } from "../conditional-instructions/requirement-identification.js"
import { createResponseOpeningInstruction } from "../conditional-instructions/response-opening.js"
import { createQuotaAdviceInstruction } from "../conditional-instructions/quota-advice.js"
import { createDeferredWakeupInstruction } from "../conditional-instructions/deferred-wakeup.js"
import { createStaleMcpServerInstruction } from "../conditional-instructions/stale-mcp-server.js"
import type { ConditionalInstruction } from "../core/types.js"
import { refreshRizzplays } from "../rizzplays/refresh.js"
import { toolPromptsByOwner } from "../rizzplays/tool-prompts.js"
import { compileTargetInstructions } from "../targets/conditional-instructions.js"
import { compileGeneralReminderPrompts } from "../targets/reminders.js"
import { compileRulePrompts } from "../targets/rules.js"
import type { TargetRegistry } from "../targets/types.js"
import { chainReport, findReqcoonWorkspace } from "./chain-report.js"
import { isCmoniqToolEnabled, readCmoniqToolEntry } from "./cmoniq-tools.js"
import { readToolConfig } from "./tool-config.js"

/**
 * The rules of the service: the prompts it holds for every program.
 *
 * The service is the one that knows the prompts — the programs are clients that ask it what is
 * due. Every prompt therefore lives here, and a program that wants a prompt of its own publishes
 * the state it belongs to.
 */

/** The rules of the service, grouped by the owner that holds them. */
export interface ServiceRuleSet {
  /** The owner of every prompt and the prompts themselves. */
  readonly byOwner: ReadonlyMap<string, readonly ConditionalInstruction[]>
}

/** The object of a config value, or an empty object when the value is not an object. */
function configObject(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {}
}

/**
 * The rules of the service for one directory and one program.
 *
 * The rules are compiled once per directory and program: the report of the requirement chain is
 * large, and a rule that is compiled again is a rule that is read again. The program belongs to
 * the key because the prompts of a governed tool differ from one surface to the other.
 */
export async function compileServiceRules(
  registry: TargetRegistry | undefined,
  configDir: string,
  machineEnv: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
  program = "",
): Promise<ServiceRuleSet> {
  const byOwner = new Map<string, readonly ConditionalInstruction[]>()
  const add = (owner: string, instructions: readonly ConditionalInstruction[]) => {
    if (instructions.length === 0) return
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), ...instructions])
  }

  // The rules of a scope have a file of their own; every other text of the playbook is in its registry.
  const source = join(configDir, "targets.json")
  const ofPlaybook = (instructions: readonly ConditionalInstruction[]) =>
    instructions.map((instruction) => ({ source, ...instruction }))

  if (registry) {
    add("project-handbooks", ofPlaybook([
      ...compileTargetInstructions(registry, "project-handbooks", machineEnv),
      ...compileRulePrompts(registry, configDir, "project-handbooks", machineEnv),
    ]))
  }

  // The general reminders come from the registry, and the instruction of the compaction does
  // not: a session that has no registry still has a context to preserve.
  add("rizzstructions", [
    ...(registry ? ofPlaybook(compileGeneralReminderPrompts(registry, { owner: "rizzstructions" })) : []),
    createCompactionPreservationInstruction({ owner: "rizzstructions" }),
    createStaleMcpServerInstruction({ owner: "rizzstructions" }),
  ])

  if (readCmoniqToolEntry("quotapus", env)?.enabled !== false) {
    add("quotapus", [createQuotaAdviceInstruction({ owner: "quotapus" })])
  }

  if (isCmoniqToolEnabled("rattorney", env)) {
    // The instructions of rattorney follow the toggles of rattorney: a session whose requests
    // are off must not be told to open every reply with the requests of the message.
    const config = readToolConfig("rattorney", env)
    const features = configObject(config["features"])
    const requestsOn = features["requests"] !== false
    const tasksOn = features["tasks"] !== false
    const reqcoonLookupOn = features["reqcoonLookup"] !== false
    const offlineCacheOn = configObject(config["store"])["offline_cache"] === true

    if (tasksOn) {
      add("rattorney", [createDeferredWakeupInstruction({ owner: "rattorney" })])
    }

    add("request-contract", [
      ...(requestsOn ? [createRequestReadingInstruction({ env }), createResponseOpeningInstruction()] : []),
      // The instruction of the requirements speaks only while reqcoon is registered and enabled
      // in cmoniq-tools.json and rattorney's reqcoonLookup toggle is not turned off (SRQ-REQ-081).
      ...(requestsOn && reqcoonLookupOn && isCmoniqToolEnabled("reqcoon", env)
        ? [createRequirementIdentificationInstruction({ workspace: findReqcoonWorkspace(configDir) })]
        : []),
      ...(offlineCacheOn ? [createOfflineModeInstruction()] : []),
      ...(requestsOn
        ? createAccountabilityInstructions({ owner: "request-contract" })
        : []),
    ])
  }

  const report = chainReport(configDir)
  if (report) {
    try {
      add("chain-propagation", createChainPropagationInstructions({ report }))
    } catch {
      // A report that cannot be read holds no instruction of the chain.
    }
  }

  // The rizzplays of the governed tools are refreshed here, so that the prompts of a tool
  // reach the sessions with the words of the deck of the tool. A tool whose push function
  // failed keeps the file of its last good compilation, and a tool without a rizzplay adds
  // nothing.
  await refreshRizzplays(env)
  for (const [owner, prompts] of toolPromptsByOwner(env, program)) {
    add(owner, prompts)
  }

  return { byOwner }
}
