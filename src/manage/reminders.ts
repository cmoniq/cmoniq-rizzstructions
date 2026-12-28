/**
 * The `reminder` command: the reminders of the general layer.
 *
 * A reminder is a rule that holds in every session. The command reads the registry,
 * changes the reminders and writes the registry back through the shared save path.
 */
import { readFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { OPT_IN_REMINDERS } from "../starter/catalog.js"
import type { GeneralReminderSpec, TargetRegistry } from "../targets/types.js"
import { refuseGovernedId } from "./governance.js"
import { printJson, readDocument, readRegistryOf, refuseMissingId, saveRegistry } from "./manage-io.js"

/** The `reminder` command: list, enable, disable, set, remove. */
export async function runReminderCommand(args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  switch (sub) {
    case "list":
      return listReminders(configDir, args.includes("--json"))
    case "enable":
      return enableReminder(configDir, rest[0], args.includes("--json"))
    case "disable":
      return disableReminder(configDir, rest[0], args.includes("--json"))
    case "set":
      return setReminder(configDir, rest[0], rest)
    case "remove":
      return removeReminder(configDir, rest[0], args.includes("--json"))
    default:
      reportRefusal(
        `REFUSED: the reminder command "${sub ?? ""}" was not run: rizzstructions reminder has no command by that name.\n` +
          `  The word was: ${sub ?? ""}\n` +
          "  commands of this level: list, enable, disable, set, remove\n" +
          "  The way out: rizzstructions reminder <command>",
        CLI_REFUSED,
      )
      return 2
  }
}

/** The reminders of the registry. */
function listReminders(configDir: string, asJson: boolean): number {
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const reminders = read.registry.general?.reminders ?? []
  if (asJson) {
    printJson({ command: "reminder list", reminders })
    return 0
  }
  if (reminders.length === 0) {
    printResult("No reminders in the registry.")
    return 0
  }
  for (const reminder of reminders) {
    printResult(`- ${reminder.id}${reminder.enabled === false ? " (disabled)" : ""}: ${reminder.title}`)
  }
  return 0
}

/** Switch a reminder on - and install it from the starter packs when it is not there yet. */
function enableReminder(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions reminder enable")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const reminders = registry.general?.reminders ?? []
  let next: TargetRegistry
  if (reminders.some((reminder) => reminder.id === id)) {
    next = {
      ...registry,
      general: {
        ...registry.general,
        reminders: reminders.map((reminder) =>
          reminder.id === id ? { ...reminder, enabled: true } : reminder,
        ),
      },
    }
  } else {
    const starter = OPT_IN_REMINDERS[id]
    if (!starter) {
      reportRefusal(
        `REFUSED: the reminder "${id}" was not enabled: it is not a reminder of the registry.\n` +
          `  The id was: ${id}\n` +
          `  The reminders of the registry: ${[...reminders.map((r) => r.id), ...Object.keys(OPT_IN_REMINDERS)].join(", ")}\n` +
          "  The way out: rizzstructions reminder enable <id>",
        CLI_REFUSED,
      )
      return 1
    }
    next = { ...registry, general: { ...registry.general, reminders: [...reminders, starter] } }
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "reminder enable", id, enabled: true, path: saved.path })
    return 0
  }
  printResult(`Reminder "${id}" is enabled.`)
  return 0
}

/** Switch a reminder off. */
function disableReminder(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions reminder disable")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const reminders = registry.general?.reminders ?? []
  if (!reminders.some((reminder) => reminder.id === id)) {
    reportRefusal(
      `REFUSED: the reminder "${id}" was not disabled: it is not a reminder of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The reminders of the registry: ${reminders.map((r) => r.id).join(", ")}\n` +
        "  The way out: rizzstructions reminder disable <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const next: TargetRegistry = {
    ...registry,
    general: {
      ...registry.general,
      reminders: reminders.map((reminder) =>
        reminder.id === id ? { ...reminder, enabled: false } : reminder,
      ),
    },
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "reminder disable", id, enabled: false, path: saved.path })
    return 0
  }
  printResult(`Reminder "${id}" is disabled.`)
  return 0
}

/** Write the document of a reminder into the registry. */
function setReminder(configDir: string, id: string | undefined, args: readonly string[]): number {
  if (!id) return refuseMissingId("rizzstructions reminder set")
  const governed = refuseGovernedId(id, true)
  if (governed !== 0) return governed
  const document = readDocument(args, "rizzstructions reminder set")
  if (!document.ok) {
    reportRefusal(document.error, CLI_REFUSED)
    return 2
  }
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const reminders = registry.general?.reminders ?? []
  const given = document.document.id
  if (typeof given === "string" && given !== id) {
    reportRefusal(
      `REFUSED: the document names the reminder "${given}" but the command names "${id}". Give both the same id, or leave "id" out of the document.`,
      CLI_REFUSED,
    )
    return 2
  }
  const reminder = toReminder(id, document.document)
  if (!reminder.ok) {
    reportRefusal(reminder.error, CLI_REFUSED)
    return 2
  }
  const others = reminders.filter((entry) => entry.id !== id)
  const next: TargetRegistry = {
    ...registry,
    general: { ...registry.general, reminders: [...others, reminder.spec] },
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  printJson({ command: "reminder set", id, reminder: reminder.spec, path: saved.path })
  return 0
}

/** Take a reminder out of the registry. */
function removeReminder(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions reminder remove")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const reminders = registry.general?.reminders ?? []
  if (!reminders.some((reminder) => reminder.id === id)) {
    reportRefusal(
      `REFUSED: the reminder "${id}" was not removed: it is not a reminder of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The reminders of the registry: ${reminders.map((r) => r.id).join(", ")}\n` +
        "  The way out: rizzstructions reminder remove <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const next: TargetRegistry = {
    ...registry,
    general: {
      ...registry.general,
      reminders: reminders.filter((reminder) => reminder.id !== id),
    },
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "reminder remove", id, path: saved.path })
    return 0
  }
  printResult(`Reminder "${id}" is removed.`)
  return 0
}

/** The reminder of a document, or the refusal that says why the document is not one. */
function toReminder(
  id: string,
  document: Record<string, unknown>,
): { ok: true; spec: GeneralReminderSpec } | { ok: false; error: string } {
  const title = document.title
  if (typeof title !== "string" || !title.trim()) {
    return { ok: false, error: `REFUSED: the reminder "${id}" needs a title: {"title": "..."}.` }
  }
  const forms = document.forms
  if (!forms || typeof forms !== "object" || Array.isArray(forms)) {
    return {
      ok: false,
      error: `REFUSED: the reminder "${id}" needs its three forms: {"forms": {"full": "...", "brief": "...", "nudge": "..."}}.`,
    }
  }
  const record = forms as Record<string, unknown>
  for (const form of ["full", "brief", "nudge"]) {
    if (typeof record[form] !== "string" || !record[form].trim()) {
      return {
        ok: false,
        error: `REFUSED: the reminder "${id}" needs the form "${form}": {"forms": {"full": "...", "brief": "...", "nudge": "..."}}.`,
      }
    }
  }
  const priority = document.priority
  if (
    priority !== undefined &&
    priority !== "critical" &&
    priority !== "high" &&
    priority !== "normal" &&
    priority !== "low"
  ) {
    return {
      ok: false,
      error: `REFUSED: the priority of the reminder "${id}" must be critical, high, normal or low.`,
    }
  }
  const enabled = document.enabled
  if (enabled !== undefined && typeof enabled !== "boolean") {
    return { ok: false, error: `REFUSED: "enabled" of the reminder "${id}" must be true or false.` }
  }
  return {
    ok: true,
    spec: {
      id,
      title,
      enabled: enabled === undefined ? true : enabled,
      ...(priority ? { priority } : {}),
      // The save path checks the situation and the triggers, as it checks the ones of the studio.
      ...(document.situation !== undefined ? { situation: document.situation as GeneralReminderSpec["situation"] } : {}),
      ...(document.triggers !== undefined ? { triggers: document.triggers as GeneralReminderSpec["triggers"] } : {}),
      forms: {
        full: String(record.full),
        brief: String(record.brief),
        nudge: String(record.nudge),
      },
    },
  }
}
