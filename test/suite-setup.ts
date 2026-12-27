/**
 * The machine of a test run: loaded before every test file (`node --test --import`).
 *
 * The service of rizzstructions refreshes the rizzplays of the governed tools, and the refresh
 * reads and writes the registry of the tools and the store of the rizzplays of the machine. It
 * also reads the model gateway address (`SQUIRRELEVANT_ENDPOINT`), its own service address and
 * state directory, and spawns `reqcoon` for the requirement chain report. A test run that kept
 * the shell's paths or running-service addresses would reach the developer's registry, store,
 * live model gateway or sibling services instead of its own fixtures. A test run therefore names
 * a machine of its own and removes every variable that points at a running service of the
 * machine; a test that needs a model or service of its own still passes it explicitly.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * Environment variables that name a running service of the host machine (or its access/state
 * override). Removed before the first test runs so tests only reach services they start
 * themselves.
 */
export const MACHINE_SERVICE_ENV = [
  // Model gateway (squirrelevant -> quotapus) and classifier model override.
  "SQUIRRELEVANT_ENDPOINT",
  "SQUIRRELEVANT_URL",
  "SQUIRRELEVANT_CONFIG",
  "RIZZSTRUCTIONS_CLASSIFY_MODEL",
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  // Running rizzstructions service address and state-dir override (otherwise bypasses XDG_STATE_HOME).
  "RIZZSTRUCTIONS_SERVICE_URL",
  "RIZZSTRUCTIONS_STATE_DIR",
  // Reqcoon records and bridge services (inherited by spawned `reqcoon report` in chain-report.ts).
  "REQCOON_RECORDS_URL",
  "REQCOON_RECORDS_ACCESS_FILE",
  "REQCOON_RECORDS_ACCESS_DIR",
  "REQCOON_SERVICE_URL",
  "REQCOON_SERVICE_TOKEN",
  "REQCOON_RATTORNEY_URL",
  "REQCOON_RATTORNEY_READ_TOKEN",
  // Running quotapus and rattorney services on the host machine.
  "QUOTAPUS_REMOTE_URL",
  "QUOTAPUS_API_TOKEN",
  "RATTORNEY_REMOTE_URL",
  "RATTORNEY_COUCHDB_URL",
  "RATTORNEY_API_TOKEN",
  "RATTORNEY_QUOTAPUS_URL",
] as const

const machine = mkdtempSync(join(tmpdir(), "rizzstructions-suite-machine-"))

process.env.XDG_CONFIG_HOME = join(machine, "config")
process.env.XDG_STATE_HOME = join(machine, "state")
process.env.XDG_DATA_HOME = join(machine, "data")
process.env.CMONIQ_TOOLS_FILE = join(machine, "config", "cmoniq", "cmoniq-tools.json")
process.env.RIZZSTRUCTIONS_CONFIG_DIR = join(machine, "config", "rizzstructions")
process.env.OPENCODE_CONFIG_DIR = join(machine, "config", "opencode")

for (const name of MACHINE_SERVICE_ENV) {
  delete process.env[name]
}

// Many test files share one Node process under `--test-isolation=none` and instantiate
// process-lifetime plugin loggers that attach exit finalizers; lift the default 10-listener warning cap.
process.setMaxListeners(0)

process.on("exit", () => {
  rmSync(machine, { recursive: true, force: true })
})
