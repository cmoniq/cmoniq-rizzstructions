import {
  askQuotapus,
  DEFAULT_CLASSIFY_MODEL,
  modelEndpointOf,
  RIZZSTRUCTIONS_TOOL,
  type QuotapusAnswer,
} from "../adapters/quotapus.js"

/**
 * The model access of the service.
 *
 * The service asks quotapus and nothing else: quotapus holds the key of the subscription of
 * the machine, so the service never carries a key of its own. A machine without quotapus has
 * no model access at all — the deterministic signals decide alone, and the service says so.
 */
export interface ModelAccess {
  /** Ask the model for the identification of a piece of work. */
  ask(prompt: string): Promise<QuotapusAnswer>
}

/** The options of the model access of the service. */
export interface ModelAccessOptions {
  /** The endpoint of quotapus, when the wiring names it. */
  readonly modelEndpoint?: string
  /** The environment the endpoint is taken from. */
  readonly env?: NodeJS.ProcessEnv
  /** The function that asks quotapus — a test answers with a double. */
  readonly ask?: typeof askQuotapus
}

/**
 * The model access of this machine, when it has one.
 *
 * `undefined` means: there is no model here. The caller decides alone then — the deterministic
 * signals of the registry — and the agent and the developer hear that the model was missing.
 */
export function modelAccessOf(options: ModelAccessOptions = {}): ModelAccess | undefined {
  const env = options.env ?? process.env
  const endpoint = modelEndpointOf({ modelEndpoint: options.modelEndpoint }, env)
  if (!endpoint) return undefined
  const model = env.RIZZSTRUCTIONS_CLASSIFY_MODEL?.trim() || DEFAULT_CLASSIFY_MODEL
  const ask = options.ask ?? askQuotapus
  return {
    ask: (prompt: string) =>
      ask({ endpoint, tool: RIZZSTRUCTIONS_TOOL, model, prompt }),
  }
}
