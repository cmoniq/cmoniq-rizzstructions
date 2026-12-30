/**
 * Reads a rule file of a project while `rizzstructions targets set` writes its handbook (`SRQ-RIZ-105`).
 *
 * The command receives a document and no folder. The folder stands in `match.paths` of the document: as
 * a full path, or, for a project inside of a repository, as a path from the root of that repository.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { findGitRoot } from "../core/find-project-root.js"
import { namesOfHint } from "../targets/match-hints.js"
import type { TargetSpec } from "../targets/types.js"

/** The text of the file in the first folder that holds it, or nothing. */
export function readRuleFile(spec: TargetSpec, file: string): string | undefined {
  const match = spec.scopes?.develop?.match ?? spec.match
  // Outside of a repository, a relative path counts from the folder in which the command runs.
  const root = findGitRoot(process.cwd()) ?? process.cwd()
  for (const folder of namesOfHint(match?.paths)) {
    try {
      return readFileSync(resolve(root, folder, file), "utf8")
    } catch {
      // A hint can be a part of a path, and then it names no folder.
    }
  }
  return undefined
}
