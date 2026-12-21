import { publishedError, type ServiceMissing } from "./protocol.js"

/**
 * The failures the publishers of a session reported as the state of their namespace.
 *
 * A namespace whose value carries an error is a missing instruction: the agent and the
 * developer have to hear which one it is and why.
 */
export function publishedFailures(
  state: Iterable<readonly [string, unknown]> | undefined,
): ServiceMissing[] {
  const missing: ServiceMissing[] = []
  for (const [namespace, value] of state ?? []) {
    const error = publishedError(value)
    if (!error) continue
    missing.push({
      reason: "published-error",
      detail: `the state of the namespace "${namespace}" carries a failure: ${error}`,
    })
  }
  return missing
}
