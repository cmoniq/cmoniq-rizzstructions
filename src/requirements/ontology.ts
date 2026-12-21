import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * The ontology of a workspace: the concepts that the requirements of the workspace share.
 *
 * The ontology lives in `.reqcoon/ontology.json` next to the manifests of the projects. It is
 * read when the instruction is rendered and never copied into a record: the record names the
 * concepts of a requirement context, the file holds what a concept means.
 */

/** The file of the ontology, relative to the root of the workspace. */
export const ONTOLOGY_FILE = join(".reqcoon", "ontology.json")

/** One concept of the ontology. */
export interface OntologyConcept {
  /** The id of the concept, e.g. "landing". */
  readonly id: string
  /** The name a reader sees, e.g. "Branch landing". */
  readonly label: string
  /** What the concept means. */
  readonly definition?: string
  /** The words that must not be used for the concept. */
  readonly avoid?: readonly string[]
}

/**
 * Read the ontology of a workspace.
 *
 * A workspace without an ontology file holds no concepts, and a file that cannot be read holds
 * none either: the instruction then names the governing requirements alone, and a broken concept
 * file never refuses a session.
 */
export function readOntology(root: string | undefined): readonly OntologyConcept[] {
  if (!root) return []
  const path = join(root, ONTOLOGY_FILE)
  if (!existsSync(path)) return []
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { concepts?: unknown }
    if (!Array.isArray(parsed.concepts)) return []
    return parsed.concepts
      .map(readConcept)
      .filter((concept): concept is OntologyConcept => concept !== undefined)
  } catch {
    return []
  }
}

/** One concept of the ontology file, when the file holds one. */
function readConcept(raw: unknown): OntologyConcept | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const entry = raw as Record<string, unknown>
  const id = typeof entry.id === "string" ? entry.id.trim() : ""
  if (!id) return undefined
  const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : id
  const avoid = Array.isArray(entry.avoid)
    ? entry.avoid.filter((word): word is string => typeof word === "string" && word.trim() !== "")
    : []
  return {
    id,
    label,
    ...(typeof entry.definition === "string" && entry.definition.trim()
      ? { definition: entry.definition.trim() }
      : {}),
    ...(avoid.length > 0 ? { avoid } : {}),
  }
}

/**
 * The concept of the ontology with that id.
 *
 * The ids of a requirement context come from the ontology itself, so a concept the file does not
 * hold is one the file lost - the instruction names the concepts the file knows.
 */
export function conceptById(
  concepts: readonly OntologyConcept[],
  id: string,
): OntologyConcept | undefined {
  const wanted = id.trim()
  return concepts.find((concept) => concept.id === wanted)
}
