import { readTargetRegistry } from "../targets/registry.js"
import { handbookWorkOf } from "../targets/work.js"
import { sessionKey, type ServiceEventRequest, type ServiceIdentificationRequest } from "./protocol.js"
import { identifyWork, type IdentificationOutcome } from "./identification.js"
import type { ModelAccess } from "./model-access.js"

/** Maximum entries kept in a session's rolling digest (prompts + written paths). */
const MAX_DIGEST_ENTRIES = 24

/** Tool names that write or edit files (read-only tools are excluded from handbook scope). */
const WRITE_TOOL_NAMES = new Set([
  "write",
  "edit",
  "patch",
  "apply_patch",
  "write_file",
  "edit_file",
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
  "notebookedit",
])

/** Normalize a writing tool name to the `write` / `edit` prefix expected by `handbookWorkOf`. */
function writingPrefixOf(tool: string | undefined): "write" | "edit" | undefined {
  const name = tool?.trim().toLowerCase()
  if (!name || !WRITE_TOOL_NAMES.has(name)) return undefined
  return name.includes("write") ? "write" : "edit"
}

/**
 * The identification of the work of the sessions of the service.
 *
 * The service owns the identification, so that every program gets the same answer: the
 * deterministic signals decide alone, the model is asked only when they do not decide, and
 * the answer of the model is kept for the session — the same work is never asked twice.
 */
export class IdentificationStore {
  /** The identification of the work of a session — the answer of the model is kept for the session. */
  private readonly identifications = new Map<
    string,
    { workText: string; preferModel: boolean; outcome: IdentificationOutcome }
  >()

  /** Rolling session digest of developer prompts and written/edited paths per `(program, session)`. */
  private readonly digests = new Map<string, string[]>()

  constructor(
    private readonly options: {
      /** The directory the registry of the project handbooks is read from. */
      readonly configDir: string
      /** The model access of the machine — none, when the machine has no model. */
      readonly model?: ModelAccess
    },
  ) {}

  /**
   * The identification of a piece of work of a session.
   *
   * The reading of the request contract travels with the work into the question: the work of
   * the agent and the contract it works under belong together.
   */
  async identify(
    request: ServiceIdentificationRequest,
    contractSummary?: string,
  ): Promise<IdentificationOutcome> {
    const key = sessionKey(request)
    const preferModel = request.preferModel === true
    const cached = this.identifications.get(key)
    if (cached && cached.workText === request.workText && cached.preferModel === preferModel) {
      return cached.outcome
    }

    const configDir = this.options.configDir
    const registry = readTargetRegistry(configDir)
    if (!registry) {
      const outcome: IdentificationOutcome = {
        ok: false,
        error: {
          kind: "no-registry",
          message: `the registry of the project handbooks is not in "${configDir}", so the work cannot be identified`,
        },
      }
      this.identifications.set(key, { workText: request.workText, preferModel, outcome })
      return outcome
    }

    const outcome = await identifyWork(
      {
        workText: request.workText,
        ...(request.paths ? { paths: request.paths } : {}),
        ...(request.repo ? { repo: request.repo } : {}),
        ...(request.cwd ? { cwd: request.cwd } : {}),
        ...(contractSummary ? { contractSummary } : {}),
        ...(preferModel ? { preferModel: true } : {}),
      },
      {
        registry,
        configDir,
        ...(this.options.model ? { model: this.options.model } : {}),
      },
    )
    this.identifications.set(key, { workText: request.workText, preferModel, outcome })
    return outcome
  }

  /**
   * The identification of the work of the moments of a session.
   *
   * Accumulates developer prompts and written/edited file paths (excluding read-only tool
   * paths) in a rolling session digest matching `handbookWorkOf`, and asks the model only
   * on prompt moments — tool events update the digest without calling the model.
   */
  async identifyForMoments(
    request: ServiceEventRequest,
    contractSummary?: string,
  ): Promise<IdentificationOutcome | undefined> {
    const key = sessionKey(request)
    if (request.moments.includes("session-deleted")) {
      this.digests.delete(key)
      this.identifications.delete(key)
      return undefined
    }

    const facts = request.overrides ?? {}
    const writePrefix = writingPrefixOf(facts.tool)
    const touchedPath = facts.path?.trim() ?? ""
    if (
      writePrefix &&
      touchedPath &&
      (request.moments.includes("pre-tool") || request.moments.includes("post-tool"))
    ) {
      this.recordDigestEntry(key, `${writePrefix}: ${touchedPath}`)
    }

    const prompt = facts.prompt?.trim() ?? ""
    if (!prompt) return undefined
    if (!request.moments.includes("prompt")) return undefined

    this.recordDigestEntry(key, `user: ${prompt}`)
    const entries = this.digests.get(key) ?? []
    const work = handbookWorkOf(entries)
    const workText =
      entries.length === 1 && entries[0] === `user: ${prompt}` ? prompt : work.text || prompt
    return await this.identify(
      {
        program: request.program,
        session: request.session,
        workText,
        ...(work.paths.length > 0 ? { paths: work.paths } : {}),
        ...(facts.repo ? { repo: facts.repo } : {}),
        ...(facts.cwd ? { cwd: facts.cwd } : {}),
      },
      contractSummary,
    )
  }

  /** Forget all cached identifications and rolling digest entries for a deleted session. */
  clear(key: string): void {
    this.digests.delete(key)
    this.identifications.delete(key)
  }

  /** Append one entry to the session's rolling digest, avoiding consecutive duplicates. */
  private recordDigestEntry(key: string, entry: string): void {
    const entries = this.digests.get(key) ?? []
    if (entries[entries.length - 1] !== entry) {
      entries.push(entry)
      if (entries.length > MAX_DIGEST_ENTRIES) {
        entries.splice(0, entries.length - MAX_DIGEST_ENTRIES)
      }
      this.digests.set(key, entries)
    }
  }
}
