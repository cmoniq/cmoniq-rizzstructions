import assert from "node:assert/strict"
import test from "node:test"
import { findOpenSections } from "../src/onboard/find-open-sections.js"

/** The sections of a rule file that still need a quote or a reason (`SRQ-RIZ-101`). */

/** The one section of a file without a heading has no name. */
const WITHOUT_HEADING = undefined

/** Rule files in every form of Markdown that moves a section, each with the sections that hold a text. */
const FILES: Readonly<Record<string, readonly [text: string, sections: readonly (string | undefined)[]]>> = {
  "headings of every level": ["# One\na\n## Two\nb\n###### Six\nc\n", ["One", "Two", "Six"]],
  "a heading without text": ["# Title\n\n## Rules\n\nA rule.\n\n## Only a line\n\n* * *\n\n## Empty\n", ["Rules"]],
  "text before the first heading": ["A rule.\n\n# Title\n\n## Rules\n\nA rule.\n", ["Title", "Rules"]],
  "headings with the same name": ["# API\n\n## Tests\na\n\n# Web\n\n## Tests\nb\n", ["Tests"]],
  "no heading": ["- A rule.\n- Another rule.\n", [WITHOUT_HEADING]],
  "an empty file": ["\n", []],
  "signs around a heading": ["##   Closing \t signs  ##\na\n\n## C#\nb\n", ["Closing signs", "C#"]],
  "a sign without a space": ["#!/bin/sh\n#hashtag\nA rule.\n\n## Rules\na\n", ["Rules"]],
  "other scripts": ["# 贡献指南\n\n提交前运行测试。\n\n## Правила\n\nНе редактируйте файл.\n", ["贡献指南", "Правила"]],
  "Windows line ends and a byte order mark": ["\uFEFF# Rules\r\n\r\nA rule.\r\n\r\nTests\r\n-----\r\n\r\nRun them.\r\n", ["Rules", "Tests"]],

  "a comment of the shell in a code block": ["## Build\n\n```bash\n# install first\nmake\n```\n\n## Test\n\nRun it.\n", ["Build", "Test"]],
  "code blocks in a list": ["## Build\n\n1. ```sh\n   # install\n   ```\n- ~~~\n# no heading\n~~~\n\n   ```\n# no heading\n   ```\n\n## Test\na\n", ["Build", "Test"]],
  "a code block that shows a code block": ["## Docs\n\n````md\n```\n# no heading\n```\n# no heading\n````\n\n## Test\na\n", ["Docs", "Test"]],
  "a code block without an end": ["## Build\n\n```\n# no heading\n\n## no heading\n", ["Build"]],
  "code in a line of text": ["## Build\n\n```make``` builds it.\n\n    # no heading\n\n## Test\na\n", ["Build", "Test"]],

  "comments": ["## Build\nRun make.\n<!--\n## no heading\nAn old rule.\n-->\n\n## Empty\n\n<!-- nothing here yet -->\n\n## Test\na\n", ["Build", "Test"]],
  "a comment without an end": ["## Build\nRun make.\n\n<!-- never closed\n\n## Test\na\n", ["Build", "Test"]],
  "a front matter": ["---\ndescription: Rules of the API\nglobs: api/**\n---\n\n# API\n\n## Errors\na\n", ["Errors"]],
  "a front matter and no heading": ["---\nalwaysApply: true\n---\n- A rule.\n", [WITHOUT_HEADING]],
  "a line at the top that opens no front matter": ["---\n\n# Title\na\n\n---\n\n## Rules\nb\n", ["Title", "Rules"]],

  "underlined headings": ["Contributing\n============\n\nBe kind.\n\nTests\n-----\nRun them.\n", ["Contributing", "Tests"]],
  "lines that underline nothing": [
    "## Rules\n\nA rule.\n\n---\n\n- An item\n---\n\nTwo lines\nof text.\n---\n\n| A | B |\n|---|---|\n| a | b |\n---\n\n> Quoted\n---\n",
    ["Rules"],
  ],
}

test("the text below each heading is a section, in every form of Markdown", () => {
  for (const [form, [text, sections]] of Object.entries(FILES)) assert.deepEqual(findOpenSections(text, [], []), sections, form)
})

test("a section is closed by a reason with the name that the check gives it, and by any line of its text", () => {
  for (const [form, [text, sections]] of Object.entries(FILES)) {
    assert.deepEqual(findOpenSections(text, [], sections), [], form)
    for (const name of sections) assert.deepEqual(findOpenSections(text, [], [name]), sections.filter((other) => other !== name), `${form}: ${name}`)
    // The empty lines among them are no quotes.
    assert.deepEqual(findOpenSections(text, text.split(/\r?\n/), []), [], form)
  }
})

const GUIDE = "# Guide\n\nNever edit `dist/`;\n  run `make dist`.\n\n## Tests\n\nRun `make check`.\n\n## Release\n\nRun `make check`.\nAsk the owner.\n"

test("a quote closes every section in which its words stand", () => {
  for (const [name, quote, open] of [
    ["over a line break", "Never edit `dist/`; run `make dist`.", ["Tests", "Release"]],
    ["in two sections", "Run `make check`.", ["Guide"]],
    ["with its heading", "## Release\n\nRun `make check`.", ["Guide", "Tests"]],
    ["from one section into the next", "run `make dist`.\n\n## Tests", ["Release"]],
    ["in other words", "Never touch `dist/`.", ["Guide", "Tests", "Release"]],
  ] as const) {
    assert.deepEqual(findOpenSections(GUIDE, [quote], []), open, name)
  }
})

test("a reason closes only the section that it names", () => {
  for (const [name, section, open] of [
    ["copied with its signs", " ##  Tests ", ["Guide", "Release"]],
    ["of another file", "Testing", ["Guide", "Tests", "Release"]],
    ["left out", WITHOUT_HEADING, ["Guide", "Tests", "Release"]],
  ] as const) {
    assert.deepEqual(findOpenSections(GUIDE, [], [section]), open, name)
  }
  assert.deepEqual(findOpenSections("A rule.\n", [], ["Rules"]), [WITHOUT_HEADING])
})
