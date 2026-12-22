import type { RizzstructionsEngine } from "../core/engine.js"
import { publishAbilityCatalog } from "./ability-catalog.js"
import { chainReportRevision } from "./chain-report.js"
import type { TargetRegistry } from "../targets/types.js"
import { compileServiceRules, type ServiceRuleSet } from "./rules.js"

/**
 * The rules of the service, compiled per registry revision and program.
 *
 * The report of the requirement chain is large, and a rule that is compiled again is read
 * again — so the rules are kept, and every session receives them once. The program is part of
 * the key because the prompts of a governed tool differ from one surface to the other.
 */
export class RuleCache {
  /** The compiled rules, per directory and program. */
  private readonly ruleSets = new Map<string, { revision: string; rules: ServiceRuleSet }>()
  /** The sessions whose engine holds the rules of the service. */
  private readonly ruled = new WeakMap<RizzstructionsEngine, ServiceRuleSet>()

  /**
   * The rules of the service.
   *
   * The environment of the machine is fixed for the life of the service: the rules are
   * compiled for the machine they run on.
   */
  constructor(
    private readonly machineEnv: readonly string[] = [],
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  /** Use the same registry snapshot as skill selection, including in an existing session. */
  async registerRules(
    engine: RizzstructionsEngine,
    registry: TargetRegistry | undefined,
    configDir: string,
    program: string,
  ): Promise<void> {
    const key = JSON.stringify([configDir, program])
    const revision = JSON.stringify([registry ?? null, chainReportRevision(configDir)])
    let cached = this.ruleSets.get(key)
    if (cached?.revision !== revision) {
      const rules = await compileServiceRules(registry, configDir, this.machineEnv, this.env, program)
      // The registry and compiled rizzplays that the rules are compiled from hold the abilities
      // that exist: publish after compileServiceRules refreshes rizzplays so compiled skills are included.
      publishAbilityCatalog(registry, this.env)
      cached = { revision, rules }
      this.ruleSets.set(key, cached)
    }
    const previous = this.ruled.get(engine)
    const rules = cached.rules
    if (previous === rules) return
    for (const owner of previous?.byOwner.keys() ?? []) {
      if (!rules.byOwner.has(owner)) engine.replaceOwnerRules(owner, [])
    }
    for (const [owner, instructions] of rules.byOwner) engine.replaceOwnerRules(owner, instructions)
    this.ruled.set(engine, rules)
  }
}
