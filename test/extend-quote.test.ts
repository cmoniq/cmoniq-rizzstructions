import assert from "node:assert/strict"
import test from "node:test"
import { extendQuote } from "../src/onboard/extend-quote.js"
import { toOneLine } from "../src/onboard/to-one-line.js"

/** What a quote becomes: the whole sentences and table rows in which it begins and ends (`SRQ-RIZ-105`). */

/** A rule file, a quote from it, and the text that the project handbook holds afterwards. */
interface QuoteCase {
  readonly file: string
  readonly quote: string
  readonly stored: string
}

function assertStored({ file, quote, stored }: QuoteCase): void {
  const extended = extendQuote(file, quote)
  assert.equal(extended, stored)
  // What holds for every quote of the file, whatever the sentence is.
  assert.ok(extended.includes(quote), "the quote stands in the stored text as it was received")
  assert.ok(toOneLine(file).includes(toOneLine(extended)), "the check of the onboarding finds the stored text in the file")
  assert.equal(extendQuote(file, extended), extended, "the stored text is whole")
}

const SENTENCES: Record<string, QuoteCase> = {
  "a condition in the line before": {
    file: "Open an issue first. Without an accepted issue, your\nPR will be closed automatically. Do not open it. Ask instead.",
    quote: "PR will be closed automatically. Do not open it.",
    stored: "Without an accepted issue, your PR will be closed automatically. Do not open it.",
  },
  "the end in the next line": {
    file: "Edit the schema and never the\ngenerated client. Then run `make client`.",
    quote: "never the",
    stored: "Edit the schema and never the generated client.",
  },
  "a sentence over three lines": {
    file: "Ask first. Before a release,\nread the guide on tags\nand ask the team. Then go.",
    quote: "Before a release,",
    stored: "Before a release, read the guide on tags and ask the team.",
  },
  "an indented line": {
    file: "Never edit the\n    generated client. Ask first.",
    quote: "generated client.",
    stored: "Never edit the generated client.",
  },
  "the closing sign alone": {
    file: "Never push to main. Ask first.",
    quote: "Never push to main",
    stored: "Never push to main.",
  },
  "a cut inside of a word": {
    file: "Ask first. Never edit the generated client. Then stop.",
    quote: "gener",
    stored: "Never edit the generated client.",
  },
  "the end of one sentence and the start of the next": {
    file: "The tests run first. Then the linter runs. Then push.",
    quote: "first. Then the linter",
    stored: "The tests run first. Then the linter runs.",
  },
  "a question and an exclamation": {
    file: "Is the branch protected? Never force a push! Ask first.",
    quote: "force",
    stored: "Never force a push!",
  },
  "several signs in a row": {
    file: "Wait... Never force a push...!? ask the team first?! Then go.",
    quote: "force",
    stored: "Never force a push...!?",
  },
  "a line break in the quote": {
    file: "Before a release, ask the\nmaintainers and read the\nguide on tags. Then go.",
    quote: "ask the\nmaintainers",
    stored: "Before a release, ask the\nmaintainers and read the guide on tags.",
  },
  "line ends of Windows": {
    file: "# Rules\r\n\r\nNever edit the\r\ngenerated client. Run it.\r\n",
    quote: "generated client.",
    stored: "Never edit the generated client.",
  },
  "a file that begins with a byte order mark": {
    file: "\uFEFFNever edit the\ngenerated client.",
    quote: "generated client.",
    stored: "Never edit the generated client.",
  },
  "the same sentence at two places": {
    file: "Never push to main. Ask first.\n\n## Release\n\nNever push\nto main. Tag it.",
    quote: "Never push",
    stored: "Never push to main.",
  },
}

const SIGNS_INSIDE: Record<string, QuoteCase> = {
  "an abbreviation": {
    file: "Use a formatter, e.g. Prettier, before a commit. Ask first.",
    quote: "before a commit",
    stored: "Use a formatter, e.g. Prettier, before a commit.",
  },
  "an abbreviation that ends a list": {
    file: "Tests, linters etc. Always run them before a push. Ask first.",
    quote: "before a push",
    stored: "Tests, linters etc. Always run them before a push.",
  },
  "a figure with a number": {
    file: "Draw the flow as in Fig. 3 of the guide. Ask first.",
    quote: "of the guide",
    stored: "Draw the flow as in Fig. 3 of the guide.",
  },
  "the word no at the end of a sentence": {
    file: "The default is no. Ask before you change it. Then go.",
    quote: "before you",
    stored: "Ask before you change it.",
  },
  "file names and version numbers": {
    file: "Edit config.yml and go.mod for v1.2.3 only by hand. Then stop.",
    quote: "only by hand",
    stored: "Edit config.yml and go.mod for v1.2.3 only by hand.",
  },
  "a version number at the end": {
    file: "The build needs Python 3.12. Never use another one. Ask first.",
    quote: "another",
    stored: "Never use another one.",
  },
  "code with a sign and a space": {
    file: "Never run `git add . && git commit` here. Ask first.",
    quote: "here",
    stored: "Never run `git add . && git commit` here.",
  },
  "code at the start of a sentence": {
    file: "Run the tests. `npm run build` comes later. Ask first.",
    quote: "comes later",
    stored: "`npm run build` comes later.",
  },
  "a small letter after a question": {
    file: "Is the branch protected? npm publish is forbidden. Ask first.",
    quote: "is forbidden",
    stored: "npm publish is forbidden.",
  },
  "a small letter after a dot": {
    file: "Stop there. npm publish is forbidden. Ask first.",
    quote: "is forbidden",
    stored: "Stop there. npm publish is forbidden.",
  },
  "bold text, brackets and quotation marks around the sign": {
    file: "**Never push to main.** Open a pull request. (Ask first.) Say “It is done.” Then go.",
    quote: "is done",
    stored: "Say “It is done.”",
  },
  "a bold sentence": {
    file: "**Never push to main.** Open a pull request.",
    quote: "push to main",
    stored: "**Never push to main.**",
  },
}

const BLOCKS: Record<string, QuoteCase> = {
  "a list item over two lines": {
    file: "Rules:\n- **No bulk issues.** Do not scan the code\n  for bugs. Ask first.\n- Be kind.",
    quote: "scan the code",
    stored: "Do not scan the code for bugs.",
  },
  "a list item without a closing sign": {
    file: "- never commit `.env` files\n- never push",
    quote: "commit `.env`",
    stored: "never commit `.env` files",
  },
  "a nested item": {
    file: "1. Before a release\n   - run the tests of\n     every package\n   - ask the team\n2. After a release",
    quote: "every package",
    stored: "run the tests of every package",
  },
  "a numbered item after a nested one": {
    file: "1. Before a release\n   - ask the team\n2. After a release, close\n   the milestone",
    quote: "the milestone",
    stored: "After a release, close the milestone",
  },
  "a number that begins a line of a paragraph": {
    file: "Every script of the repository runs with Node\n22. Install nothing else.",
    quote: "Every script",
    stored: "Every script of the repository runs with Node 22. Install nothing else.",
  },
  "a number that begins a line after a numbered list": {
    file: "1. Ask the team\n\nEvery script of the repository runs with Node\n22. Install nothing else.",
    quote: "Every script",
    stored: "Every script of the repository runs with Node 22. Install nothing else.",
  },
  "a task": {
    file: "- [ ] Run the tests before a push\n- [x] Ask the team",
    quote: "Run the tests",
    stored: "Run the tests before a push",
  },
  "two list items": {
    file: "- one rule here\n- second rule there\n- third",
    quote: "rule here\n- second",
    stored: "one rule here\n- second rule there",
  },
  "bullets of a plain text": {
    file: "• Never push to main\n• Never edit a migration\n",
    quote: "Never edit",
    stored: "Never edit a migration",
  },
  "the second paragraph of a list item": {
    file: "- A release needs a tag.\n\n    Only the team may push a tag, and\n    nobody else.\n\nMore.",
    quote: "nobody else",
    stored: "Only the team may push a tag, and nobody else.",
  },
  "a heading": {
    file: "Text before.\n## Never push to main ever\nText after.",
    quote: "push to main",
    stored: "Never push to main ever",
  },
  "an underlined heading": {
    file: "Never push to main ever\n-----------------------\nText after.",
    quote: "push to main",
    stored: "Never push to main ever",
  },
  "a line across the page": {
    file: "Never push to main\n\n***\nAsk the team",
    quote: "Ask",
    stored: "Ask the team",
  },
  "a table": {
    file: "| If you change | Run |\n|---|:---|\n| `api/` | `make api` and `make docs` |\n| `web/` | `make web` |\n",
    quote: "`make api`",
    stored: "| `api/` | `make api` and `make docs` |",
  },
  "a table without signs at its sides": {
    file: "Change | Run\n--- | ---\napi/ | make api. Then make docs\nweb/ | make web\n\nMore.",
    quote: "make api",
    stored: "api/ | make api. Then make docs",
  },
  "a table without the line below its head": {
    file: "| `api/` | `make api`. Then `make docs` |\n| `web/` | `make web` |\n",
    quote: "`make api`",
    stored: "| `api/` | `make api`. Then `make docs` |",
  },
  "a text right below a table": {
    file: "| If you change | Run |\n|---|---|\n| `api/` | `make api` |\nNever push\nto main. Ask first.",
    quote: "to main",
    stored: "Never push to main.",
  },
  "a line of a code block": {
    file: "Run this:\n\n```bash\nmake test ARGS=-x. Now\nmake lint\n```\nThen push.",
    quote: "make test",
    stored: "make test ARGS=-x. Now",
  },
  "a line of a code block in a quotation": {
    file: "> Run this:\n> ```bash\n> make test ARGS=-x\n> make lint\n> ```\n> Then push\n",
    quote: "make test",
    stored: "make test ARGS=-x",
  },
  "a line of indented code": {
    file: "Run this:\n\n    make test ARGS=-x\n    make lint\n\nThen push.",
    quote: "make test",
    stored: "make test ARGS=-x",
  },
  "a line of code that is indented with a tab": {
    file: "Run this:\n\n\tmake test ARGS=-x\n\tmake lint\n\nThen push.",
    quote: "make test",
    stored: "make test ARGS=-x",
  },
  "the second paragraph of a deeply nested item": {
    file: "- Release\n    - Tags\n        - Ask first.\n\n          Only the team may push a tag, and\n          nobody else.\n",
    quote: "nobody else",
    stored: "Only the team may push a tag, and nobody else.",
  },
  "a line of indented code in a list item": {
    file: "1. Before a push\n   - Run the tests:\n\n         make test ARGS=-x\n         make lint\n\n     and read the\n     report.\n",
    quote: "make test",
    stored: "make test ARGS=-x",
  },
  "a paragraph below the indented code of a list item": {
    file: "- Run the tests:\n\n\t\tmake test\n\n  and read the\n  report. Then push.\n",
    quote: "report.",
    stored: "and read the report.",
  },
  "a line of indented code after a list": {
    file: "- Ask the team\n\nRun this:\n\n    make test ARGS=-x\n    make lint\n",
    quote: "make test",
    stored: "make test ARGS=-x",
  },
  "a quotation in a quotation": {
    file: "> The team says:\n> > Never push to main. Ask first.\n",
    quote: "push",
    stored: "Never push to main.",
  },
  "a quotation over two lines": {
    file: "> Ask first. Never push\n> to main. Then go.\n",
    quote: "to main.",
    stored: "Never push > to main.",
  },
  "a sentence at the start of a line of a quotation": {
    file: "> Ask first.\n> Never push to main. Then go.\n",
    quote: "push",
    stored: "Never push to main.",
  },
  "a list in a quotation": {
    file: "> - never push\n> - never edit a migration\n",
    quote: "never edit",
    stored: "never edit a migration",
  },
  "a quotation right after a text": {
    file: "The team says\n> never push to main\n",
    quote: "never push",
    stored: "never push to main",
  },
  "a callout": {
    file: "> [!WARNING]\n> Never push to main. Ask first.\n",
    quote: "push",
    stored: "Never push to main.",
  },
  "a text between tags": {
    file: "<important level=\"high\">\nNever push to main\n<br/>\nAsk the team\n</important>\n",
    quote: "push",
    stored: "Never push to main",
  },
}

const SCRIPTS: Record<string, QuoteCase> = {
  German: {
    file: "Vor jedem Commit, z. B. am 3. März, laufen die Tests bzw. Linter. Danach „Fertig.“ Dann der Push.",
    quote: "laufen",
    stored: "Vor jedem Commit, z. B. am 3. März, laufen die Tests bzw. Linter.",
  },
  Chinese: { file: "提交前必须运行测试。不要直接推送到主分支。先开一个 PR。", quote: "直接推送", stored: "不要直接推送到主分支。" },
  Japanese: {
    file: "コミット前にテストを実行してください。main に「直接。」プッシュしないでください！確認してください。",
    quote: "プッシュ",
    stored: "プッシュしないでください！",
  },
  Korean: {
    file: "커밋 전에 테스트를 실행하세요. 기본 브랜치에 직접 푸시하지 마세요. 먼저 물어보세요.",
    quote: "직접",
    stored: "기본 브랜치에 직접 푸시하지 마세요.",
  },
  Hindi: { file: "कमिट से पहले परीक्षण चलाएँ। main पर सीधे पुश न करें। पहले पूछें।", quote: "सीधे", stored: "main पर सीधे पुश न करें।" },
  Arabic: { file: "شغّل الاختبارات قبل الالتزام. هل دفعت مباشرة؟ لا تدفع إلى الفرع.", quote: "تدفع إلى", stored: "لا تدفع إلى الفرع." },
  Russian: { file: "Перед коммитом запусти тесты. Не пушь в основную ветку. Спроси.", quote: "пушь", stored: "Не пушь в основную ветку." },
}

for (const [group, cases] of Object.entries({ SENTENCES, SIGNS_INSIDE, BLOCKS, SCRIPTS })) {
  for (const [name, quoteCase] of Object.entries(cases)) {
    test(`a cut-off quote grows to the whole text (${group.toLowerCase().replaceAll("_", " ")}): ${name}`, () => assertStored(quoteCase))
  }
}

const KEPT: Record<string, Omit<QuoteCase, "stored">> = {
  "a whole sentence": { file: "Ask first. Never push to main. Then go.", quote: "Never push to main." },
  "several whole sentences": { file: "Ask first. Never push\nto main. Then go. Stop.", quote: "Never push to main. Then go." },
  "a whole sentence with other line breaks than in the file": { file: "Never push\nto main. Ask first.", quote: "Never push to\nmain." },
  "a whole list item with its sign": { file: "- never push to main\n- ask first", quote: "- never push to main" },
  "a whole table row": { file: "| a | b |\n|---|---|\n| `api/` | `make api` |", quote: "| `api/` | `make api` |" },
  "a whole code block": { file: "```bash\nmake test\n\nmake lint\n```", quote: "```bash\nmake test\n\nmake lint\n```" },
  "a text that the file does not hold": { file: "Never push to main.", quote: "Always push" },
  "a text in an empty file": { file: "", quote: "Always push" },
  "no text": { file: "Never push to main.", quote: "" },
  "words of two different sentences": { file: "Never push to main. Never push a tag.", quote: "Never push" },
  "words that are a whole item elsewhere": { file: "Never push to main without a review.\n\n- Never push to main\n", quote: "Never push to main" },
  "the settings at the top of a file": { file: "---\ndescription: rules for the api\nglobs: api/**\n---\nBe kind.", quote: "rules for" },
  "a comment over several lines": { file: "<!--\nnever push\nto main\n-->\nBe kind.", quote: "never push" },
}

for (const [name, { file, quote }] of Object.entries(KEPT)) {
  test(`a quote stays as it was received: ${name}`, () => {
    assert.equal(extendQuote(file, quote), quote)
  })
}

test("a file that keeps a search busy costs no time", () => {
  const began = performance.now()
  assertStored({ file: `Never push${".".repeat(100_000)}x\nto main. Ask.`, quote: "to main", stored: `Never push${".".repeat(100_000)}x to main.` })
  const rules = Array.from({ length: 20_000 }, (_, index) => `Rule ${index} says never.`).join(" ")
  assert.equal(extendQuote(rules, "s"), "s")
  assert.equal(extendQuote(rules, rules.slice("Rule ".length, -" never.".length)), rules)
  // Less than 0.1 seconds on a computer at rest; a search that starts again at every sign takes minutes.
  assert.ok(performance.now() - began < 10_000)
})

test("a quote with signs of a pattern is read literally", () => {
  assertStored({ file: "Write `a.*b` (never `a+b`). Ask.", quote: "`a.*b` (never", stored: "Write `a.*b` (never `a+b`)." })
  assert.equal(extendQuote("Write axxb here.", "a.*b"), "a.*b")
})
