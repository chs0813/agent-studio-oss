import { basename } from 'node:path'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'

const OPENCLAW_SQLITE_PATH_SEPARATOR = '#'

/** Build a synthetic scanner path for one SQLite-backed OpenClaw session. */
export function buildOpenClawSqliteCandidatePath(dbPath: string, sessionKey: string): string {
  return `${dbPath}${OPENCLAW_SQLITE_PATH_SEPARATOR}${encodeURIComponent(sessionKey)}`
}

/** Parse and validate a synthetic OpenClaw SQLite candidate path. */
export function splitOpenClawSqliteCandidate(
  candidatePath: string
): { dbPath: string; sessionKey: string } | null {
  const separatorIndex = candidatePath.lastIndexOf(OPENCLAW_SQLITE_PATH_SEPARATOR)
  if (separatorIndex <= 0 || separatorIndex === candidatePath.length - 1) {
    return null
  }
  const dbPath = candidatePath.slice(0, separatorIndex)
  let sessionKey: string
  try {
    sessionKey = decodeURIComponent(candidatePath.slice(separatorIndex + 1))
  } catch {
    return null
  }
  if (basename(dbPath) !== 'openclaw.sqlite' || !isDurableOpenClawGatewaySessionKey(sessionKey)) {
    return null
  }
  return { dbPath, sessionKey }
}
