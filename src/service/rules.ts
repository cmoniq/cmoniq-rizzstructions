import type { ConditionalInstruction } from "../core/types.js"
import type { TargetRegistry } from "../targets/types.js"
import { compileRuntimeCatalogue } from "./runtime-catalogue.js"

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

/**
 * The rules of the service for one directory and one program.
 *
 * Delegates to the unified internal runtime catalogue so handbooks, usage manuals, domains,
 * reminders, conditional instructions, governed rizzplays, and built-in renderers compile
 * through a single path while keeping the public `ServiceRuleSet` contract unchanged.
 */
export async function compileServiceRules(
  registry: TargetRegistry | undefined,
  configDir: string,
  machineEnv: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
  program = "",
): Promise<ServiceRuleSet> {
  const catalogue = await compileRuntimeCatalogue({ registry, configDir, machineEnv, env, program })
  return { byOwner: catalogue.byOwner }
}
