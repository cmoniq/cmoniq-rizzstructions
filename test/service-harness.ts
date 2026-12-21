import assert from "node:assert/strict"
import { join } from "node:path"
import { createOpenCodeProgram, type OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooks,
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type RizzstructionsServiceState,
  type ServiceEventAnswer,
  type ServiceMoment,
} from "../src/index.js"
import { attachDelivery, FakeCatalogue } from "./host-doubles.js"

/** Options for attaching rizzstructions to an OpenCode test host through the interface. */
export interface RizzstructionsProgramOptions {
  readonly configDir: string
  readonly serviceUrl: string
  readonly stateDir?: string
  readonly logDir?: string | null
  readonly publishStatus?: (sessionId: string, service: RizzstructionsServiceState) => void
  readonly publishInjection?: (
    sessionId: string,
    owner: string,
    id: string,
    text: string,
    detail?: string,
    label?: string,
  ) => void
}

/** Attach `createRizzstructionsTool` to a fake OpenCode context via `createOpenCodeProgram`. */
export async function attachRizzstructionsProgram(
  ctx: OpenCodeProgramContext,
  options: RizzstructionsProgramOptions,
): Promise<{ detach(): void; tool: ReturnType<typeof createRizzstructionsTool> }> {
  const tool = createRizzstructionsTool({
    configDir: options.configDir,
    // The program runs on the machine of the test, the one of its service: the registry of the
    // tools of the developer decides nothing in a test.
    env: {
      ...process.env,
      CMONIQ_TOOLS_FILE: join(options.configDir, "cmoniq-tools.json"),
      RIZZSTRUCTIONS_SERVICE_URL: options.serviceUrl,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
      RIZZSTRUCTIONS_STATE_DIR: options.stateDir ?? join(options.configDir, ".rizz-state"),
    },
    ...(options.logDir !== undefined ? { logDir: options.logDir } : {}),
    ...(options.publishStatus ? { publishStatus: options.publishStatus } : {}),
    ...(options.publishInjection ? { publishInjection: options.publishInjection } : {}),
  })
  await createOpenCodeProgram(ctx, { tools: [tool] })
  return { detach: () => {}, tool }
}

/**
 * The service of a test: the state a program publishes and the moments it tells about.
 *
 * The programs of the tests are clients of the service, so the tests need a service that
 * answers: one that runs in the process of the test, on a port of its own.
 */
export interface ServiceHarness {
  /** The url of the service. */
  readonly url: string
  /** The state a program published under a namespace. */
  stateOf<T>(session: string, namespace: string, program?: string): Promise<T | undefined>
  /** Ask the service what is due for a session. */
  ask(
    session: string,
    moments: readonly ServiceMoment[],
    channels?: readonly string[],
  ): Promise<ServiceEventAnswer>
  /** The service lets go of its port. */
  close(): Promise<void>
}

/** Start a service that announces nothing: the test knows its url. */
export async function startServiceHarness(
  configDir: string,
  program = "opencode",
  options: { modelEndpoint?: string } = {},
): Promise<ServiceHarness> {
  const service: RizzstructionsService = await startRizzstructionsService({
    configDir,
    port: 0,
    announce: false,
    // The machine of the test: its own registry of the tools and its own store of the
    // rizzplays. The tools of the developer stay out of the sessions of the tests.
    env: {
      ...process.env,
      CMONIQ_TOOLS_FILE: join(configDir, "cmoniq-tools.json"),
      RIZZSTRUCTIONS_CONFIG_DIR: join(configDir, ".playbook"),
    },
    ...(options.modelEndpoint ? { modelEndpoint: options.modelEndpoint } : {}),
  })
  return {
    url: service.url,
    async stateOf<T>(session: string, namespace: string, of = program): Promise<T | undefined> {
      const res = await fetch(
        `${service.url}/state?program=${encodeURIComponent(of)}&session=${encodeURIComponent(session)}&namespace=${encodeURIComponent(namespace)}`,
      )
      if (!res.ok) return undefined
      const body = (await res.json()) as { ok: boolean; value?: unknown }
      return body.value as T | undefined
    },
    async ask(session: string, moments: readonly ServiceMoment[]): Promise<ServiceEventAnswer> {
      const res = await fetch(`${service.url}/event`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program,
          session,
          moments: [...moments],
          configDir,
        }),
      })
      assert.equal(res.status, 200)
      return (await res.json()) as ServiceEventAnswer
    },
    close: () => service.close(),
  }
}

/**
 * A session of OpenCode with the adapter of the project handbook and the client of the service.
 *
 * The adapter publishes the state of the session, the client asks the service what is due and
 * writes the answer into the session of the host.
 */
export interface SessionHarness {
  /** The hooks of the host, in the order the plugins registered them. */
  readonly hooks: Record<string, ((event: any) => Promise<void> | void)[]>
  /** The entries of the session of the host. */
  readonly entries: Map<string, string>
  /** The transcript of the session: everything the host carries into the model call. */
  readonly transcript: Array<{ type: string; text: string }>
  /** The record of the session, as the badge of the host reads it. */
  readonly status: Map<string, any>
  /** The service the session talks to. */
  readonly service: ServiceHarness
  /** Say something in a session and let the model call happen. */
  say(sessionID: string, text: string): Promise<Array<{ type: string; text: string }>>
  /** Run every hook of a moment of the session, in the order the plugins registered them. */
  run(name: string, event: any): Promise<void>
  /** The plugins let go of the host, and the service lets go of its port. */
  stop(): Promise<void>
}

/** Start a session of OpenCode: the adapter of the project handbook and the client of the service. */
export async function startSessionHarness(options: {
  /** The directory that holds the registry and the rules. */
  configDir: string
  /** The address of the gateway, the process that forwards the identification to quotapus. */
  modelEndpoint?: string
  /** The catalogue of the skills of the host — the double of the host. */
  catalogue?: FakeCatalogue
}): Promise<SessionHarness> {
  const hooks: Record<string, ((event: any) => Promise<void> | void)[]> = {}
  const entries = new Map<string, string>()
  const status = new Map<string, any>()
  const transcript: Array<{ type: string; text: string }> = []

  const ctx = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => {
        transcript.push({ type: "synthetic", text })
      },
      hook(name: string, cb: (event: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (event: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
    },
    ...(options.catalogue ? { skill: options.catalogue.skill } : {}),
  } as unknown as OpenCodeProgramContext

  const service = await startServiceHarness(
    options.configDir,
    "opencode",
    options.modelEndpoint ? { modelEndpoint: options.modelEndpoint } : {},
  )
  const delivery = createProjectHandbooks({
    configDir: options.configDir,
    serviceUrl: service.url,
    logDir: options.configDir,
    publishStatus: (sessionID: string, patch: any) => {
      status.set(sessionID, { ...(status.get(sessionID) ?? {}), ...patch })
    },
    readStatus: (sessionID: string) => status.get(sessionID) ?? {},
  })
  attachDelivery(ctx, delivery)
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: options.configDir,
    serviceUrl: service.url,
    logDir: options.configDir,
  })
  let turn = 0

  return {
    hooks,
    entries,
    transcript,
    status,
    service,
    async say(sessionID, text) {
      // The transcript of the call is what the model reads: the entries before the call
      // belong to the past, the ones of the call are the answer of the service.
      const before = transcript.length
      const messageID = `m${++turn}`
      for (const hook of hooks["session:prompt"] ?? []) {
        await hook({ sessionID, messageID, prompt: { text } })
      }
      return transcript.slice(before)
    },
    async run(name, event) {
      for (const hook of hooks[name] ?? []) await hook(event)
    },
    async stop() {
      client.detach()
          await service.close()
    },
  }
}

/**
 * The texts the transcript of a session carries.
 *
 * Everything that reaches the model of a program travels through the transcript of the
 * session — the rules of a scope, the prompts of the registry, the skills.
 */
export function said(transcript: ReadonlyArray<{ text: string }>): string {
  return transcript.map((part) => part.text).join("\n")
}

/**
 * The texts the service puts into the transcript of the session.
 *
 * Every prompt travels the same way: into the transcript of the session, in the form it speaks.
 */
export function transcriptTextsOf(answer: ServiceEventAnswer, owner?: string): string[] {
  return answer.deliveries
    .filter((delivery) => owner === undefined || delivery.owner === owner)
    .map((delivery) => delivery.text)
}

/** The ids of the skills the service delivered into the transcript of the session. */
export function skillIdsOf(answer: ServiceEventAnswer): string[] {
  return answer.deliveries
    .filter((delivery) => delivery.owner === "skills")
    .map((delivery) => delivery.id)
}
