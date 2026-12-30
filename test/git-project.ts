import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { devNull, tmpdir } from "node:os"
import { dirname, join } from "node:path"

/** A git repository of a test, without the settings and the hooks of the developer. */

const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@localhost", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@localhost" }

/** A commit of this moment lies before every call of a test. */
const LONG_AGO = "2026-01-05T10:00:00Z"

/** A commit of an imported history. */
export interface ImportedCommit {
  /** The new text of each file, or the commit of a submodule; `null` deletes the file. */
  readonly files: Readonly<Record<string, string | null | { readonly submodule: string }>>
  readonly branch?: string
  /** The branch from which the first commit of a branch starts. */
  readonly from?: string
  readonly merges?: string
}

export class GitProject {
  constructor(readonly dir: string) {}

  static create(files: Readonly<Record<string, string>>, ...options: string[]): GitProject {
    const project = new GitProject(mkdtempSync(join(tmpdir(), "rizz-git-project-")))
    project.git("init", "-q", "-b", "main", ...options)
    for (const [name, text] of Object.entries(files)) project.write(name, text)
    return project
  }

  /** The same repository in a folder of its own: cheaper than building it again. */
  copy(): GitProject {
    const dir = mkdtempSync(join(tmpdir(), "rizz-git-project-"))
    cpSync(this.dir, dir, { recursive: true })
    return new GitProject(dir)
  }

  write(name: string, text: string): void {
    mkdirSync(dirname(join(this.dir, name)), { recursive: true })
    writeFileSync(join(this.dir, name), text, "utf8")
  }

  git(...args: string[]): void {
    this.run(args, {})
  }

  /** Commits every file, now or as if somebody had done it long ago. */
  commit(when: "now" | "long ago" = "now"): void {
    this.git("add", "-A")
    this.run(["commit", "-q", "-m", "a change"], when === "now" ? {} : { GIT_AUTHOR_DATE: LONG_AGO, GIT_COMMITTER_DATE: LONG_AGO })
  }

  /** Writes a whole history into the empty repository, the oldest commit first: a process for each commit would take seconds. */
  importHistory(commits: readonly ImportedCommit[]): void {
    const start = Date.parse(LONG_AGO) / 1000
    const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`
    const stream = commits.map(({ files, branch = "main", from, merges }, index) => [
      `commit refs/heads/${branch}\n`,
      `committer t <t@localhost> ${start + index} +0000\n`,
      data("a change"),
      ...(from ? [`from refs/heads/${from}\n`] : []),
      ...(merges ? [`merge refs/heads/${merges}\n`] : []),
      ...Object.entries(files).map(([name, content]) => {
        if (content === null) return `D ${name}\n`
        return typeof content === "string" ? `M 100644 inline ${name}\n${data(content)}` : `M 160000 ${content.submodule} ${name}\n`
      }),
    ].join(""))
    this.run(["fast-import", "--quiet"], {}, stream.join("\n"))
    this.git("reset", "-q", "--hard")
  }

  /** What git answers; for a test that counts a second time. */
  read(...args: string[]): string {
    return this.run(args, {}).trimEnd()
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true })
  }

  private run(args: readonly string[], dates: Readonly<Record<string, string>>, input = ""): string {
    const env = { ...process.env, ...IDENTITY, ...dates, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" }
    return execFileSync("git", ["-C", this.dir, ...args], { env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] })
  }
}
