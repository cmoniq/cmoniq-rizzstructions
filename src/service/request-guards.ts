import type {
  MachineStatePublication,
  ServiceEventRequest,
  ServiceIdentificationRequest,
  StatePublication,
} from "./protocol.js"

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
