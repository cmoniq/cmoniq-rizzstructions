/**
 * The selection of the agentic IDEs the lifecycle commands work on.
 *
 * The value of `--ide` is `auto` (the IDEs that are on the machine), `none` (no IDE at all) or
 * the names of the IDEs, separated by commas.
 */

import { AGENTIC_IDES, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"

/** What `--ide` names. */
export interface IdeSelection {
  /** `auto` - the IDEs on the machine; `none` - no IDE; `list` - the named IDEs. */
  readonly mode: "auto" | "none" | "list"
  /** The IDEs the selection names. */
  readonly ides: readonly AgenticIde[]
}

/** The selection of every IDE that is on the machine. */
const AUTO_IDE_SELECTION: IdeSelection = { mode: "auto", ides: [] }

/** The selection of no IDE at all. */
const NO_IDE_SELECTION: IdeSelection = { mode: "none", ides: [] }

/**
 * Parse the value of `--ide`.
 *
 * A name that is not an IDE is refused by its name, and the names that are known are shown.
 */
export function parseIdeSelection(value: string | undefined): IdeSelection | { readonly error: string } {
  const raw = value?.trim()
  if (!raw) return AUTO_IDE_SELECTION
  if (raw === "auto") return AUTO_IDE_SELECTION
  if (raw === "none") return NO_IDE_SELECTION
  const ides: AgenticIde[] = []
  for (const part of raw.split(",")) {
    const name = part.trim()
    if (!name) continue
    if (!(AGENTIC_IDES as readonly string[]).includes(name)) {
      return {
        error: `unknown IDE "${name}". The IDEs are: ${AGENTIC_IDES.join(", ")}, auto, none.`,
      }
    }
    if (!ides.includes(name as AgenticIde)) ides.push(name as AgenticIde)
  }
  if (ides.length === 0) return AUTO_IDE_SELECTION
  return { mode: "list", ides }
}

/** The IDEs of a selection, on a machine where the IDEs are found. */
export function idesOfSelection(
  selection: IdeSelection,
  detected: readonly AgenticIde[],
): readonly AgenticIde[] {
  if (selection.mode === "none") return []
  if (selection.mode === "list") return selection.ides
  return detected
}
