import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { emptyScopes, type InjectionStepRecord } from "../src/index.js"

/**
 * The fixtures of the tests of the history.
 *
 * The tests of the store of the history need two things of their own: a directory and a
 * record of a step. They live here, so the file of the tests stays inside its budget of
 * lines.
 */

/** A directory for the history of the tests. */
export function makeHistoryDir(): string {
  return mkdtempSync(join(tmpdir(), "rizz-history-store-"))
}

/** A record of a step, with the fields the store cares about. */
export function recordOf(session: string, step: number, moment: string): InjectionStepRecord {
  return {
    seq: 0,
    at: Date.now(),
    program: "opencode",
    session,
    step,
    moment,
    scopes: emptyScopes(),
    activePrompts: [],
    transitions: [],
    deliveries: [],
  }
}
