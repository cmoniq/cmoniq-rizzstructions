import type { AdherenceRizzSpec } from "../adherence/catalog.js"
import type { ConditionalInstruction } from "../core/types.js"
import type { CatalogueLifetime } from "../service/runtime-catalogue.js"

/**
 * Generic companion-policy boundary (`t-7d04da`).
 *
 * Isolates live-state companion policies (configuration feature switches, machine-wide state
 * projections, delivery suppression effects, and adherence matchers) from the generic engine,
 * runtime catalogue compiler, session orchestration, and adherence catalog.
 */

/** Inputs passed when compiling live-state companion catalogue contributions. */
export interface CompanionCatalogueInput {
  readonly configDir: string
  readonly env: NodeJS.ProcessEnv
}

/** One live-state conditional instruction contributed across the companion boundary. */
export interface CompanionCatalogueContribution {
  readonly instruction: ConditionalInstruction
  readonly lifetime: CatalogueLifetime
}

/**
 * Immutable, JSON-serializable delivery effect captured at render/selection time and committed
 * strictly after host handoff confirmation (never mutated inside `render()`).
 */
export interface CompanionDeliveryEffect {
  readonly companion: string
  readonly kind: string
  readonly payload: Readonly<Record<string, unknown>>
}

/** Contract implemented by each live-state companion policy module. */
export interface CompanionPolicy {
  readonly name: string
  /** Compile live-state conditional instructions enabled for this machine and workspace. */
  readonly compileCatalogueEntries?: (
    input: CompanionCatalogueInput,
  ) => readonly CompanionCatalogueContribution[]
  /** Adherence matchers for live-state rules owned by this companion. */
  readonly adherenceSpecs?: () => readonly AdherenceRizzSpec[]
}
