import assert from "node:assert/strict"
import { join } from "node:path"
import test from "node:test"
import { readShellCommands } from "../src/onboard/read-shell-commands.js"
import { makeOnboardingMachine, readJson } from "./fixtures/onboarding-machine.js"

/** Which lines of a CI script the guide lists as commands of the project (`SRQ-RIZ-088`). */

const SCRIPTS: readonly (readonly [name: string, script: string, commands: readonly string[]])[] = [
  ["plain commands", "npm ci\r\nnpm test\r\nnpm test\r\n", ["npm ci", "npm test"]],
  ["a line that goes on below", "cargo test \\\n  --workspace \\\n  # only the fast ones\n  --lib\n", ["cargo test --workspace --lib"]],
  ["an operator at the end of a line", "[[ \"$X\" = 1 ]] ||\n  npm publish\npnpm list --json |\n  jq -r '.[]'", ['[[ "$X" = 1 ]] || npm publish', "pnpm list --json | jq -r '.[]'"]],
  ["words that only steer", "set -euo pipefail\nVERSION=1\nexport CI=1\ncd site\necho done\nexit 1\n# npm publish", []],
  ["conditions and loops", "if git diff --quiet; then\n  make lint\nelse\n  make check\nfi\nwhile read -r line; do\n  echo \"$line\"\ndone < <(git diff --name-only)", ["make lint", "make check"]],
  ["a block with a target", '{\n  echo a\n  echo b\n} >> "$GITHUB_OUTPUT"\n(cd website && yarn build)', ["(cd website && yarn build)"]],
  ["a heredoc", "cat > settings.json <<EOF\n{ \"private\": true,\n  \"name\": \"npm test\" }\nEOF\nnpm ci", ["cat > settings.json <<EOF …", "npm ci"]],
  ["a program in quotes", "node -e \"\n  const pkg = require('./package.json');\n  pkg.push('a');\n\"\nyarn build", ['node -e " …', "yarn build"]],
  ["an array", 'ARGS=(\n  --workspace\n  --release\n)\nARGS+=("--locked")\ncargo build "${ARGS[@]}"', ['cargo build "${ARGS[@]}"']],
  ["functions of the script", 'lint() {\n  cargo clippy --all-targets\n}\nlint\nfunction fail { echo "$1"; exit 1; }\nfail no', ["cargo clippy --all-targets"]],
  ["a test that runs a program", 'test -z "$(gofmt -l .)"\ntest -f go.mod\ngo vet ./...', ['test -z "$(gofmt -l .)"', "go vet ./..."]],
  ["wrapped commands and own scripts", "timeout 60 npm test\nsudo apt-get install -y jq\nexec npm start\n./test\n./gradlew check", ["timeout 60 npm test", "sudo apt-get install -y jq", "exec npm start", "./test", "./gradlew check"]],
  ["an expression of the CI system", "${{ matrix.command }}\nnpm run ${{ matrix.script }}", ["${{ matrix.command }}", "npm run ${{ matrix.script }}"]],
  ["a quote that never closes", "echo it's\nmake check", ["echo it's", "make check"]],
]

for (const [name, script, commands] of SCRIPTS) {
  test(`the commands of a script: ${name}`, () => {
    assert.deepEqual(readShellCommands(script), commands)
  })
}

test("the guide reads the steps of a workflow as scripts and the ids of the commit hooks as names", async () => {
  const machine = makeOnboardingMachine()
  try {
    machine.put({
      "tool/go.mod": "module example.com/tool\n",
      "tool/.github/workflows/ci.yml":
        "jobs:\n  test:\n    steps:\n      - run: go vet ./...\n      - name: Tests\n        run: |\n          echo start\n          go test ./... \\\n            -race\n",
      // A hook may have the name of a word of the shell.
      "tool/.pre-commit-config.yaml": "repos:\n  - repo: local\n    hooks:\n      - id: test\n      - id: golangci-lint\n",
    })
    interface Source {
      readonly commands: readonly string[]
    }
    const report = await readJson<{ signals: { procedures: { ciWorkflows: Source[]; commitHooks: Source[] } } }>(machine, ["onboard", join(machine.home, "tool")])
    const { ciWorkflows, commitHooks } = report.signals.procedures
    assert.deepEqual(ciWorkflows.flatMap(({ commands }) => commands), ["go vet ./...", "go test ./... -race"])
    assert.deepEqual(commitHooks.flatMap(({ commands }) => commands), ["test", "golangci-lint"])
  } finally {
    machine.cleanup()
  }
})
