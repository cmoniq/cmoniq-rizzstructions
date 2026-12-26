import test from "node:test"
import assert from "node:assert/strict"
import { RizzstructionsEngine, type DeliverySink } from "../src/index.js"

function transcriptSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return {
    texts,
    sink: { pushTranscript: (text) => void texts.push(text) },
  }
}

test("until: 'step-end' fires only on matching steps and stays quiet on unrelated tool calls in the same turn", async () => {
  const engine = new RizzstructionsEngine()
  engine.register({
    id: "worktree-guard",
    owner: "test",
    label: "worktree guard",
    on: "tool.before",
    priority: "high",
    trigger: {
      when: { commandMatches: "git worktree (list|add)" },
      followUpAction: "Use rattorney worktree.",
    },
    until: "step-end",
    forms: { full: "FULL WORKTREE GUARD", brief: "BRIEF", nudge: "NUDGE" },
  })
  const { sink, texts } = transcriptSink()
  engine.noteUserPrompt("s1")

  // 1. Matching command triggers and delivers full form.
  await engine.evaluate("s1", "tool.before", { tool: "shell", command: "git worktree list" }, sink)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /FULL WORKTREE GUARD/)

  // 2. Unrelated tool calls in the same turn stay completely silent.
  await engine.evaluate("s1", "tool.before", { tool: "read_file", path: "README.md" }, sink)
  await engine.evaluate("s1", "tool.before", { tool: "shell", command: "ls -la" }, sink)
  assert.equal(texts.length, 1)

  // 3. Another matching command in the same message brings nothing: the agent has just read the text.
  const secondMatch = { tool: "shell", command: "git worktree add ../wt feat" }
  await engine.evaluate("s1", "tool.before", secondMatch, sink)
  assert.equal(texts.length, 1)

  // 4. With the next message, a match brings the nudge form, once.
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "tool.before", secondMatch, sink)
  await engine.evaluate("s1", "tool.before", secondMatch, sink)
  assert.equal(texts.length, 2)
  assert.equal(texts[1], "NUDGE")
})
