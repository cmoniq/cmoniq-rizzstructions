/**
 * The output of a command that a trigger is matched against.
 *
 * A command can print more than a moment may carry: a build, a test run, a landing. Only the
 * tail of it answers the question of a trigger ("what did the landing say?"), so the rest is
 * dropped here. The cap is named, so that a reader of a trigger knows how much of the output
 * a pattern could see.
 */

/** The characters of the output of a command that a trigger is matched against: 64 KiB of text. */
export const MAX_MATCHED_OUTPUT_CHARS = 64 * 1024

/**
 * The tail of the output of a command: the last 64 KiB of it.
 *
 * The empty text is the output of a command that printed nothing: a pattern of the empty text
 * (`^$`) has to match it, and so does the output a host passed nothing for.
 */
export function outputForMatching(output: string): string {
  if (output.length <= MAX_MATCHED_OUTPUT_CHARS) return output
  return output.slice(output.length - MAX_MATCHED_OUTPUT_CHARS)
}
