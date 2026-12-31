import type { ContributionStore } from "../contributions/contribution-store.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { TargetRegistry } from "../targets/types.js"
import { publishAbilityCatalog } from "./ability-catalog.js"
import { catalogueInputRevision } from "./catalogue-revision.js"
import { compileRuntimeCatalogue, type RuntimeCatalogue } from "./runtime-catalogue.js"

/**
 * The runtime catalogue of the service, cached per `(configDir, program)` input revision.
 *
 * Holds only immutable compiled definitions (never per-session state), refreshes whenever the
 * playbook, chain report, tool registry, per-IDE surface, or governed rizzdeck inputs change,
 * and applies updated owner rule sets onto each session's isolated engine independently.
 */
export class RuleCache {
  /** Compiled runtime catalogues, keyed by `(configDir, program)`. */
  private readonly catalogues = new Map<string, { revision: string; catalogue: RuntimeCatalogue }>()
  /** The catalogue snapshot each session engine currently holds. */
  private readonly applied = new WeakMap<RizzstructionsEngine, RuntimeCatalogue>()

  constructor(
    private readonly machineEnv: readonly string[] = [],
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly contributionStore?: ContributionStore,
  ) {}

  /**
   * Ensure `engine` holds the latest compiled runtime catalogue for `(configDir, program)` and
   * return that immutable `RuntimeCatalogue` snapshot for the current evaluation.
   */
  async registerRules(
    engine: RizzstructionsEngine,
    registry: TargetRegistry | undefined,
    configDir: string,
    program: string,
  ): Promise<RuntimeCatalogue> {
    const key = JSON.stringify([configDir, program])
    const revision = catalogueInputRevision(registry, configDir, program, this.machineEnv, this.env)
    let cached = this.catalogues.get(key)
    if (cached?.revision !== revision) {
      const catalogue = await compileRuntimeCatalogue({
        registry,
        configDir,
        machineEnv: this.machineEnv,
        env: this.env,
        program,
        ...(this.contributionStore ? { contributionStore: this.contributionStore } : {}),
      })
      // Publish abilities after compileRuntimeCatalogue refreshes rizzplays so compiled skills are included.
      publishAbilityCatalog(registry, this.env)
      // Re-sample the revision after refreshRizzplays may have written compiled rizzplay files so
      // the next unchanged evaluation hits the cache instead of spuriously recompiling.
      const compiledRevision = catalogueInputRevision(registry, configDir, program, this.machineEnv, this.env)
      cached = { revision: compiledRevision, catalogue }
      this.catalogues.set(key, cached)
    }
    const previous = this.applied.get(engine)
    const catalogue = cached.catalogue
    if (previous !== catalogue) {
      for (const owner of previous?.byOwner.keys() ?? []) {
        if (!catalogue.byOwner.has(owner)) engine.replaceOwnerRules(owner, [])
      }
      for (const [owner, instructions] of catalogue.byOwner) {
        engine.replaceOwnerRules(owner, instructions)
      }
      this.applied.set(engine, catalogue)
    }
    return catalogue
  }
}
