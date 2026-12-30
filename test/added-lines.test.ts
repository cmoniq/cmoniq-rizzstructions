import assert from "node:assert/strict"
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test, { after } from "node:test"
import { readAddedLines, readCheckout } from "../src/service/added-lines.js"
import { GitProject } from "./git-project.js"

/** The lines with a certain text that a call added to a git repository (`SRQ-RIZ-100`), found in real repositories. */

const GATHER = "asyncio.gather("
const CAST = " as any"

/** One file holds the text already. */
const FILES = {
  "src/app.py": "async def run(a, b):\n    await collect(a, b)\n",
  "src/old.py": "def old():\n    await asyncio.gather(x, y)\n",
  "web/a.ts": "const x = y\n",
  ".gitignore": "out/\n",
}
const NEW_LINE = "await asyncio.gather(q)"

/** A repository in which a branch holds a commit of somebody else with the text. */
const template = GitProject.create(FILES)
template.commit("long ago")
template.git("switch", "-q", "-c", "foreign")
template.write("src/foreign.py", "await asyncio.gather(f)\n")
template.commit("long ago")
template.git("switch", "-q", "main")
after(() => template.remove())

interface Case {
  /** What happened before the call. */
  readonly prepare?: (project: GitProject) => void
  readonly call: (project: GitProject) => void
  readonly added: readonly string[]
}

async function addedBy({ prepare, call }: Case, project: GitProject): Promise<readonly string[]> {
  const signal = AbortSignal.timeout(20_000)
  prepare?.(project)
  const before = await readCheckout(project.dir, [GATHER, CAST], signal)
  call(project)
  return readAddedLines(before, signal)
}

function check(name: string, one: Case, create: () => GitProject = () => template.copy()): void {
  test(name, async () => {
    const project = create()
    try {
      assert.deepEqual(await addedBy(one, project), one.added)
    } finally {
      project.remove()
    }
  })
}

/** Somebody else commits the text on the main branch while the call runs, and the call fetches the commit. */
function fetchFreshCommit(project: GitProject): void {
  const other = template.copy()
  try {
    other.write("src/fresh.py", "await asyncio.gather(fresh)\n")
    other.commit()
    project.git("fetch", "-q", other.dir, "main")
  } finally {
    other.remove()
  }
}

const writesNewFile = (project: GitProject) => project.write("src/new.py", `${NEW_LINE}\n`)
const editsApp = (project: GitProject) => project.write("src/app.py", `${FILES["src/app.py"]}${NEW_LINE}\n`)

for (const [name, one] of Object.entries<Case>({
  "a changed file": { call: editsApp, added: [NEW_LINE] },
  "a new file": { call: writesNewFile, added: [NEW_LINE] },
  "a file whose name holds a blank and an umlaut": { call: (project) => project.write("src/ganz neu/Größe.py", `${NEW_LINE}\n`), added: [NEW_LINE] },
  "a new file that is staged at once": {
    call: (project) => {
      writesNewFile(project)
      project.git("add", "-A")
    },
    added: [NEW_LINE],
  },
  "a line that is changed and keeps the text": {
    call: (project) => project.write("src/old.py", "def old():\n    await asyncio.gather(x, y, z)\n"),
    added: ["    await asyncio.gather(x, y, z)"],
  },
  "one more line like one that is there": {
    call: (project) => project.write("src/old.py", `${FILES["src/old.py"]}    await asyncio.gather(x, y)\n`),
    added: ["    await asyncio.gather(x, y)"],
  },
  "a file with changes from before the call": {
    prepare: (project) => project.write("src/app.py", "await asyncio.gather(before)\n"),
    call: (project) => project.write("src/app.py", `await asyncio.gather(before)\n${NEW_LINE}\n`),
    added: [NEW_LINE],
  },
  "a line that looks like the head of a diff": { call: (project) => project.write("src/app.py", "++ asyncio.gather(q)\n"), added: ["++ asyncio.gather(q)"] },
  "lines with two texts": {
    call: (project) => {
      writesNewFile(project)
      project.write("web/a.ts", "const x = y as any\n")
    },
    added: ["const x = y as any", NEW_LINE],
  },
  "a line that is committed in the same call": {
    call: (project) => {
      editsApp(project)
      project.commit()
    },
    added: [NEW_LINE],
  },
  "a line that goes into the last commit": {
    call: (project) => {
      editsApp(project)
      project.git("commit", "-q", "-a", "--amend", "--no-edit")
    },
    added: [NEW_LINE],
  },
  "a line that is committed and put on top of a commit that somebody else makes meanwhile": {
    call: (project) => {
      editsApp(project)
      project.commit()
      fetchFreshCommit(project)
      project.git("rebase", "-q", "FETCH_HEAD")
    },
    added: [NEW_LINE],
  },
  "a line of a commit that is copied from another branch": { call: (project) => project.git("cherry-pick", "foreign"), added: ["await asyncio.gather(f)"] },
  "a line that is written after foreign commits came in": {
    call: (project) => {
      project.git("merge", "-q", "--ff-only", "foreign")
      editsApp(project)
    },
    added: [NEW_LINE],
  },
  "a line that is committed after foreign commits came in": {
    call: (project) => {
      project.git("merge", "-q", "--ff-only", "foreign")
      editsApp(project)
      project.commit()
    },
    added: [NEW_LINE],
  },
})) check(`found: ${name}`, one)

for (const [name, one] of Object.entries<Case>({
  "the text goes away": { call: (project) => project.write("src/old.py", "def old():\n    await collect(x, y)\n"), added: [] },
  "another line of the file changes": { call: (project) => project.write("src/old.py", `${FILES["src/old.py"]}z = 1\n`), added: [] },
  "the text has other letters": { call: (project) => project.write("src/app.py", "await Asyncio.Gather(q)\n"), added: [] },
  "a file moves": { call: (project) => renameSync(join(project.dir, "src/old.py"), join(project.dir, "web/old.py")), added: [] },
  "a line is only indented anew": { call: (project) => project.write("src/old.py", "await asyncio.gather(x, y)\n"), added: [] },
  "the name of a changed file holds the text": {
    prepare: (project) => {
      project.write("web/z as any.ts", "const z = 1\n")
      project.commit()
    },
    call: (project) => {
      project.write("web/a.ts", "const x = 1\n")
      project.write("web/z as any.ts", "const z = 2\n")
    },
    added: [],
  },
  "git ignores the file": { call: (project) => project.write("out/a.py", `${NEW_LINE}\n`), added: [] },
  "the text stands in a commit message": { call: (project) => project.git("commit", "-q", "--allow-empty", "-m", `Remove ${GATHER}`), added: [] },
  "a file from before the call is staged": { prepare: writesNewFile, call: (project) => project.git("add", "-A"), added: [] },
  "a change from before the call is committed": { prepare: editsApp, call: (project) => project.commit(), added: [] },
  "a change from before the call is thrown away": { prepare: editsApp, call: (project) => project.git("checkout", "-q", "--", "."), added: [] },
  "the last commit is opened again": {
    prepare: (project) => {
      editsApp(project)
      project.commit()
    },
    call: (project) => project.git("reset", "-q", "--soft", "HEAD~1"),
    added: [],
  },
  "the last commit gets another message": {
    prepare: (project) => {
      editsApp(project)
      project.commit()
    },
    call: (project) => project.git("commit", "-q", "--amend", "-m", "another message"),
    added: [],
  },
  "the branch moves on to foreign commits": { call: (project) => project.git("merge", "-q", "--ff-only", "foreign"), added: [] },
  "the branch moves on to a commit that somebody else makes meanwhile": {
    call: (project) => {
      fetchFreshCommit(project)
      project.git("merge", "-q", "--ff-only", "FETCH_HEAD")
    },
    added: [],
  },
  "own commits are put on top of a commit that somebody else makes meanwhile": {
    prepare: (project) => {
      editsApp(project)
      project.commit()
    },
    call: (project) => {
      fetchFreshCommit(project)
      project.git("rebase", "-q", "FETCH_HEAD")
    },
    added: [],
  },
  "foreign commits are merged": {
    prepare: (project) => {
      project.write("web/b.ts", "const b = 1\n")
      project.commit()
    },
    call: (project) => project.git("merge", "-q", "--no-edit", "foreign"),
    added: [],
  },
  "own commits are put on top of foreign ones": {
    prepare: (project) => {
      editsApp(project)
      project.commit()
    },
    call: (project) => project.git("rebase", "-q", "foreign"),
    added: [],
  },
  "another branch is checked out and put on top of the main branch": {
    prepare: (project) => {
      project.write("web/b.ts", "const b = 1\n")
      project.commit()
    },
    call: (project) => {
      project.git("switch", "-q", "foreign")
      project.git("rebase", "-q", "main")
    },
    added: [],
  },
  "another branch is checked out": { call: (project) => project.git("switch", "-q", "foreign"), added: [] },
  "the new file holds more than a megabyte": { call: (project) => project.write("data.txt", `${NEW_LINE}\n${"x".repeat(1_000_000)}`), added: [] },
})) check(`not found: ${name}`, one)

test("not found: a link to a file with the text", { skip: process.platform === "win32" }, async () => {
  const project = template.copy()
  try {
    const call = () => symlinkSync(join(project.dir, "src/old.py"), join(project.dir, "src/link.py"))
    assert.deepEqual(await addedBy({ call, added: [] }, project), [])
  } finally {
    project.remove()
  }
})

for (const format of ["sha1", "sha256"]) {
  const newRepository = () => GitProject.create({ "src/old.py": FILES["src/old.py"] }, `--object-format=${format}`)
  check(`found: a new file before the first commit (${format})`, { call: writesNewFile, added: [NEW_LINE] }, newRepository)
  check(
    `found: a new file in the first commit (${format})`,
    {
      call: (project) => {
        writesNewFile(project)
        project.commit()
      },
      added: [NEW_LINE],
    },
    newRepository,
  )
}

test("found: a line in a linked worktree", async () => {
  const project = template.copy()
  const tree = new GitProject(join(project.dir, "out/tree"))
  try {
    project.git("worktree", "add", "-q", tree.dir, "foreign")
    assert.deepEqual(await addedBy({ call: editsApp, added: [] }, tree), [NEW_LINE])
    assert.deepEqual(await addedBy({ call: () => writesNewFile(tree), added: [] }, project), [], "the main checkout ignores the folder")
  } finally {
    project.remove()
  }
})

test("the settings of the developer for a diff change nothing", async () => {
  const project = template.copy()
  try {
    for (const [name, value] of [
      ["color.ui", "always"],
      ["core.quotePath", "true"],
      ["diff.noprefix", "true"],
      ["diff.context", "5"],
      ["diff.interHunkContext", "9"],
      ["diff.external", "false"],
      ["diff.renames", "copies"],
      ["log.showSignature", "true"],
    ] as const) project.git("config", name, value)
    const call = () => {
      project.write("src/copy.py", FILES["src/old.py"])
      project.write("src/old.py", `${FILES["src/old.py"]}${NEW_LINE}\n`)
      project.commit()
    }
    assert.deepEqual(await addedBy({ call, added: [] }, project), ["    await asyncio.gather(x, y)", NEW_LINE])
  } finally {
    project.remove()
  }
})

test("every new line counts in a repository without a reflog, because nobody can say who made the commits", async () => {
  const project = template.copy()
  try {
    project.git("config", "core.logAllRefUpdates", "false")
    rmSync(join(project.dir, ".git/logs"), { recursive: true })
    assert.deepEqual(await addedBy({ call: () => project.git("merge", "-q", "--ff-only", "foreign"), added: [] }, project), ["await asyncio.gather(f)"])
  } finally {
    project.remove()
  }
})

test("a git that runs for another repository does not lead the comparison there", async () => {
  const project = template.copy()
  const other = template.copy()
  const names = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] as const
  const saved = names.map((name) => process.env[name])
  try {
    // Git sets these for the hooks it runs, and a service that a hook starts inherits them.
    process.env.GIT_DIR = join(other.dir, ".git")
    process.env.GIT_WORK_TREE = other.dir
    process.env.GIT_INDEX_FILE = join(other.dir, ".git/index")
    const call = () => writeFileSync(join(project.dir, "src/app.py"), `${NEW_LINE}\n`)
    assert.deepEqual(await addedBy({ call, added: [] }, project), [NEW_LINE])
  } finally {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
    project.remove()
    other.remove()
  }
})

test("a folder that only looks like a repository is an error with the words of git", async () => {
  const project = new GitProject(join(template.dir, "..", `${template.dir}-broken`))
  try {
    mkdirSync(join(project.dir, ".git"), { recursive: true })
    await assert.rejects(readCheckout(project.dir, [GATHER], AbortSignal.timeout(20_000)), /not a git repository/)
  } finally {
    project.remove()
  }
})
