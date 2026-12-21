/**
 * The IDEs that hold the skills of the user.
 *
 * A skill is a folder with a `SKILL.md` in it, and every IDE reads the skills of the user from
 * one folder of its own. The tool that writes its own skills writes into that folder and
 * nowhere else.
 *
 * The writing of the skill files belongs to rizzler: rizzler knows the IDEs of the machine, it
 * compiles the deck of the tool for the surface of every IDE and it keeps the record of the
 * files it wrote.
 */
import { existsSync } from "node:fs"
import { dirname } from "node:path"
import { AGENTIC_IDES, skillAreaDir, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"

/**
 * The IDEs that are on the machine: the IDEs whose skill folder has a parent.
 *
 * The parent of the skill folder is the folder of the configuration of the IDE; an IDE whose
 * configuration is not there is not on the machine, and it gets no skill.
 */
export function installedIdes(env: NodeJS.ProcessEnv = process.env): AgenticIde[] {
  return AGENTIC_IDES.filter((ide) => existsSync(dirname(skillAreaDir(ide, env))))
}
