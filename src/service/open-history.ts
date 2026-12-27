import { join } from "node:path"
import { serviceStateDir } from "./address.js"
import { HistoryStore } from "./history-store.js"
import { UsedTexts, usedTextsDir } from "./used-texts.js"

/**
 * Open the history of the service.
 *
 * A service that announces itself is the service of the machine: it keeps its history in the
 * state directory, so that the views of the machine find it, and adds what it delivers to the
 * collection of used texts of the user. Any other service keeps a history only where it is told to.
 */
export function openHistory(
  options: { readonly historyDir?: string; readonly announce?: boolean },
  env: NodeJS.ProcessEnv,
): HistoryStore | undefined {
  const ofTheMachine = options.announce !== false
  const dir = options.historyDir ?? (ofTheMachine ? join(serviceStateDir(env), "history") : undefined)
  if (!dir) return undefined
  const history = new HistoryStore({ dir })
  if (ofTheMachine) {
    const usedTexts = new UsedTexts(usedTextsDir(env))
    history.subscribe((record) => usedTexts.add(record))
  }
  return history
}
