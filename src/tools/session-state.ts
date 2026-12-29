import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { hostStateDir } from "../config-dir.js"
import type { ServiceDelivery } from "../service/protocol.js"

/** The state of a session of an agentic IDE. */
export interface SessionState {
  /** The turn the injected conditional instructions belong to: the prompt id, or a hash of the prompt. */
  turnKey: string
  /** The prompt of the turn — tool calls and compactions are matched against it. */
  prompt: string
  /** The working directory of the session — the rules count it like a touched path. */
  cwd: string
  /** The ids of the conditional instructions spoken in this turn. */
  injected: string[]
  /** How often each conditional instruction was spoken in the session. */
  counts: Record<string, number>
  /** The reports the session already told: they speak once per session. */
  told: string[]
  /** The terraforms that no message had room for yet: they go along with a later one. */
  waiting: Pick<ServiceDelivery, "id" | "text">[]
  /** The prompts that no message had room for yet, the oldest first. */
  arriving: ServiceDelivery[]
  /** Whether the service was down at the last compaction and has not heard of it yet. */
  missedCompaction: boolean
  /** Whether the session has seen a prompt with origin `user` or `unknown` (SRQ-RIZ-085). */
  hasNonProgramPrompt: boolean
  /** Prompt ids of suppressed program prompts in the current turn so following tool calls keep the turn unchanged (SRQ-RIZ-085). */
  ignoredPromptIds: string[]
}

/**
 * The file that holds the state of a session of an agentic IDE.
 *
 * The env of the tool decides where the state lies: the tool runs inside the process of the
 * host, and a sandbox of a test must not write into the state of the machine.
 */
function statePath(ide: string, sessionId: string, env: NodeJS.ProcessEnv): string {
  return join(hostStateDir(ide, env), `${sessionId.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`)
}

/** Whether a hook of rizzstructions has run in the session: the first one leaves the state of the session. */
export function hasSessionState(ide: string, sessionId: string, env: NodeJS.ProcessEnv): boolean {
  return existsSync(statePath(ide, sessionId, env))
}

function emptyState(): SessionState {
  return {
    turnKey: "",
    prompt: "",
    cwd: "",
    injected: [],
    counts: {},
    told: [],
    waiting: [],
    arriving: [],
    missedCompaction: false,
    hasNonProgramPrompt: false,
    ignoredPromptIds: [],
  }
}

/** The state of a session — an empty one when nothing is known about it. */
export function readSessionState(ide: string, sessionId: string, env: NodeJS.ProcessEnv): SessionState {
  try {
    const parsed = JSON.parse(readFileSync(statePath(ide, sessionId, env), "utf8")) as Partial<SessionState>
    return {
      turnKey: typeof parsed.turnKey === "string" ? parsed.turnKey : "",
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
      cwd: typeof parsed.cwd === "string" ? parsed.cwd : "",
      injected: Array.isArray(parsed.injected)
        ? parsed.injected.filter((id): id is string => typeof id === "string")
        : [],
      counts: parsed.counts && typeof parsed.counts === "object" ? parsed.counts : {},
      told: Array.isArray(parsed.told)
        ? parsed.told.filter((id): id is string => typeof id === "string")
        : [],
      waiting: Array.isArray(parsed.waiting)
        ? parsed.waiting.filter((entry) => typeof entry?.id === "string" && typeof entry?.text === "string")
        : [],
      arriving: Array.isArray(parsed.arriving)
        ? parsed.arriving.filter((entry) => typeof entry?.id === "string" && typeof entry?.text === "string")
        : [],
      missedCompaction: parsed.missedCompaction === true,
      hasNonProgramPrompt: parsed.hasNonProgramPrompt === true,
      ignoredPromptIds: Array.isArray(parsed.ignoredPromptIds)
        ? parsed.ignoredPromptIds.filter((id): id is string => typeof id === "string")
        : [],
    }
  } catch {
    return emptyState()
  }
}

/** Write the state of a session — a failure costs a repeated conditional instruction, never a tool call. */
export function writeSessionState(
  ide: string,
  sessionId: string,
  state: SessionState,
  env: NodeJS.ProcessEnv,
): void {
  try {
    mkdirSync(hostStateDir(ide, env), { recursive: true })
    writeFileSync(statePath(ide, sessionId, env), JSON.stringify(state, null, 2))
  } catch {
    // The state is an optimization of the delivery, not a part of the evaluation.
  }
}

/** Forget the state of a session — the session that is gone keeps nothing. */
export function forgetSessionState(ide: string, sessionId: string, env: NodeJS.ProcessEnv): void {
  rmSync(statePath(ide, sessionId, env), { force: true })
}
