/**
 * The native skill file: the `SKILL.md` of an IDE or of a third party that the playbook takes.
 *
 * A native skill is a file with a front matter: its `name` is the id of the skill in the
 * playbook and its `description` says when the procedure applies. The caller gives the path
 * of the file, or the path of the folder that holds it.
 */
import { existsSync, statSync } from "node:fs"
import { basename, join } from "node:path"
import { readSkill } from "../targets/helpers.js"

/** The name of the file a skill lives in. */
const SKILL_FILE_NAME = "SKILL.md"

/** A native skill file, read with its front matter. */
export interface NativeSkill {
  /** The path of the file that was read. */
  readonly path: string
  /** The name of the front matter: the id of the skill in the playbook. */
  readonly name: string
  /** The description of the front matter: when the procedure applies. */
  readonly description: string
  /** The body of the file: everything after the front matter. */
  readonly content: string
}

/** The native skill that was found, or the refusal that says why there is none. */
export type NativeSkillRead =
  | { readonly ok: true; readonly skill: NativeSkill }
  | { readonly ok: false; readonly error: string }

/**
 * The native skill the argument names, or the refusal that says why there is none.
 *
 * The argument is the file itself or the folder that holds it. A word that names neither is the
 * name of a tool, and the command that adopts a tool is the one that reads it.
 */
export function findNativeSkill(argument: string): NativeSkillRead {
  const located = locateSkillFile(argument)
  if (!located.ok) return located
  const parsed = readSkill(located.path)
  if (!parsed) {
    return {
      ok: false,
      error:
        `REFUSED: the skill file could not be read.\n` +
        `  The skill file was: ${located.path}\n` +
        "  The way out: give a skill file that the machine can read.",
    }
  }
  return {
    ok: true,
    skill: {
      path: located.path,
      name: parsed.name.trim(),
      description: parsed.description.trim(),
      content: parsed.content,
    },
  }
}

/** The file the argument names, or the refusal that says why there is none. */
function locateSkillFile(argument: string): { ok: true; path: string } | { ok: false; error: string } {
  if (basename(argument) === SKILL_FILE_NAME) {
    if (!existsSync(argument)) {
      return {
        ok: false,
        error:
          `REFUSED: the skill file does not exist.\n` +
          `  The skill file was: ${argument}\n` +
          "  The way out: give the path of a skill file that exists.",
      }
    }
    return { ok: true, path: argument }
  }
  if (existsSync(argument) && statSync(argument).isDirectory()) {
    const path = join(argument, SKILL_FILE_NAME)
    if (!existsSync(path)) {
      return {
        ok: false,
        error:
          `REFUSED: the folder holds no ${SKILL_FILE_NAME}.\n` +
          `  The folder was: ${argument}\n` +
          `  The way out: give the file itself, or the folder of the skill: rizzstructions adopt <path-to-SKILL.md>.`,
      }
    }
    return { ok: true, path }
  }
  if (argument.includes("/")) {
    return {
      ok: false,
      error:
        `REFUSED: there is no skill file at that path.\n` +
        `  The path was: ${argument}\n` +
        "  The way out: give the path of a skill file, or of the folder that holds it.",
    }
  }
  return {
    ok: false,
    error:
      `REFUSED: that word is not a skill file. This build adopts a native ${SKILL_FILE_NAME}.\n` +
      `  The word was: "${argument}"\n` +
      `  The way out: rizzstructions adopt <path-to-${SKILL_FILE_NAME}>, ` +
      `for example rizzstructions adopt ~/.claude/skills/my-skill/${SKILL_FILE_NAME}. ` +
      `A name of a tool is adopted with "rizzstructions adopt <tool>".`,
  }
}
