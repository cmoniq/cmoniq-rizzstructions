import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, symlinkSync } from "node:fs"
import { join, relative } from "node:path"
import test from "node:test"
import { makeOnboardingMachine, readJson, type OnboardingMachine } from "./fixtures/onboarding-machine.js"

/**
 * The way from the installation to the projects: `rizzstructions init` names the next step
 * (`SRQ-RIZ-091`), and `rizzstructions onboard` lists the possible projects of a directory that is
 * none itself (`SRQ-RIZ-092`).
 */

interface ProjectList {
  readonly possibleProjects: readonly { readonly path: string; readonly command: string }[]
}

async function withMachine(body: (machine: OnboardingMachine) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    await body(machine)
  } finally {
    machine.cleanup()
  }
}

test("init --yes names rizzstructions onboard as the next step for each project (WF-RIZ-07)", async () => {
  await withMachine(async (machine) => {
    const preview = await machine.run(["init", "--ide", "none", "--json"])
    assert.equal(preview.status, 1)
    assert.ok(!("nextSteps" in (JSON.parse(preview.stdout) as object)), "a preview has installed nothing")

    const document = await readJson<{ nextSteps: unknown }>(machine, ["init", "--yes", "--ide", "none"])
    assert.deepEqual(document.nextSteps, [{ scope: "project", command: "rizzstructions onboard" }])

    const text = await machine.run(["init", "--yes", "--ide", "none"])
    assert.equal(text.status, 0)
    assert.match(text.stdout, /^next step, once in each project: rizzstructions onboard$/m)
  })
})

test("the next step of init finds a playbook at another place", async () => {
  await withMachine(async (machine) => {
    const place = join(machine.home, "my playbook")
    const { nextSteps } = await readJson<{ nextSteps: { command: string }[] }>(machine, ["init", "--yes", "--ide", "none", "--dir", place])
    assert.equal(nextSteps[0]!.command, `rizzstructions onboard --config '${place}'`)

    machine.put({ "work/tool/go.mod": "module example.com/tool\n" })
    const { possibleProjects } = await readJson<ProjectList>(machine, ["onboard", "--config", place], { cwd: join(machine.home, "work") })
    assert.ok(possibleProjects[0]!.command.endsWith(` --config '${place}'`), possibleProjects[0]!.command)
  })
})

test("onboard lists every possible project up to two levels below a directory that is none itself", async () => {
  await withMachine(async (machine) => {
    const work = join(machine.home, "work")
    machine.put({
      "work/readme.txt": "",
      // The signs: a manifest file of any language, a repository, and the .git file of a linked worktree.
      "work/go-tool/go.mod": "module example.com/tool\n",
      "work/clients/rust-lib/Cargo.toml": "[package]\n",
      "work/clients/site/.git/": "",
      "work/clients/site-fix/.git": "gitdir: ../site/.git/worktrees/site-fix\n",
      // A project inside of a project is one as well.
      "work/shop/pom.xml": "<project/>\n",
      "work/shop/admin/pom.xml": "<project/>\n",
      // None of these shows a project that belongs to the developer, or lies within two levels.
      "work/notes/monday.md": "",
      "work/a/b/c/go.mod": "module example.com/deep\n",
      "work/.cache-of-a-tool/go.mod": "module example.com/hidden\n",
      "work/node_modules/dep/package.json": "{}\n",
      "work/go-tool/dist/package.json": "{}\n",
    })
    const { possibleProjects } = await readJson<ProjectList>(machine, ["onboard", work])
    assert.deepEqual(
      possibleProjects.map((project) => relative(work, project.path)),
      ["clients/rust-lib", "clients/site", "clients/site-fix", "go-tool", "shop", "shop/admin"],
    )

    const text = await machine.run(["onboard"], { cwd: work })
    assert.equal(text.status, 0)
    for (const { command } of possibleProjects) assert.ok(text.stdout.split("\n").includes(command), command)
    assert.match(text.stdout, /has no \.git entry and no manifest file\. Possible projects below it: 6\./)
    assert.ok(!text.stdout.includes("targets set"), "the list stands instead of the guide")
  })
})

test("a listed command runs as it is printed, whatever the folder is called", async () => {
  await withMachine(async (machine) => {
    machine.put({ "work/it's a $HOME `project`/package.json": "{}\n" })
    const { possibleProjects } = await readJson<ProjectList>(machine, ["onboard", join(machine.home, "work")])
    const [project] = possibleProjects
    const words = project!.command.replace("rizzstructions onboard ", "")
    assert.equal(spawnSync("sh", ["-c", `printf %s ${words}`], { encoding: "utf8" }).stdout, project!.path)
  })
})

test("onboard prints the guide where the directory is a project, holds none, or gets an id", async () => {
  await withMachine(async (machine) => {
    machine.put({
      "mono/package.json": '{"name":"mono","workspaces":["packages/*"]}\n',
      "mono/packages/a/package.json": '{"name":"a"}\n',
      "repo/.git/": "",
      "repo/tool/go.mod": "module example.com/tool\n",
      "notes/2026/monday.md": "",
      "nothing-yet/": "",
      "stacks/proxy/go.mod": "module example.com/proxy\n",
    })
    for (const args of [["mono"], ["repo"], ["notes"], ["nothing-yet"], ["stacks", "--id", "stacks"]]) {
      const [name, ...flags] = args
      const answer = await readJson<{ projectId?: string }>(machine, ["onboard", join(machine.home, name!), ...flags])
      assert.ok(!("possibleProjects" in answer), name)
      assert.equal(answer.projectId, name)
    }
  })
})

test("the search follows no link and passes over a folder that it may not read", async () => {
  await withMachine(async (machine) => {
    machine.put({ "work/tool/go.mod": "module example.com/tool\n", "work/locked/tool/go.mod": "module example.com/locked\n" })
    symlinkSync(join(machine.home, "work"), join(machine.home, "work", "again"))
    chmodSync(join(machine.home, "work", "locked"), 0)
    try {
      const { possibleProjects } = await readJson<ProjectList>(machine, ["onboard", join(machine.home, "work")])
      const names = possibleProjects.map((project) => relative(machine.home, project.path))
      // The administrator of a computer reads every folder.
      assert.deepEqual(names, process.getuid?.() === 0 ? ["work/locked/tool", "work/tool"] : ["work/tool"])
    } finally {
      chmodSync(join(machine.home, "work", "locked"), 0o700)
    }
  })
})
