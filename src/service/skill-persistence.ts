import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import type { SkillScheduleState } from "../skills/scheduler.js"

interface PersistedSkillData {
  readonly skillStates: Record<string, SkillScheduleState>
  readonly joinedSkills: Record<string, string[]>
}

/** Restore persisted skill accounts and joined general skills after a service restart. */
export function loadPersistedSkillState(
  file: string | undefined,
  skillStates: Map<string, SkillScheduleState>,
  joinedSkills: Map<string, Set<string>>,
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
    if (parsed.joinedSkills && typeof parsed.joinedSkills === "object") {
      for (const [key, ids] of Object.entries(parsed.joinedSkills)) {
        if (Array.isArray(ids)) {
          joinedSkills.set(key, new Set(ids.filter((id): id is string => typeof id === "string")))
        }
      }
    }
  } catch {
    // Corrupt or unreadable state file must never prevent the service from starting.
  }
}

/** Atomically persist skill accounts and joined general skills so restarts never re-burst full skills. */
export function savePersistedSkillState(
  file: string | undefined,
  skillStates: ReadonlyMap<string, SkillScheduleState>,
  joinedSkills: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  if (!file) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    const payload: PersistedSkillData = {
      skillStates: Object.fromEntries(skillStates),
      joinedSkills: Object.fromEntries([...joinedSkills.entries()].map(([key, ids]) => [key, [...ids]])),
    }
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8")
    renameSync(tmp, file)
  } catch {
    // Persistence failure must never block evaluation.
  }
}
