/**
 * The machine of a test run: loaded before every test file (`node --test --import`).
 *
 * The service of rizzstructions refreshes the rizzplays of the governed tools, and the refresh
 * reads and writes the registry of the tools and the store of the rizzplays of the machine. A
 * test that builds the service without a machine of its own would reach the registry and the
 * store of the person who runs the tests. A test run therefore names a machine of its own; a test
 * that needs another machine still passes an env of its own.
 */
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const machine = mkdtempSync(join(tmpdir(), "rizzstructions-suite-machine-"))

process.env.XDG_CONFIG_HOME = join(machine, "config")
process.env.XDG_STATE_HOME = join(machine, "state")
process.env.CMONIQ_TOOLS_FILE = join(machine, "config", "cmoniq", "cmoniq-tools.json")
process.env.RIZZSTRUCTIONS_CONFIG_DIR = join(machine, "config", "rizzstructions")
process.env.OPENCODE_CONFIG_DIR = join(machine, "config", "opencode")
