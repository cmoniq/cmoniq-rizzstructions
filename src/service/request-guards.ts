import type {
  HandoffActionStatus,
  MachineStatePublication,
  ServiceEventRequest,
  ServiceHandoffReport,
  ServiceIdentificationRequest,
  StatePublication,
} from "./protocol.js"

const VALID_HANDOFF_STATUSES = new Set<string>(["emitted", "replaced", "uncarried", "unconfirmed", "failed"])

function isHandoffStatus(value: unknown): value is HandoffActionStatus {
  return typeof value === "string" && VALID_HANDOFF_STATUSES.has(value)
}

/** Is the body of a request a publication of state? */
export function isPublication(value: unknown): value is StatePublication {
  if (!value || typeof value !== "object") return false
  const body = value as Partial<StatePublication>
  return (
    typeof body.program === "string" &&
    typeof body.session === "string" &&
    typeof body.namespace === "string" &&
    body.program !== "" &&
    body.session !== ""
  )
}

/** Is the body of a request a machine-scoped state publication? */
export function isMachinePublication(value: unknown): value is MachineStatePublication {
  if (!value || typeof value !== "object") return false
  const body = value as Partial<MachineStatePublication>
  return (
    typeof body.program === "string" &&
    body.program !== "" &&
    body.scope === "machine" &&
    typeof body.namespace === "string" &&
    body.namespace !== ""
  )
}

/** Is the body of a request a moment of a session? */
export function isEventRequest(value: unknown): value is ServiceEventRequest {
  if (!value || typeof value !== "object") return false
  const body = value as Partial<ServiceEventRequest>
  return (
    typeof body.program === "string" &&
    typeof body.session === "string" &&
    Array.isArray(body.moments) &&
    body.program !== "" &&
    body.session !== ""
  )
}

/** Is the body of a request an identification of a piece of work? */
export function isIdentificationRequest(value: unknown): value is ServiceIdentificationRequest {
  if (!value || typeof value !== "object") return false
  const body = value as Partial<ServiceIdentificationRequest>
  const hasWork = typeof body.workText === "string" && body.workText !== ""
  const hasTool = typeof body.tool === "string" && body.tool !== ""
  return (
    typeof body.program === "string" &&
    typeof body.session === "string" &&
    body.program !== "" &&
    body.session !== "" &&
    (hasWork || hasTool)
  )
}

/** Is the body of a request a valid `POST /handoff` outcome report? */
export function isHandoffReport(value: unknown): value is ServiceHandoffReport {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const body = value as Partial<ServiceHandoffReport>
  if (typeof body.program !== "string" || body.program === "") return false
  if (typeof body.session !== "string" || body.session === "") return false
  if (typeof body.eventId !== "string" || body.eventId === "") return false
  if (typeof body.epoch !== "number" || !Number.isInteger(body.epoch) || body.epoch < 1) return false
  if (body.sayStatus !== undefined && !isHandoffStatus(body.sayStatus)) return false
  if (body.compactionDirectiveStatus !== undefined && !isHandoffStatus(body.compactionDirectiveStatus)) return false
  if (body.withdrawals !== undefined) {
    if (!Array.isArray(body.withdrawals)) return false
    for (const entry of body.withdrawals) {
      if (!entry || typeof entry !== "object") return false
      if (typeof entry.id !== "string" || entry.id === "" || !isHandoffStatus(entry.status)) return false
    }
  }
  return true
}
