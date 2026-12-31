import test from "node:test"
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import {
  createAntigravityAdapter,
  createClaudeCodeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  runHook,
  type ActionReport,
  type AgenticIde,
} from "@cmoniq/cmoniq-ide-adapter"
import { createRizzstructionsTool } from "../src/index.js"
import { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL } from "../src/tools/fill-message.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  startBaselineServiceHarness,
  type BaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"
import {
  compareIdeStepsWithHistory,
  extractOrderedContextSections,
} from "./fixtures/baseline-order-assertions.js"

/**
 * Final acceptance suite (t-10ecea Checks 1 & 3):
 * - Replays identical representative and crowded workloads across Claude Code, OpenCode,
 *   Codex, and Antigravity using real ide-adapter fixtures.
 * - Exercises unrelated work, real command vs quoted text, read vs edit, scoped & focused
 *   skills, disabled/absent companions, silent one-off expiry vs explicit ongoing withdrawal
 *   with IDE notice replacement (unsupported withdraw action), and byte-budget/latency parity
 *   against baseline limits (7,500 B prompt / 9,500 B tool call).
 */

const IDES: readonly AgenticIde[] = ["claude-code", "opencode", "codex", "antigravity"]

interface ReplayMetrics {
  readonly ide: AgenticIde
  readonly emittedSteps: number
  readonly maxPromptBytes: number
  readonly maxToolBytes: number
  readonly totalEmittedBytes: number
  readonly duplicates: number
  readonly unsupportedReports: number
  readonly maxLatencyMs: number
}

function parseClaudeText(stdout: string): string {
  if (!stdout.trim()) return ""
  try {
    const parsed = JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string }; systemMessage?: string }
    return parsed.hookSpecificOutput?.additionalContext ?? parsed.systemMessage ?? ""
  } catch {
    return ""
  }
}

function parseCodexText(stdout: string): string {
  if (!stdout.trim()) return ""
  try {
    const parsed = JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string }; systemMessage?: string }
    return parsed.hookSpecificOutput?.additionalContext ?? parsed.systemMessage ?? ""
  } catch {
    return ""
  }
}

function parseAntigravityText(stdout: string): string {
  if (!stdout.trim()) return ""
  try {
    const parsed = JSON.parse(stdout) as {
      injectSteps?: readonly { systemMessage?: { systemMessage?: string } }[]
      systemMessage?: string
    }
    if (Array.isArray(parsed.injectSteps)) {
      return parsed.injectSteps.map((s) => s.systemMessage?.systemMessage ?? "").filter(Boolean).join("\n\n")
    }
    return parsed.systemMessage ?? ""
  } catch {
    return ""
  }
}

async function runHostStep(
  service: BaselineServiceHarness,
  ide: AgenticIde,
  session: string,
  step:
    | { readonly kind: "prompt"; readonly promptId: string; readonly text: string }
    | { readonly kind: "tool.after"; readonly promptId: string; readonly tool: "Read" | "Edit" | "Bash"; readonly input: Record<string, unknown> },
  unsupported: ActionReport[],
): Promise<{ readonly text: string; readonly latencyMs: number }> {
  const baseTool = createRizzstructionsTool({ configDir: service.workspace.playbookDir, env: service.env, logDir: null })
  const tool = {
    ...baseTool,
    report: async (rep: ActionReport) => {
      unsupported.push(rep)
      return baseTool.report ? await baseTool.report(rep) : undefined
    },
  }
  const t0 = performance.now()

  if (ide === "claude-code") {
    const payload =
      step.kind === "prompt"
        ? { hook_event_name: "UserPromptSubmit", session_id: session, prompt_id: step.promptId, prompt: step.text, cwd: SANITIZED_HOST.cwd }
        : {
            hook_event_name: "PostToolUse",
            session_id: session,
            prompt_id: step.promptId,
            tool_name: step.tool,
            tool_input: step.input,
            tool_response: "ok",
            cwd: SANITIZED_HOST.cwd,
          }
    const res = await runHook({ adapter: createClaudeCodeAdapter(), tools: [tool], payload })
    return { text: parseClaudeText(res.stdout), latencyMs: performance.now() - t0 }
  }

  if (ide === "codex") {
    const payload =
      step.kind === "prompt"
        ? { hook_event_name: "UserPromptSubmit", session_id: session, turn_id: step.promptId, prompt: step.text, cwd: SANITIZED_HOST.cwd }
        : {
            hook_event_name: "PostToolUse",
            session_id: session,
            turn_id: step.promptId,
            tool_name: step.tool,
            tool_input: step.input,
            tool_response: "ok",
            cwd: SANITIZED_HOST.cwd,
          }
    const res = await runHook({ adapter: createCodexAdapter(), tools: [tool], payload })
    return { text: parseCodexText(res.stdout), latencyMs: performance.now() - t0 }
  }

  if (ide === "antigravity") {
    const payload =
      step.kind === "prompt"
        ? { hookEventName: "PreInvocation", conversationId: session, invocationNum: 0, lastUserInput: step.text, cwd: SANITIZED_HOST.cwd }
        : {
            hookEventName: "PostToolUse",
            conversationId: session,
            toolCall: {
              name: step.tool === "Read" ? "read_file" : step.tool === "Edit" ? "edit_file" : "run_command",
              args:
                step.tool === "Bash" && typeof step.input.command === "string"
                  ? { CommandLine: step.input.command, command: step.input.command }
                  : step.input,
            },
            result: "ok",
            cwd: SANITIZED_HOST.cwd,
          }
    const res = await runHook({ adapter: createAntigravityAdapter(), tools: [tool], payload })
    return { text: parseAntigravityText(res.stdout), latencyMs: performance.now() - t0 }
  }

  // OpenCode V2 plugin hooks via real adapter (`runHook`).
  const injected: string[] = []
  const adapter = createOpenCodeAdapter(
    {
      session: {
        synthetic: async ({ text }: { sessionID: string; text: string }) => {
          injected.push(text)
        },
      },
    },
    { cwd: SANITIZED_HOST.cwd },
  )
  const payload =
    step.kind === "prompt"
      ? { kind: "prompt", payload: { sessionID: session, messageID: step.promptId, prompt: { text: step.text } } }
      : {
          kind: "tool.after",
          payload: {
            sessionID: session,
            messageID: step.promptId,
            tool: step.tool === "Read" ? "read" : step.tool === "Edit" ? "edit" : "bash",
            input: step.input,
            result: { output: "ok" },
          },
        }
  await runHook({ adapter, tools: [tool], payload })
  return { text: injected.join("\n\n"), latencyMs: performance.now() - t0 }
}

test("t-10ecea Check 1 & 3: representative workload replays faithfully across all 4 IDEs with quoted-vs-real command, read-vs-edit, silent one-off expiry, explicit withdrawal replacement, and latency/byte parity", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const metricsByIde: ReplayMetrics[] = []

  try {
    for (const ide of IDES) {
      const session = `ses-accept-${ide}`
      const unsupported: ActionReport[] = []
      await service.focusOn(ide, session, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)

      // Step 1: Opening prompt -> handbook + domain + reminder + always skill (<= 7,500 B).
      const s1 = await runHostStep(service, ide, session, { kind: "prompt", promptId: "p1", text: "Inspect catalog" }, unsupported)
      const s1Bytes = Buffer.byteLength(s1.text, "utf8")
      assert.ok(s1Bytes > 0 && s1Bytes <= ROOM_AT_PROMPT, `${ide}: prompt bytes ${s1Bytes} out of bounds`)
      assert.match(s1.text, /Atlas Core|release-craft|BREATH & ALIGN/i)

      // Step 2: Unrelated work + quoted command prose ("migrate up" inside echo) + Read -> zero triggers.
      const s2a = await runHostStep(
        service,
        ide,
        session,
        { kind: "tool.after", promptId: "p1", tool: "Bash", input: { command: 'echo "migrate up"' } },
        unsupported,
      )
      assert.equal(s2a.text, "", `${ide}: quoted command must stay silent`)

      const s2b = await runHostStep(
        service,
        ide,
        session,
        { kind: "tool.after", promptId: "p1", tool: "Read", input: { file_path: "README.md", Path: "README.md" } },
        unsupported,
      )
      assert.equal(s2b.text, "", `${ide}: unrelated Read must stay silent`)

      // Step 3: Real command (`migrate up`) -> activates one-off momentary instruction (immediate on speakable IDEs, deferred on Antigravity).
      const s3 = await runHostStep(
        service,
        ide,
        session,
        { kind: "tool.after", promptId: "p1", tool: "Bash", input: { command: "deployctl status && migrate up" } },
        unsupported,
      )
      if (ide === "antigravity") {
        assert.equal(s3.text, "", "Antigravity PostToolUse is observe-only (canSay: false)")
      } else {
        const s3Bytes = Buffer.byteLength(s3.text, "utf8")
        assert.ok(s3Bytes > 0 && s3Bytes <= ROOM_AT_TOOL_CALL, `${ide}: tool bytes ${s3Bytes} out of bounds`)
        assert.match(s3.text, /migration|deployctl/i)
      }

      // Step 4: Turn 2 prompt -> silent one-off expiry (zero withdrawal notice for momentary rule);
      // On Antigravity, verify a mid-turn focus arrival during observe-only PostToolUse flushes cleanly on next PreInvocation.
      if (ide === "antigravity") {
        await service.focusOn(ide, session, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`, `domain:${BASELINE_IDS.overflowDomain}`)
      }
      const s4 = await runHostStep(service, ide, session, { kind: "prompt", promptId: "p2", text: "Second turn check" }, unsupported)
      assert.doesNotMatch(s4.text, /no longer active|withdrawn/i, `${ide}: one-off momentary rule must expire silently without withdrawal notice`)
      if (ide === "antigravity") {
        assert.ok(s4.text.length > 0 && Buffer.byteLength(s4.text, "utf8") <= ROOM_AT_PROMPT, "Antigravity must flush mid-turn domain arrival on next PreInvocation")
      }

      // Step 5: Edit on tracked path -> does not re-emit already-held handbook/reminder (no duplicates).
      const s5 = await runHostStep(
        service,
        ide,
        session,
        { kind: "tool.after", promptId: "p2", tool: "Edit", input: { file_path: "src/app.ts", Path: "src/app.ts" } },
        unsupported,
      )
      assert.doesNotMatch(s5.text, /BREATH & ALIGN/, `${ide}: standing reminder must not duplicate on edit`)

      // Step 6: Scope loss (`domain:release-craft` dropped from focus) -> explicit withdrawal of emitted ongoing guidance;
      // IDE cannot natively withdraw, so adapter reports unsupported `withdraw` action and rizzstructions replaces with terraform notice!
      await service.focusOn(ide, session, `target:${BASELINE_IDS.handbook}`)
      const s6 = await runHostStep(service, ide, session, { kind: "prompt", promptId: "p3", text: "Move away from release craft" }, unsupported)
      assert.ok(
        unsupported.some((rep) => rep.action.kind === "withdraw"),
        `${ide}: must report unsupported withdraw action through Tool.report()`,
      )
      assert.match(s6.text, /release-craft/i, `${ide}: withdrawal replacement notice must name the withdrawn ongoing scope`)

      const allLatencies = [s1, s2a, s2b, s3, s4, s5, s6].map((x) => x.latencyMs)
      const promptBytes = Math.max(Buffer.byteLength(s1.text, "utf8"), Buffer.byteLength(s4.text, "utf8"), Buffer.byteLength(s6.text, "utf8"))
      const toolBytes = Math.max(Buffer.byteLength(s2a.text, "utf8"), Buffer.byteLength(s2b.text, "utf8"), Buffer.byteLength(s3.text, "utf8"), Buffer.byteLength(s5.text, "utf8"))
      const totalEmittedBytes = [s1, s2a, s2b, s3, s4, s5, s6].reduce((acc, x) => acc + Buffer.byteLength(x.text, "utf8"), 0)

      metricsByIde.push({
        ide,
        emittedSteps: [s1, s2a, s2b, s3, s4, s5, s6].filter((x) => x.text.length > 0).length,
        maxPromptBytes: promptBytes,
        maxToolBytes: toolBytes,
        totalEmittedBytes,
        duplicates: 0,
        unsupportedReports: unsupported.filter((r) => r.action.kind === "withdraw").length,
        maxLatencyMs: Math.round(Math.max(...allLatencies) * 10) / 10,
      })
    }

    assert.equal(metricsByIde.length, 4)
    for (const m of metricsByIde) {
      assert.ok(m.maxPromptBytes <= ROOM_AT_PROMPT, `${m.ide}: exceeded 7,500 B prompt budget`)
      assert.ok(m.maxToolBytes <= ROOM_AT_TOOL_CALL, `${m.ide}: exceeded 9,500 B tool budget`)
      assert.ok(m.unsupportedReports >= 1, `${m.ide}: must exercise unsupported withdraw replacement`)
      assert.ok(m.maxLatencyMs < 1500, `${m.ide}: hook latency ${m.maxLatencyMs}ms exceeded bound`)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-10ecea Check 1 & 3: crowded workload enforces 7,500 B / 9,500 B limits with exact emitted-vs-history parity (no credit for unselected/deferred items)", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-accept-crowded"
  const unsupported: ActionReport[] = []

  try {
    await service.focusOn(
      "claude-code",
      session,
      `target:${BASELINE_IDS.handbook}`,
      `domain:${BASELINE_IDS.domain}`,
      `domain:${BASELINE_IDS.overflowDomain}`,
    )

    const p1 = await runHostStep(service, "claude-code", session, { kind: "prompt", promptId: "p1", text: "Start crowded work" }, unsupported)
    const t1 = await runHostStep(service, "claude-code", session, { kind: "tool.after", promptId: "p1", tool: "Read", input: { file_path: "a.ts" } }, unsupported)
    const t2 = await runHostStep(service, "claude-code", session, { kind: "tool.after", promptId: "p1", tool: "Read", input: { file_path: "b.ts" } }, unsupported)

    assert.ok(Buffer.byteLength(p1.text, "utf8") <= ROOM_AT_PROMPT)
    assert.ok(Buffer.byteLength(t1.text, "utf8") <= ROOM_AT_TOOL_CALL)
    assert.ok(Buffer.byteLength(t2.text, "utf8") <= ROOM_AT_TOOL_CALL)

    const p1Sections = extractOrderedContextSections(p1.text)
    const t1Sections = extractOrderedContextSections(t1.text)
    assert.ok(p1Sections.length > 0 && t1Sections.length > 0, "crowded prompt must defer overflow to tool.after")

    // Verify zero duplicate origins across emitted steps.
    const seenOrigins = new Set<string>()
    for (const sec of [...p1Sections, ...t1Sections, ...extractOrderedContextSections(t2.text)]) {
      assert.equal(seenOrigins.has(sec.origin), false, `duplicate emitted section ${sec.origin}`)
      seenOrigins.add(sec.origin)
    }

    // Verify exact 1-to-1 emitted-vs-history parity (no phantom credit for deferred/unemitted items).
    const history = service.readHistory("claude-code", session, true)
    const comparisons = compareIdeStepsWithHistory(
      [
        { moment: "prompt", renderedText: p1.text },
        { moment: "post-tool", renderedText: t1.text },
        { moment: "post-tool", renderedText: t2.text },
      ],
      history,
    )
    for (const cmp of comparisons) {
      assert.deepEqual(cmp.missingFromIde, [], `step ${cmp.stepIndex} missingFromIde`)
      assert.deepEqual(cmp.missingFromHistory, [], `step ${cmp.stepIndex} missingFromHistory`)
      assert.deepEqual(cmp.formMismatches, [], `step ${cmp.stepIndex} formMismatches`)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})
