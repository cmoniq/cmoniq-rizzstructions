/**
 * The store of the compiled rizzplays.
 *
 * The store belongs to rizzler: rizzler writes the rizzplay of a tool into it, and
 * `rizzstructions` reads what rizzler wrote. The format and the paths live in rizzler, so that
 * both sides name the file of a tool and a surface the same way.
 */
export {
  RIZZPLAY_SURFACES,
  filesOfTool,
  listRizzplayFiles,
  pickSurface,
  readStoredRizzplay,
  removeRizzplayFile,
  rizzplayFileName,
  rizzplayInputHashOf,
  rizzplayPath,
  rizzplayStoreDir,
  surfacesOf,
  toolNames,
  writeStoredRizzplay,
  type RizzplaySurface,
} from "@cmoniq/cmoniq-rizzler"
