import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import type { SkillScheduleState } from "../skills/scheduler.js"

interface PersistedSkillData {
  readonly skillStates: Record<string, SkillScheduleState>
  readonly joinedSkills: Record<string, string[]>
  readonly calledManuals: Record<string, string[]>
}

/** Restore skill accounts, joined general skills and the usage manuals that tool calls selected after a service restart. */
export function loadPersistedSkillState(
  file: string | undefined,
  skillStates: Map<string, SkillScheduleState>,
  joinedSkills: Map<string, Set<string>>,
  calledManuals: Map<string, Set<string>>,
): void {
  if (!file || !existsSync(file)) return
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<PersistedSkillData>
    if (parsed.skillStates && typeof parsed.skillStates === "object") {
      for (const [key, state] of Object.entries(parsed.skillStates)) {
        if (state && typeof state === "object" && Array.isArray(state.known) && state.accounts) {
          skillStates.set(key, state)
        }
      }
    }
    restoreIds(parsed.joinedSkills, joinedSkills)
    restoreIds(parsed.calledManuals, calledManuals)
  } catch {
    // Corrupt or unreadable state file must never prevent the service from starting.
  }
}

/** Restore the ids that every session holds. */
function restoreIds(persisted: unknown, sessions: Map<string, Set<string>>): void {
  if (!persisted || typeof persisted !== "object") return
  for (const [key, ids] of Object.entries(persisted)) {
    if (Array.isArray(ids)) sessions.set(key, new Set(ids.filter((id): id is string => typeof id === "string")))
  }
}

/**
 * Atomically persist skill accounts, joined general skills and the usage manuals that tool calls selected, so
 * that a restart never re-bursts full skills and takes no usage manual out of a session.
 */
export function savePersistedSkillState(
  file: string | undefined,
  skillStates: ReadonlyMap<string, SkillScheduleState>,
  joinedSkills: ReadonlyMap<string, ReadonlySet<string>>,
  calledManuals: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  if (!file) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    const listed = (sessions: ReadonlyMap<string, ReadonlySet<string>>) =>
      Object.fromEntries([...sessions].map(([key, ids]) => [key, [...ids]]))
    const payload: PersistedSkillData = {
      skillStates: Object.fromEntries(skillStates),
      joinedSkills: listed(joinedSkills),
      calledManuals: listed(calledManuals),
    }
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8")
    renameSync(tmp, file)
  } catch {
    // Persistence failure must never block evaluation.
  }
}
